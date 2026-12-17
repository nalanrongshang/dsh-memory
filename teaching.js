import { createHash } from 'node:crypto';

const conditional=/^(?:请)?(?:记住[：:]\s*)?(?:以后|下次)(?:本项目|这个项目)?遇到\s*([^，,。！？!?；;\r\n]{4,64})[，,]\s*(?:就|请|一律)?\s*([^。！？!?\r\n]{4,180})[。！!]?$/u;
export const normalizedCue=text=>text.normalize('NFKC').toLowerCase().replace(/[\p{Z}\s“”「」`]/gu,'');
export const hasGuardSyntax=text=>/^(?:请)?(?:记住[：:]\s*)?(?:以后|下次)(?:本项目|这个项目)?遇到/u.test(text.trim())&&
  /[；;]\s*(?:仅当|排除)\s*[：:]/u.test(text);

export function conditionalTeaching(text){
  if(/仅本次|仅这次|只[这本]次|这次例外|不要记|别(?:记|保存)|不保存|不用保存/u.test(text))return null;
  const directed=/^(?:请)?以后(?:给|发给|面向)(客户|外部客户|内部团队|管理层|领导|同事|合作方)的(简报|报告|周报|邮件|方案|通知|纪要|总结|汇报|材料)[，,]?都(别|不要|必须|要|先|只)([^，,。；;？?!！\r\n]{2,100})[。！!]?$/u.exec(text.trim());
  if(directed)return conditionalTeaching(`下次遇到编写${directed[2]}，${directed[3]}${directed[4]}；仅当：面向${directed[1]}`);
  const correction=/^(?:这里|刚才|这步)?(?:不对|错了)[，,]\s*([^，,。；;]{4,40}?)(?:应该|需要|要)(先[^。！？!?]{3,150})[。！!]?$/u.exec(text.trim());
  if(correction){
    const result=conditionalTeaching(`下次遇到${correction[1]}，${correction[2]}`);
    return result?{...result,provisional:true}:null;
  }
  const natural=/^(?:请)?(?:以后|下次)(?:遇到)?([^，,。；;]{4,64})[，,]\s*(?:如果|当|只要)([^，,。；;]{2,64}?)(?:时)?[，,]\s*(?:就)?([^。！？!?；;]{4,180})[。！!]?$/u.exec(text.trim());
  if(natural)return conditionalTeaching(`下次遇到${natural[1]}，${natural[3]}；仅当：${natural[2]}`);
  const [teaching,...guardFields]=text.trim().split(/[；;]\s*(?=(?:仅当|排除)\s*[：:])/u);
  const parts=conditional.exec(teaching);
  if(!parts||/仅本次|不要记|别(?:记|保存)|不保存/u.test(text))return null;
  const cue=parts[1].replace(/^[「“'`]+|[」”'`]+$/gu,'').trim();
  const action=parts[2].trim(), key=normalizedCue(cue);
  if(key.length<4||!/\p{L}/u.test(key)||/^(?:这个|以上|这种|类似|同样|这个问题|同样的问题|这种情况|类似情况|同样情况|相同问题|当前情况|该场景|同样报错|这个报错)$/u.test(key))return null;
  const group=createHash('sha256').update(key).digest('hex').slice(0,24);
  const guards={required:[],excluded:[]}, seen=new Set();
  for(const field of guardFields){
    const parsed=/^(仅当|排除)\s*[：:]\s*([^；;。！？!?\r\n]+)[。！!]?$/u.exec(field);
    if(!parsed||seen.has(parsed[1]))return null;
    seen.add(parsed[1]);
    const facts=parsed[2].split('、').map(fact=>fact.trim());
    if(facts.length>3||facts.some(fact=>normalizedCue(fact).length<2||fact.length>64))return null;
    guards[parsed[1]==='仅当'?'required':'excluded']=facts;
  }
  const keys=[...guards.required,...guards.excluded].map(normalizedCue);
  if(new Set(keys).size!==keys.length)return null;
  return {cue,action,group,...(guardFields.length?{guards}:{})};
}
export const nonAssertedCue=text=>/^(?:不要|别|假设|例如|比如|如果|请忽略)/u.test(text.trim())||
  /没有|未发生|未发现|未出现|没遇到|不涉及|不考虑|不是|并非|而非|无关/u.test(text);

