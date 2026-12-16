import { hash, intent, sensitive } from './memory.js';
import { conditionalTeaching, normalizedCue } from './teaching.js';
import { predicate, signature, terms } from './branches.js';
import { localRecall } from './local-recall.js';

const factSyntax=/^(?:[\p{L}0-9_-]{1,16}=[\p{L}0-9_-]{1,24}|(?:面向|发给|针对|适用于|受众为|环境为|阶段为|状态为|类型为)[\p{L}0-9_-]{2,16}|[\p{L}]{1,12}(?:已经|已|尚未|未)[\p{L}]{2,12})$/u;
export function exampleFacts(query,facts,basis){
  const observed=[...query.split(/[，,。；;！!？?、\n]/u),...facts].map(value=>value.trim())
    .filter(value=>factSyntax.test(value)&&!sensitive(value)&&!/^(?:上期|上次|昨天|以前|曾经|假如|如果|例如|原以为)/u.test(value));
  const conditions=(basis??[]).map(term=>term.observed==='true'||term.observed==='matched'?term.fact:`不是${term.fact}`);
  return [...new Set([...conditions,...observed])].slice(0,12).sort();
}
export function recordExample(store,project,entry,facts){
  if(!entry.authored||!Array.isArray(facts)||facts.some(sensitive))return;
  const encoded=JSON.stringify(facts);
  const sql=store.db;
  sql.prepare('INSERT OR IGNORE INTO branch_examples VALUES(?,?,?,?)').run(project,entry.id,entry.revisionId,encoded);
  sql.prepare(`DELETE FROM branch_examples WHERE rowid IN (SELECT rowid FROM branch_examples WHERE project=? AND branch=? ORDER BY rowid DESC LIMIT -1 OFFSET 32)`).run(project,entry.id);
}

export function editRequest(text){
  if(sensitive(text)||/仅这次|这次例外|只这次|仅本次|只本次|不要记|不保存|不用保存|别记|[?？\n]/u.test(text))return null;
  const edit=/^(?:请)?(?:把)?(?:刚才那条|刚才的|这条)经验(?:以后)?(?:改成|改为|改回)[：: ]*([^；;。！!]{4,160})[。！!]?$/u.exec(text);
  if(edit)return {action:edit[1]};
  const special=/^(?:不对[，,])?以后(?:仅|只)(?:在|当)([^，,。；;]{2,48}?)(?:时)?[，,]\s*(?:改为|改成|才|就)?([^，,。；;]{4,160})[。！!]?$/u.exec(text);
  if(special)return {condition:special[1],action:special[2]};
  const implied=/^(?:这里)?(?:不对|错了)[，,]\s*(?:应该|要|改成|改为)?([^，,。；;]{4,160})[。！!]?$/u.exec(text);
  return implied?{action:implied[1],infer:true}:null;
}

function positiveExamples(store,project,card){
  return store.db.prepare('SELECT facts FROM branch_examples WHERE project=? AND branch=? AND source_id=?')
    .all(project,card.id,card.revisionId).map(row=>JSON.parse(row.facts));
}
export function proposeEdit(store,cycle,project,trace,edit,source){
  if(!trace||trace.project!==project||!edit||sensitive(source))return null;
  const base=cycle.cards(project).find(card=>card.id===trace.id&&card.revisionId===trace.source_id);
  if(!base?.authored||base.paused||base.legacyPaused||base.provisional||base.evidenceCount!==1)return null;
  const facts=trace.example??[];
  let condition=edit.condition;
  if(edit.infer){
    const prior=positiveExamples(store,project,base);
    const keys=new Set(terms(base.guards).map(term=>term.key));
    const differences=facts.filter(fact=>{
      const term=predicate(fact);
      return factSyntax.test(fact)&&!keys.has(term.key)&&prior.length&&prior.every(sample=>sample.some(other=>{
        const positive=predicate(other);return positive.key===term.key&&positive.value!==term.value;
      }));
    });
    if(differences.length!==1)return null;
    [condition]=differences;
  }
  const required=[...(base.guards?.required??[])],excluded=base.guards?.excluded??[];
  if(condition&&!required.includes(condition))required.push(condition);
  const body=`下次遇到${base.cue}，${edit.action}${required.length?'；仅当：'+required.join('、'):''}${excluded.length?'；排除：'+excluded.join('、'):''}`;
  const lesson=conditionalTeaching(body);
  if(!lesson||lesson.action!==edit.action||normalizedCue(lesson.cue)!==normalizedCue(base.cue)||sensitive(body))return null;
  return {project,source,baseId:base.id,revision:base.revisionId,body,condition,facts,expires:Date.now()+300000};
}

function witness(card){return terms(card.guards).map(term=>(term.exclude?'不是':'')+term.text);}
export function replayChange(store,project,before,after,base,target,proposal){
  const choose=(catalog,facts)=>localRecall(base.cue,catalog,{facts}).match;
  const checks=[];
  for(const card of before){
    if(card.id===base.id&&target.id===base.id)continue;
    for(const facts of [witness(card),...positiveExamples(store,project,card)]){
      if(choose(before,facts)?.id!==card.id)continue;
      const selected=choose(after,facts);
      if(card.id===base.id&&target.id!==base.id&&facts.length===0)continue;
      checks.push(selected?.id===card.id&&selected?.action===card.action);
    }
  }
  const current=proposal.condition?[...proposal.facts,proposal.condition]:proposal.facts;
  checks.push(choose(after,current)?.id===target.id);
  if(target.id!==base.id){
    const neighbor=[...witness(base),`不是${proposal.condition}`];
    checks.push(choose(after,neighbor)?.id===base.id);
  }
  return {passed:checks.every(Boolean),checks:checks.length};
}

export function commitEdit(store,cycle,project,proposal){
  if(!proposal||proposal.project!==project||proposal.expires<Date.now())return {saved:false,reason:'stale'};
  const eventId=hash(JSON.stringify([project,proposal.source.replace(/\/title:[^/]+(?=\/)/u,'')]));
  const reject=reason=>{throw Object.assign(new Error('revision_rejected'),{reason});};
  try{return store.withRevision(()=>{
    const sql=store.db;
    if(sql.prepare('SELECT 1 FROM branch_changes WHERE event_id=?').get(eventId))reject('duplicate');
    const catalog=cycle.catalog(project);
    const base=catalog.cards.find(card=>card.id===proposal.baseId&&card.revisionId===proposal.revision);
    if(!base?.authored||base.evidenceCount!==1||base.paused||base.legacyPaused||base.provisional)reject('stale');
    if(catalog.blocked.some(card=>normalizedCue(card.cue)===normalizedCue(base.cue)))reject('conflict');
    const before=catalog.cards.filter(card=>card.familyId===base.familyId);
    const lesson=conditionalTeaching(proposal.body);
    if(!lesson||normalizedCue(lesson.cue)!==normalizedCue(base.cue))reject('invalid');
    const replace=signature(lesson.guards)===signature(base.guards);
    if(!replace&&(!proposal.condition||base.guards||before.some(card=>signature(card.guards)===signature(lesson.guards))))reject('scope');
    if(replace){
      if(normalizedCue(lesson.action)===normalizedCue(base.action))reject('unchanged');
      const updated=sql.prepare("UPDATE recall_records SET status='superseded' WHERE project=? AND id=? AND status='active'").run(project,base.revisionId);
      if(!updated.changes)reject('stale');
      sql.prepare("UPDATE knowledge_cards SET status='superseded',updated=? WHERE project=? AND memory_id=?").run(Date.now(),project,base.revisionId);
    }
    const note=intent(proposal.body);
    if(note?.status!=='active'||note.kind!=='experience')reject('invalid');
    const {memoryId}=store.proposeKnowledge(project,{...note,body:proposal.body},proposal.source);
    if(!memoryId)reject('revoked');
    const after=cycle.cards(project).filter(card=>card.familyId===base.familyId);
    const target=after.find(card=>card.revisionId===memoryId);
    if(!target||target.paused||target.legacyPaused||after.length!==before.length+Number(!replace))reject('conflict');
    const result=replayChange(store,project,before,after,base,target,proposal);
    if(!result.passed)reject('regression');
    const version=replace?base.version+1:1;
    sql.prepare('INSERT INTO branch_changes VALUES(?,?,?,?,?,?,?)').run(eventId,project,target.id,base.revisionId,memoryId,version,result.checks);
    return {saved:true,version,checks:result.checks,branch:target.id,revision:memoryId};
  });}catch(error){
    if(error.message==='revision_rejected')return {saved:false,reason:error.reason};
    throw error;
  }
}
