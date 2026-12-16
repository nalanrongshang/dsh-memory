import { normalizedCue } from './teaching.js';
import { contextualFacts } from './task-frame.js';

const normalize=text=>normalizedCue(text).replace(/已经/gu,'已').replace(/尚未|还未|还没(?:有)?|未曾/gu,'未');
const split=/[，,。；;！!？?、\n]/u;
const uncertain=/如果|假设|假如|可能|待核|是否|不确定|不清楚|未知|上(?:回|次|期|月|周|个|一|轮|版)|下(?:期|月|周|轮)|去年|昨天|昨日|原以为|之前|原来|例如|比如|或者|还是|曾经|历史|预计|此前|以往|过去|另一|未确认|不再|旧版|以前|尚不|假定|别的|其他项目|计划中|当时|原先|曾是|曾向|似乎|据说|听说|以为|尚待|未必|待定|计划是|本来|前一|前次|原定|本来|疑似/u;
const negative=/^(?:并非|不是|不属于|没有|并没有|不涉及|非|不|未|无需)/u;
export function predicate(text){
  const term=normalize(text);
  const pair=/^([^=:]{1,32})[=:]([^=:]+)$/u.exec(term);
  if(pair)return {key:`slot:${pair[1]}`,value:pair[2],text};
  const audience=/^(面向|发给|针对|适用于|受众为|环境为|阶段为|状态为|类型为)(.+)$/u.exec(term);
  if(audience)return {key:`slot:${audience[1]}`,value:audience[2],text};
  const binary=/^(.+?)(已|未)(.+)$/u.exec(term);
  if(binary)return {key:`flag:${binary[1]}:${binary[3]}`,value:binary[2],text};
  return {key:`fact:${term}`,value:'yes',text};
}
export function terms(guards){
  return ['required','excluded'].flatMap(side=>(guards?.[side]??[]).map(text=>({...predicate(text),exclude:side==='excluded'})));
}
export const signature=guards=>JSON.stringify(terms(guards).map(({key,value,exclude})=>JSON.stringify([key,value,exclude])).sort());
const suffix=/^(?:了|过了?|完成了?|的|的情况)?(?:$|请|帮|需要|先|现在|可以|开始|执行|处理|继续|并且|且|同时|但是|但|就)/u;
// 只转换有本轮陈述标记的结构，不根据业务词汇猜同义词或补缺失属性。
function proposition(part){
  if(uncertain.test(part))return '';
  const stage=/^(?:我们)?(?:目前|现在|当前|本次|这次|本轮|已进入|正处于|处于)(?:是|为|在|处于|进入)?([\p{L}0-9_-]{1,18})阶段$/u.exec(part);
  if(stage&&!negative.test(stage[1]))return `阶段=${stage[1]}`;
  const audience=/^(?:现在|当前|本次|这次|本轮|这是|是|请|本版|这版)?(?:是)?给([\p{L}0-9_-]{2,18}?)(?:看|讲|用|读|听|汇报|展示)(?:的.*)?$/u.exec(part);
  if(audience&&!/(?:和|或|与|及)/u.test(audience[1]))return `面向${audience[1]}`;
  return part.replace(/^(?:本次|这次|本轮|改成|改为|换成|换为|这版|当前|现在|核实后|而是)(?:是)?(?=面向|发给|针对|适用于)/u,'').replace(/^(面向|发给|针对)(.+?)(?:的|了)$/u,'$1$2');
}
const clauses=text=>normalize(text).split(split).map(proposition).filter(Boolean);
export function observeTerm(term,parts){
  const yes=new Set(),no=new Set();
  for(const part of parts){
    if(uncertain.test(part))continue;
    const value=normalize(term.text);
    const offset=part.indexOf(value);
    const exactSlot=term.key.startsWith('slot:');
    if(offset!==-1&&(exactSlot?offset+value.length===part.length:suffix.test(part.slice(offset+value.length)))){
      const prefix=part.slice(0,offset);
      if(/(?:并非|不是|没有|不涉及|并不|不|未|非)$/u.test(prefix))no.add(term.value);
      else if(!negative.test(prefix)&&!/未确认|尚不|取消|不再|无需|假定|是否|预计|计划|此前|历史|旧的|其他|另一|不是|没有|并非|不确定|从未|不算|不代表|明天|未来/u.test(prefix)&&
        (!/[=:]/u.test(value)||/^(?:本次|这次|目前|当前|现在|本轮|已确认|确认|核实后|而是|本次的|本次是|是|请)?$/u.test(prefix)))yes.add(term.value);
    }
    if(term.key.startsWith('flag:')){
      const [,subject,action]=term.key.split(':');
      for(const state of ['已','未']){
        const marker=subject+state+action;
        if(part.endsWith(marker)&&/^(?:本次|这次|目前|当前|现在|本轮|已确认|确认|核实后|而是|本期|本批)?$/u.test(part.slice(0,-marker.length)))yes.add(state);
      }
      if(part.startsWith(subject)&&part.endsWith(action)&&/^(?:明天|后天|下次|稍后|之后|明日|下周)才(?:会|做|进行|开始)?$/u.test(part.slice(subject.length,-action.length)))yes.add('未');
    }else if(term.key.startsWith('slot:')){
      const name=term.key.slice(5);
      if(name==='阶段'&&['正在','我们正在','还在','目前在','现在在'].some(prefix=>part===prefix+term.value))yes.add(term.value);
      const marker=/[=:]/u.test(value)?name+value[name.length]:name;
      const start=part.indexOf(marker);
      if(start<0||!/^(?:本次|这次|目前|当前|现在|本轮|已确认|确认|核实后|而是|本次的|本次是|是|请)?$/u.test(part.slice(0,start)))continue;
      const observed=part.slice(start+marker.length);
      if(observed&&!negative.test(observed)&&!/(?:和|或|与|但|未确认|不明|待定|不详|不确定|暂缺|并|尚不|还没|未提供|待确认|[=:])/u.test(observed))yes.add(observed);
    }
  }
  if(yes.size>1||[...yes].some(value=>no.has(value)))return 'conflict';
  if(yes.has(term.value))return 'true';
  return yes.size||no.has(term.value)?'false':'unknown';
}

export function resolveBranches(query,entries,{muted=new Set(),facts=[]}={}){
  const guards=entries.flatMap(({entry})=>terms(entry.guards));
  // Competing sources or unresolved versions cannot authorize a branch. A fresh
  // tool observation or a direct reply can still resolve the uncertainty.
  const disputed=/却写|说法不一|无法确认|互相矛盾|相互矛盾|不知(?:道)?哪个|没标(?:明)?哪|未标(?:明)?哪|不知(?:道)?以哪|不确定以哪|不知该信|尚未确定|待确认|无法判断|有争议|记不清|内容冲突|不确定哪|待定|还没拍板/u.test(query);
  const parts=[...(disputed?[]:[...clauses(query),...contextualFacts(query,guards).map(normalize)]),...facts.flatMap(clauses)];
  for(const part of [...parts]){
    const active=/^(?:我们)?(?:正在|还在|目前在|现在在)(.+)$/u.exec(part);
    if(active&&entries.some(({entry})=>terms(entry.guards).some(term=>term.key==='slot:阶段'&&term.value===active[1])))parts.push(`阶段=${active[1]}`);
  }
  const quiet=reason=>({reason,match:null});
  const possible=[];
  for(const {entry,via} of entries){
    const checks=terms(entry.guards).map(term=>({...term,state:observeTerm(term,parts)}));
    if(checks.some(term=>term.state===(term.exclude?'true':'false')))continue;
    if(entry.blocked||checks.some(term=>term.state==='conflict'))return quiet('conflict');
    if(entry.evidence?.length)possible.push({entry,via,checks});
  }
  const hidden=entry=>muted.has(entry.id)||entry.legacyPaused||entry.paused;
  const unresolved=possible.filter(item=>item.checks.some(term=>term.state==='unknown'));
  if(unresolved.length){
    if(unresolved.every(item=>hidden(item.entry)))return quiet('muted');
    const options=new Map();
    for(const item of unresolved.filter(item=>!hidden(item.entry)))for(const term of item.checks.filter(term=>term.state==='unknown')){
      const option=options.get(term.key)??{key:term.key,labels:new Set(),branches:new Set()};
      option.labels.add(term.text);option.branches.add(item.entry.id);options.set(term.key,option);
    }
    const score=option=>option.labels.size*option.branches.size;
    const [first]=[...options.values()].sort((left,right)=>score(right)-score(left));
    const labels=[...first.labels];
    return {...quiet('needs_facts'),question:labels.length===1?`是否满足「${labels[0]}」？`:`本次属于哪一种：${labels.slice(0,4).join('、')}，还是其他情况？`,
      key:first.key,labels,choices:unresolved.map(item=>item.entry.id)};
  }
  const selected=possible.filter(item=>item.checks.length||!possible.some(other=>other.checks.length&&other.entry.familyId&&other.entry.familyId===item.entry.familyId));
  if(selected.length>1)return quiet('ambiguous');
  if(!selected.length)return quiet(entries.length?'excluded':'no_match');
  const [{entry,via,checks}]=selected;
  if(hidden(entry))return quiet('muted');
  return {reason:via,match:entry,basis:checks.map(term=>({fact:term.text,observed:term.state}))};
}

export function answerFacts(answer,pending){
  if(!pending||Date.now()>pending.expires||answer.length>96||uncertain.test(answer)||/[?？]/u.test(answer))return null;
  const value=normalize(answer).replace(/[。！!]$/u,'');
  if(pending.labels.length===1&&/^(是|是的|对|满足|不是|否|不满足)$/u.test(value))return [(/^(?:否|不)/u.test(value)?'不是':'')+pending.labels[0]];
  for(const label of pending.labels){
    const term=predicate(label);
    if(value===term.value&&term.key.startsWith('slot:'))return [label];
    if(observeTerm(term,[value])!=='unknown'&&/^[^，,。；;]{1,64}$/u.test(value)&&!/(?:另外|顺便|帮我|请|改做|换个|改成|只这次)/u.test(value))return [value];
  }
  return null;
}
