import { normalizedCue } from './teaching.js';

const writing=/^(?:编写|撰写|起草|编制|制作|生成|写作|拟定|整理|设计|准备|输出|写一份|写个|写份|写|做份|做个|做)/u;
const analysis=/^(?:分析|复盘|核对|评估|复核|核查|检查|汇总|对比|审核|审查|统计|排查|校对|归档|导出|发布)/u;
const artifact=/(?:报告|手册|材料|指南|纪要|说明|简报|总结|文档|周报|月报|季报|年报|清单|方案|台本|记录|汇报稿|通知|邮件|公告|建议书|计划书|演示稿|提纲|规程|教程|说明书|看板|报表|白皮书|申请书|意见书|备忘录|声明|清样|说明页|图纸|清册)$/u;
const generate=/写|整理|一份|一版|编制|起草|制作|拟定|生成|准备|输出|做份|做个|写成|改成|重写|做成|报送|出份|出个|出一|交付|汇总|要交|提交|帮我把|请把/u;
const rejected=/只(?:读|改|校对|检查|修改|翻译|看看|核对|需要|想了解|查错|润色)|已(?:经)?(?:完成|定稿|写完|发完|出完)|(?:不用|不必|无需|不想|不打算|暂不|别|不要|不再)(?:再|去|帮我)?(?:写|做|编写|整理|制作|发布|分析|撰写|生成|出|复盘|编制)|(?:参照|沿用|参考).{0,14}(?:版式|格式|模板)|翻成|翻译|错别字|仅供参考|只是举例|原话是|只讨论|只问/u;
const historical=/上回|上次|上版|上周|之前|以往|曾经|以前|原来|过往|去年的|旧的|昨天的/u;
const clean=text=>text.replace(/(?:一下|这次|这批|本次|各个|本轮|本期|这份|当前|本月|上个月|这个月|实际的|我们|相关|一个|操作|的|了|各)/gu,'');

export function taskFrame(query,cue){
  const text=normalizedCue(query);
  const verb=(writing.exec(cue)??analysis.exec(cue))?.[0];
  if(!verb)return null;
  const request=text.replace(/(?:别|不要|不用)写(?:得|成|太|那么|这么)[^，,。;；]*/gu,'');
  if(rejected.test(request))return 'veto';
  const noun=cue.slice(verb.length);
  if(noun.length<3)return null;
  const clauses=text.split(/[，,。；;！!？?\n]/u);
  if(text.includes(cue)){
    const current=clauses.some(part=>part.includes(cue)&&!historical.test(part.slice(0,part.indexOf(cue)))&&!/(?:请别|别|不|不要|取消|禁止|暂缓|停止)$/u.test(part.split(cue)[0]));
    return current?null:'veto';
  }
  if(writing.test(cue)&&artifact.test(noun)){
    const kind=artifact.exec(noun)[0];
    const topic=noun.slice(0,-kind.length);
    const viable=clauses.filter(part=>!historical.test(part)&&!/(?:只是|仅供|参考|核对旧稿|读一下)/u.test(part));
    if(viable.some(part=>clean(part).includes(noun)&&generate.test(part)))return 'artifact';
    if(topic.length>=3&&viable.some(part=>part.includes(kind)&&generate.test(part))){
      const body=clean(viable.join(''));
      if(body.includes(topic))return 'artifact';
      if(topic.length>=4&&Array.from({length:topic.length-3},(_,index)=>index+2).some(index=>{
        const start=body.indexOf(topic.slice(0,index));
        const end=body.indexOf(topic.slice(index),start+index);
        return start>=0&&end>=start+index&&end-start-index<=12;
      }))return 'artifact';
    }
  }
  if(analysis.test(cue)&&clauses.some(part=>part.includes(verb)&&clean(part).includes(noun)&&!historical.test(part.slice(0,part.indexOf(verb)))))return 'operation';
  return null;
}

const uncertain=/如果|可能|是否|不一定|待定|不确定|没确定|尚未|未知|打算|假设|决定前|不再|改口|记错|据说|据称|不代表|以为|计划是|原定|假如|例如|比如|仍需|曾经|当时|[？?]/u;
const current=/^(?:项目|本项目|本轮|当前|目前|现在|本次|这次|本版|这版|本期|这批|今天|本批|实际|已确认|确认|核实后|本次的|现阶段|这份)?(?:是|为|的)?$/u;
const targeted=/^(?:(?:这份|本份|这次|当前|本次|这版|本版|这篇)?(?:报告|文件|文档|稿子|分析|材料|简报|内容|版本|手册|正文)?(?:是|要|只|主要|专门|需要|将)?)(?:提供给|给|面向|发给|交给|写给|供|发往|送给|呈给|读者是|受众是|受众为|读者为|使用者是|收件人是)([\p{L}0-9_-]{2,20}?)(?:看|用|读|阅读|使用|审阅|审议|审查|过目|参考|汇报|展示|讲|听|审批|审核)?(?:的|的稿子|的版本|的材料|的报告|了)?$/u;
const multi=/和|以及|同时|或|与|等人|并且|分别|另外|还有|不是|不含|还有|之外|除外/u;
const eligibleValue=value=>value&&!multi.test(value)&&!uncertain.test(value)&&!/(?:不给|不发|不是|不面向|无需|还没|未确认|不需要|不要|待确认)/u.test(value);

export function contextualFacts(query,guards){
  const output=new Set();
  const parts=normalizedCue(query).split(/[，,。；;！!\n]/u);
  for(const part of parts){
    if(!part||uncertain.test(part)||historical.test(part)||/上期|原以为|上个月的|下期|上一|上轮|去年|原先|近期可能|旧版|过去|此前/u.test(part))continue;
    const reader=targeted.exec(part)?.[1];
    if(eligibleValue(reader)&&!/(?:给我|给你|写给我|请给|^发给我)/u.test(part)&&!/(?:看|讲|用|读|听|汇报|展示)的/u.test(reader))output.add(`面向${reader}`);
    for(const term of guards){
      if(term.key.startsWith('slot:')){
        const slot=term.key.slice(5),value=term.value;
        const offset=part.indexOf(value);
        if(offset<0||multi.test(part)||!eligibleValue(part))continue;
        const left=part.slice(0,offset),right=part.slice(offset+value.length);
        if(/(?:并非|未|非|不|别|没有|不是|取消|无须|不再|不适用|不要|排除|除了)$/u.test(left))continue;
        if(slot==='面向'){
          const addressed=/(?:给|供|面向|送交|呈报|交给|发给|针对|读者是|受众是|收件人为|写给)$/u.test(left)&&/^(?:看|读|用|听|审|参考|审阅|过目|阅读|使用|审核|改|做|评审|汇报|分享|展示|收到|讲|的|们|$)/u.test(right);
          const requested=/^(?:们)?(?:要看|需要看|要用|需要用|要读|想看|开会用|.{0,8}开会要用)/u.test(right);
          if((addressed||requested)&&!/(?:不|没|未|取消|除了|不是).{0,4}$/u.test(left))output.add(term.text);
        }else if(slot==='阶段'&&/^(?:阶段|环节|时期)(?:了|中|的|$)/u.test(right)&&/(?:到|进入|是|处于|处在|处在了|到了|进行到|进入了|转入|已到|目前|当前|现在)$/u.test(left))output.add(term.text);
        else if(left.endsWith(`${slot}=`)&&current.test(left.slice(0,-slot.length-1))&&!right)output.add(term.text);
        else if([`${slot}为`,`${slot}是`,`${slot}:`,`${slot}用`,`${slot}选`,`${slot}采用`].some(label=>left.endsWith(label)&&current.test(left.slice(0,-label.length)))&&!right)output.add(term.text);
        else if(/渠道|方式|模式|类型|类别|用途|格式|版本|介质|工艺|线路|流程|平台/u.test(slot)&&/^(?:本次|这次|本版|这版|本轮|实际|当前|这批)?(?:只|改|采用|使用)?(?:走|选用|用|选|是|做的是|按|采用|使用)$/u.test(left)&&/^(?:的|版本|版|流程|方式|$)$/u.test(right))output.add(term.text);
      }else if(term.key.startsWith('flag:')){
        const [,subject,action]=term.key.split(':');
        const start=part.indexOf(subject),end=part.lastIndexOf(action);
        if(start<0||end<start+subject.length||!/^(?:过了|完了|完成了|完毕|过|了|完成|$)$/u.test(part.slice(end+action.length)))continue;
        const between=part.slice(start+subject.length,end);
        if(!/^(?:我把|我们把|把|已确认|本次|本期|当前|这次|经确认|确认|今天|刚刚)?$/u.test(part.slice(0,start)))continue;
        if(/^(?:昨天|今日|今天|刚刚|刚才)?(?:已|已经|刚|刚刚|完成了|做完|逐项|逐句|全部|都已|都已经|刚完成)(?:在[\p{L}0-9_-]{2,8})?$/u.test(between)&&!/(?:不|未|没有|待|需|准备|应当|将要|预计|计划|尚)/u.test(between))output.add(`${subject}已${action}`);
      }
    }
  }
  return [...output];
}
