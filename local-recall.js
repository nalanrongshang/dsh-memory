import { sensitive } from './memory.js';
import { nonAssertedCue, normalizedCue } from './teaching.js';
import { resolveBranches } from './branches.js';
import { taskFrame } from './task-frame.js';

const families=[{
  cue:/^(?:消息队列|队列|消息)(?:的消息)?(?:重复入队|重复投递|重复发送|被重复投递)$/u,
  object:/消息|队列|投递|入队|message|queue/iu,
  event:/重复(?:入队|投递|发送)|(?:投递|发送|收到|消费|入队)(?:了)?(?:两遍|两次|多遍|多次)|二次投递|redeliver(?:ed|y)|deliver(?:ed|y)? twice/iu,
  different:/(?:重复消费|消费端|消费者|consumer|replay|主动重放|重新投递|补发|重试|压测|演练|模拟|复现|如何防止|预防)/iu,
},{
  cue:/^(?:部署|发布)(?:后|完成后)(?:健康检查失败|探针不通过|探针失败)$/u,
  object:/部署|发布|上线|deploy|rollout/iu,
  event:/(?:健康检查|就绪探针|探针|readiness|health check).{0,12}(?:失败|不过|未通过|报红|不通过|没过|fail|red)/iu,
  different:/部署前|预检|发布前|模拟|演练|压测|复现|已恢复|恢复正常|没问题|无需处理|before deployment/iu,
}];
const speculation=/假如|假设|如果|假使|假定|会不会|是否(?:会|可能)|可能|尚未|还未|未见|未检测到|没(?:有)?发生|无需|不要|并没有|没出现|已排除|已修复|只是举例|能否(?:模拟|复现)|\b(?:maybe|what if|could|might|no|never|without|not)\b/iu;
const correction=/这次(?:不算|例外|不要复用)|仅本次|只想了解/u;
const cueFamily=cue=>families.find(family=>family.cue.test(normalizedCue(cue)));

export const isAssertedRecallQuery=query=>typeof query==='string'&&query.length<=500&&!sensitive(query)&&
  !nonAssertedCue(query)&&!speculation.test(query)&&!correction.test(query);

function phrasedTask(text,cue){
  const parsed=/^(编写|撰写|整理|制作|发布|起草|生成)(.{3,32})$/u.exec(cue);
  if(!parsed||!text.includes(parsed[2])||/写完|做完了|已完成|已发布|做过|写过|上次|上回|上期|昨天|之前|原来|已经写|已经做|不是|没有|不要|不再|不用|先别|不需要/u.test(text))return false;
  const [,verb,object]=parsed;
  const actions={编写:['写','编写','撰写'],撰写:['写','编写','撰写'],起草:['起草','拟'],整理:['整理','理一理','理一下'],制作:['制作','做'],发布:['发布','发出去'],生成:['生成']}[verb];
  const [left,right]=text.split(object);
  return actions.some(action=>left.endsWith(`${action}份`)||left.endsWith(`${action}一份`)||
    (/^(?:[，,。\s]*(?:麻烦|请|帮我|请帮我|麻烦帮我|给我|先)*)$/u.test(right.slice(0,right.indexOf(action)))&&right.includes(action)&&
      /^(?:一下|吧|出来|好|一份|一版)?[了吧。!！]?$/.test(right.slice(right.indexOf(action)+action.length))&&/(?:请|帮我|麻烦|把|给我)/u.test(text)));
}

export function localRecall(query,cards,{muted=new Set(),facts=[],family=null}={}){
  const quiet=(reason)=>({reason,match:null});
  if(typeof query==='string'&&/(?:先别|别再|别帮|别去|不必|暂缓|已取消|撤销了|被撤销|已作废|已完工|已经完成|不打算|无须|取消发布|已写完|已经写完|已做完|已结束)/u.test(query))return quiet('not_asserted');
  if(typeof query!=='string'||query.length>500||sensitive(query)||correction.test(query)||/仅这次|只[这本]次|这次例外|如果|假设|假如|比如|举例|例如|演练|不要|别再|不用|无需|未发生|已排除|已解决|已恢复|请忽略|取消任务|不需要|[“”「」]|是否|可能|模拟/u.test(query))return quiet('not_asserted');
  const text=normalizedCue(query);
  const kind=entry=>{
    const cue=normalizedCue(entry.cue);
    if(cue.length<4)return null;
    const family=cueFamily(entry.cue);
    if(family?.different.test(query))return null;
    const frame=taskFrame(query,cue);
    if(frame==='veto')return null;
    if(text.includes(cue))return query.split(/[，,。；;！!？?\n]/u).some(part=>normalizedCue(part).includes(cue)&&isAssertedRecallQuery(part))?'literal':null;
    if(frame||phrasedTask(text,cue))return 'concept';
    return isAssertedRecallQuery(query)&&family?.object.test(query)&&family.event.test(query)?'concept':null;
  };
  const plausible=cards.filter(entry=>entry.authored).map(entry=>{
    const cue=normalizedCue(entry.cue);
    const nominated=family&&cue===normalizedCue(family)&&taskFrame(query,cue)!=='veto'&&!cueFamily(cue)?.different.test(query);
    return {entry,via:family?(nominated?'local_model':null):kind(entry)};
  }).filter(item=>item.via&&(item.entry.blocked||item.entry.evidence?.length));
  if(!plausible.length&&!isAssertedRecallQuery(query))return quiet('not_asserted');
  return resolveBranches(query,plausible,{muted,facts});
}

const inspect=/^(?:请)?(?:刚才参考了什么(?:记忆|经验)?|为什么(?:想起|召回)(?:这条)?(?:记忆|经验)|看看刚才(?:用到|参考)的(?:记忆|经验))[。！!？? ]*$/u;
const mute=/^(?:请)?(?:这条经验(?:不适用|这次不用)|(?:这次|本会话)(?:先)?(?:别用|不用)(?:刚才那条|这条)经验)[。！! ]*$/u;
const disable=/^(?:请)?(?:停用刚才那条经验|停用这条经验|这条经验已过时)[。！! ]*$/u;
export function recallCommand(text){
  return inspect.test(text)?'inspect':mute.test(text)?'mute':disable.test(text)?'disable':null;
}
