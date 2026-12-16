import { lexicalScorer } from './lexical.js';
import { normalizedCue } from './teaching.js';

const orderIdPattern=/^ORD-[A-Z0-9]{4,16}$/u;
const stages=new Set(['requested','approved','closed']);
const shipments=new Set(['unshipped','shipped','delivered']);
const facts=new Map([
  ['取消申请待处理',['stage','requested']], ['取消申请已批准',['stage','approved']], ['取消申请已关闭',['stage','closed']],
  ['订单未发货',['shipping','unshipped']], ['订单已发货',['shipping','shipped']], ['订单已签收',['shipping','delivered']],
]);
const cancelAction=/取消|撤销|撤单|不想要|撤掉|\bcancell?(?:ing|ation|ed)?\b/iu;
const orderObject=/订单|撤单|\border\b|\bORD-/iu;
export const isOrderCancellation=text=>typeof text==='string'&&cancelAction.test(text)&&orderObject.test(text);

export function orderTarget(text){
  if(typeof text!=='string'||text.length>160)return null;
  const normalized=text.normalize('NFKC').trim();
  const match=/^(?:请(?:帮我)?\s*|帮我\s*|我要\s*|我想\s*)?(?:取消|撤销|撤掉)\s*(?:(?:这笔|这张)?订单\s*)?(ORD-[A-Z0-9]{4,16})\s*[。！!]?$/iu.exec(normalized)??
    /^(?:please\s+)?cancel\s+(?:order\s+)?(ORD-[A-Z0-9]{4,16})[.!]?$/iu.exec(normalized);
  const id=match?.[1].toUpperCase();
  return id&&orderIdPattern.test(id)?id:null;
}

export function orderReceipt(value,orderId,now=Date.now()){
  if(!value||value.orderId!==orderId||!Number.isSafeInteger(value.observedAt)||value.observedAt>now||now-value.observedAt>30_000)return null;
  if(!stages.has(value.stage)||!shipments.has(value.shipping))return null;
  return {orderId,stage:value.stage,shipping:value.shipping,observedAt:value.observedAt};
}

function compile(item){
  if(item.blocked||!item.guards||!Array.isArray(item.evidence)||!item.evidence.length)return null;
  const required=item.guards.required.map(fact=>facts.get(normalizedCue(fact)));
  const excluded=item.guards.excluded.map(fact=>facts.get(normalizedCue(fact)));
  if(required.length!==2||[...required,...excluded].some(fact=>!fact)||new Set(required.map(([key])=>key)).size!==2)return null;
  if(excluded.some(([field,value])=>required.some(([key,expected])=>key===field&&expected===value)))return null;
  const cue=normalizedCue(item.cue);
  if(!/^(?:客户|用户)?(?:要求|申请|希望|请求|要|想要)?(?:取消|撤销|撤掉)(?:一笔|一张)?订单(?:的请求|请求|申请)?$/u.test(cue)&&
     !/^(?:customerrequests?)?(?:to)?cancel(?:an?|the)?order$/u.test(cue))return null;
  return {required,excluded};
}

export function rankOrderCandidates(query,cards){
  const scoped=cards.filter(item=>item.authored&&isOrderCancellation(item.cue));
  const lexical=lexicalScorer(scoped.map(item=>item.cue))(query);
  return scoped.map((item,index)=>({item,score:lexical[index]}))
    .sort((left,right)=>right.score-left.score||left.item.id.localeCompare(right.item.id)).map(entry=>entry.item);
}

export function decideOrderRecall(ranked,receipt,{expand=true}={}){
  const abstain=(reason,examined=0)=>({decision:'abstain',reason,examined});
  if(!receipt)return abstain('missing_evidence');
  if(!ranked.length)return abstain('no_candidates');
  if(ranked.some(item=>item.blocked))return abstain('conflict');
  const candidates=ranked.map(item=>{
    const conditions=compile(item);
    if(!conditions)return {item,status:'unsupported'};
    const holds=([key,value])=>receipt[key]===value;
    return {item,status:conditions.required.every(holds)&&!conditions.excluded.some(holds)?'eligible':'excluded'};
  });
  const first=candidates.slice(0,2);
  const count=expand&&first.every(entry=>entry.status==='excluded')?4:2;
  const window=candidates.slice(0,count);
  if(window.some(entry=>entry.status==='unsupported'))return abstain('unsupported_card',window.length);
  const matches=candidates.filter(entry=>entry.status==='eligible');
  if(matches.length>1)return abstain('conflict',window.length);
  const match=window.find(entry=>entry.status==='eligible');
  if(!match)return abstain(matches.length?'candidate_miss':'no_applicable_card',window.length);
  return {decision:'reference',examined:window.length,evidence:match.item.evidence[0]};
}
