import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { clip, sensitive } from './memory.js';
import { nonAssertedCue, normalizedCue } from './teaching.js';
import { guardDecision } from './applicability.js';
import { hybridRank } from './lexical.js';

const model='Xenova/multilingual-e5-small';
const inferenceModel='Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7';
const maxCards=64, width=384;
export const semanticRootDefault=path.join(process.env.LOCALAPPDATA??os.homedir(),'DSH-Memory','semantic-v1');
export const semanticPolicy=Object.freeze({score:0.86,margin:0.025});
export const eligibleQuery=text=>typeof text==='string'&&text.length<=500&&!sensitive(text)&&normalizedCue(text).length>=8&&
  !nonAssertedCue(text);

export function semanticShortlist(ranked,policy=semanticPolicy,{rankFirst=false}={}){
  const top=ranked[0], max=ranked.reduce((best,entry)=>Math.max(best,entry.score),-Infinity);
  if(!top||!Number.isFinite(top.score)||top.item.blocked||ranked.some((entry,index)=>entry.item.blocked&&
    (rankFirst&&index<2||max-entry.score<=policy.margin)))return [];
  if(rankFirst)return ranked.slice(0,2).filter(entry=>Number.isFinite(entry.score));
  return ranked.slice(0,4).filter(entry=>Number.isFinite(entry.score)&&entry.score>=policy.score&&!entry.item.blocked);
}

const runtime=root=>path.join(root,'node_modules','@huggingface','transformers','dist','transformers.node.cjs');
export function hasSemanticFiles(root, modelName=model){
  const modelDir=path.join(root,'models',modelName);
  return [runtime(root),...['tokenizer.json','tokenizer_config.json','config.json','onnx/model_quantized.onnx'].map(name=>path.join(modelDir,name))].every(file=>fs.existsSync(file));
}

export function createEmbedder(root=semanticRootDefault){
  let extractor;
  const load=()=>extractor??=(async()=>{
      if(!hasSemanticFiles(root))throw new Error('missing_semantic_runtime');
      const {env,pipeline}=createRequire(import.meta.url)(runtime(root));
      env.allowRemoteModels=false;
      env.localModelPath=path.join(root,'models');
      return pipeline('feature-extraction',model,{dtype:'q8',device:'cpu',local_files_only:true,
        session_options:{intraOpNumThreads:2,interOpNumThreads:1}});
    })();
  const embed=async texts=>{
    const extract=await load();
    const output=await extract(texts,{pooling:'mean',normalize:true,truncation:true});
    return Array.from({length:texts.length},(_,index)=>output.data.slice(index*width,(index+1)*width));
  };
  embed.warm=load;
  return embed;
}

function cosine(first,second){
  let score=0;
  for(let index=0;index<width;index++)score+=first[index]*second[index];
  return score;
}

async function within(job,milliseconds,fallback){
  let timer;
  try{return await Promise.race([job,new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback),milliseconds);})]);}
  finally{clearTimeout(timer);}
}

export function selectSemantic(entries,answers){
  if(!Array.isArray(answers)||answers.length!==entries.length||!answers.every(answer=>['applies','does_not_apply','unknown'].includes(answer)))return null;
  if(answers.includes('unknown')||answers.filter(answer=>answer==='applies').length!==1)return null;
  return entries[answers.indexOf('applies')];
}

export function selectLocalDecision(entries,assessed){
  if(!Array.isArray(assessed)||assessed.length!==entries.length)return null;
  const answers=entries.map((entry,index)=>{
    const result=assessed[index], scores=result?.scores;
    if(result?.item?.id!==entry.item.id||!scores||![scores.entail,scores.neutral,scores.contradict].every(Number.isFinite))return 'unknown';
    if(scores.entail-Math.max(scores.neutral,scores.contradict)>=0.5)return 'applies';
    if(scores.contradict-Math.max(scores.neutral,scores.entail)>=0.5)return 'does_not_apply';
    return 'unknown';
  });
  return selectSemantic(entries,answers);
}

export class SemanticRecall {
  constructor({root=semanticRootDefault,embed=null,verify=null,budgetMs=8000}={}){
    this.embed=embed??createEmbedder(root);
    this.verifier=verify??(!embed&&hasSemanticFiles(root,inferenceModel)?localVerifier(root):null);
    this.status=embed||hasSemanticFiles(root)?'ready':'unavailable';
    this.budgetMs=budgetMs;
    this.cache=new Map();
    this.inflight=null;
  }
  warm(){
    if(this.status==='ready')void Promise.allSettled([this.embed.warm?.(),this.verifier?.warm?.()]);
  }
  async rank(query,cards){
    if(this.status!=='ready'||this.inflight||!cards.length||cards.length>maxCards)return [];
    const started=performance.now();
    const job=this.#rank(query,cards,started);
    this.inflight=job;
    void job.finally(()=>{this.inflight=null;});
    return within(job,this.budgetMs,[]);
  }
  async #rank(query,cards,started){
    try{
      const key=item=>`${item.id}\0${item.cue}`;
      const missing=cards.filter(item=>!this.cache.has(key(item)));
      const [queryVector]=await this.embed([`query: ${clip(query,500)}`]);
      for(let offset=0;offset<missing.length;offset+=8){
        if(performance.now()-started>this.budgetMs)return [];
        const batch=missing.slice(offset,offset+8);
        const embedded=await this.embed(batch.map(item=>`passage: ${item.cue}`));
        batch.forEach((item,index)=>this.cache.set(key(item),embedded[index]));
      }
      const ranked=cards.map(item=>({item,score:cosine(queryVector,this.cache.get(key(item)))}))
        .sort((first,second)=>second.score-first.score||first.item.id.localeCompare(second.item.id));
      while(this.cache.size>512)this.cache.delete(this.cache.keys().next().value);
      return ranked;
    }catch{this.status='failed';return [];}
  }
  async nominate(query,cards,signal){
    const families=new Map();
    for(const entry of cards.filter(item=>item.authored)){
      const key=normalizedCue(entry.cue);
      if(!families.has(key))families.set(key,{id:entry.familyId??entry.id,authored:true,cue:entry.cue,evidence:[]});
      const family=families.get(key);
      if(entry.blocked||entry.paused||entry.legacyPaused)family.blocked=true;
      if(entry.evidence?.length)family.evidence.push(entry.evidence[0]);
    }
    return this.suggest(query,[...families.values()],{signal,localDecision:true});
  }
  async suggest(query,cards,{batchJudge=null,policy=semanticPolicy,signal=null,localDecision=false}={}){
    if(signal?.aborted||!eligibleQuery(query)||!this.verifier&&!batchJudge)return null;
    const started=performance.now();
    const dense=await this.rank(query,cards.filter(item=>item.authored));
    const ranked=batchJudge?hybridRank(query,dense):dense;
    let shortlist=semanticShortlist(ranked,policy,{rankFirst:Boolean(batchJudge)});
    if(signal?.aborted||!shortlist.length)return null;
    if(localDecision&&shortlist.some(entry=>entry.item.guards))return null;
    const remaining=()=>this.budgetMs-(performance.now()-started);
    if(remaining()<=0)return null;
    const checks=shortlist.flatMap((entry,index)=>entry.item.guards?
      [...entry.item.guards.required,...entry.item.guards.excluded].map(cue=>({index,item:{cue}})):[]);
    let localAssessed=null;
    if(checks.length){
      if(!this.verifier)return null;
      const pending=batchJudge?checks:[...checks,...shortlist];
      let verified;
      try{verified=await within(this.verifier(query,pending),remaining(),[]);}catch{return null;}
      if(verified.length!==pending.length||signal?.aborted)return null;
      const facts=verified.slice(0,checks.length);
      const gated=shortlist.map((entry,index)=>entry.item.guards?guardDecision(entry.item.guards,
        facts.filter(result=>result.index===index).map(result=>result.scores)):'eligible');
      if(gated.includes('unknown'))return null;
      if(!batchJudge)localAssessed=verified.slice(checks.length).filter((_entry,index)=>gated[index]==='eligible');
      shortlist=shortlist.filter((_entry,index)=>gated[index]==='eligible');
    }
    if(!shortlist.length||remaining()<=0)return null;
    let assessed;
    try{
      if(batchJudge){
        if(this.judging)return null;
        const timeout=AbortSignal.timeout(Math.max(1,Math.ceil(remaining())));
        const bounded=signal?AbortSignal.any([signal,timeout]):timeout;
        this.judging=true;
        const verdict=Promise.resolve().then(()=>batchJudge({query,cues:shortlist.map(entry=>entry.item.cue),signal:bounded})).catch(()=>null);
        void verdict.finally(()=>{this.judging=false;});
        const answers=await within(verdict,remaining(),null);
        const selected=bounded.aborted?null:selectSemantic(shortlist,answers);
        assessed=selected?[{...selected,accepted:true}]:[];
      }else assessed=localAssessed??await within(this.verifier(query,shortlist),remaining(),[]);
    }catch{return null;}
    if(localDecision){
      const selected=signal?.aborted?null:selectLocalDecision(shortlist,assessed);
      return selected?{decision:'verify',cue:selected.item.cue,evidence:selected.item.evidence}:null;
    }
    const matches=assessed.filter(entry=>entry.accepted);
    if(signal?.aborted||matches.length!==1)return null;
    const best=matches[0];
    return {decision:'verify',cue:best.item.cue,evidence:best.item.evidence};
  }
}

function localVerifier(root){
  let loaded, busy=false;
  const load=()=>loaded??=(async()=>{
        const {env,AutoTokenizer,AutoModelForSequenceClassification}=createRequire(import.meta.url)(runtime(root));
        env.allowRemoteModels=false;
        env.localModelPath=path.join(root,'models');
        const tokenizer=await AutoTokenizer.from_pretrained(inferenceModel,{local_files_only:true});
        const network=await AutoModelForSequenceClassification.from_pretrained(inferenceModel,{local_files_only:true,dtype:'q8',
          session_options:{intraOpNumThreads:2,interOpNumThreads:1}});
        return {tokenizer,network};
  })();
  const verify=async (query,shortlist)=>{
    if(busy)return [];
    busy=true;
    const job=(async()=>{
      const {tokenizer,network}=await load();
      const premises=Array.isArray(query)?query:shortlist.map(()=>query);
      const {logits}=await network(tokenizer(premises.map(text=>clip(text,500)),{
        text_pair:shortlist.map(entry=>entry.item.cue),padding:true,truncation:true,max_length:256,
      }));
      return logits.tolist().map(([entail,neutral,contradict],index)=>({...shortlist[index],
        scores:{entail,neutral,contradict},accepted:entail>Math.max(neutral,contradict)}));
    })().catch(()=>[]).finally(()=>{busy=false;});
    return job;
  };
  verify.warm=load;
  return verify;
}
