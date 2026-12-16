import { hash, sensitive } from './memory.js';
import { answerFacts } from './branches.js';
import { localRecall } from './local-recall.js';

export function snapshot(cards){
  return hash(JSON.stringify(cards.filter(entry=>entry.authored).map(entry=>[
    entry.id,entry.evidence,entry.blocked,entry.paused,entry.legacyPaused,entry.signal
  ]).sort(([left],[right])=>left.localeCompare(right))));
}

export function readFacts(receipt,scope,turn,now=Date.now()){
  if(!receipt||turn==null||receipt.turn!==turn||receipt.project!==scope.project||receipt.session!==scope.session||
    !Number.isSafeInteger(receipt.observedAt)||now-receipt.observedAt<0||now-receipt.observedAt>30000||
    ![receipt.source,receipt.phase,receipt.object].every(value=>typeof value==='string'&&value.trim()&&value.length<=96&&!sensitive(value))||
    !Array.isArray(receipt.facts)||receipt.facts.length>12||receipt.facts.some(fact=>typeof fact!=='string'||!fact.trim()||fact.length>64||sensitive(fact)||/[，,。；;\n]/u.test(fact)))return null;
  return {facts:[...receipt.facts],phase:receipt.phase,source:receipt.source,object:receipt.object};
}

export class BranchRouter {
  constructor(){this.pending=new Map();}
  consume(scope){
    const previous=this.pending.get(scope.session);
    this.pending.delete(scope.session);
    return previous?.project===scope.project?previous:null;
  }
  frame(user,previous,cards){
    const answers=previous&&previous.snapshot===snapshot(cards)?answerFacts(user,previous):null;
    if(!answers)return {query:user,facts:[]};
    return {query:previous.query,facts:[...previous.facts,...answers],family:previous.family};
  }
  decide(scope,frame,cards,muted,observation=null){
    const {query,facts,family}=frame;
    const decision=localRecall(query,cards,{muted,family,facts:[...facts,...(observation?.facts??[])]});
    this.pending.delete(scope.session);
    if(decision.question&&facts.length<6){
      this.pending.set(scope.session,{project:scope.project,query,family,facts,labels:decision.labels,
        snapshot:snapshot(cards),expires:Date.now()+300000});
      if(this.pending.size>256)this.pending.delete(this.pending.keys().next().value);
    }
    return decision;
  }
}
