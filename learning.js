import {Formation} from './formation.js';
import {Reflection} from './reflection.js';

const reasons = {
  no_match:'未找到匹配的经验', no_candidates:'没有符合条件的经验',
  conflict:'存在互相冲突的经验', ambiguous:'有多个选择，未自动推荐',
  not_asserted:'未确认当前正在执行该任务', muted:'经验已静音或暂停',
  excluded:'本轮条件不适用', needs_facts:'仍需确认关键条件',
};

export function normalizeTask(user,cards){
  const request=/^(?:请|帮我|请帮我)?(?:给|为)(客户|外部客户|内部团队|管理层|领导|同事|合作方)(?:写|写个|写一份|撰写|编写|做一份)(?:项目进度|进度|交付)?(简报|报告|周报|邮件|方案|通知|纪要|总结|汇报|材料)[。！!]?$/u.exec(user.trim());
  if(!request)return user;
  const cue=`编写${request[2]}`;
  if(!cards.some(card=>card.cue===cue)||cards.some(card=>card.cue!==cue&&user.includes(card.cue)))return user;
  return `请${cue}，面向${request[1]}。`;
}

export class Learning {
  constructor(store){
    this.store=store;
    this.formation=new Formation(store);
    this.reflection=new Reflection(store);
  }
  observe(scope,state,skip){
    const input={project:scope.project,session:scope.session,turn:state.turn,source:state.source,
      user:skip?'':state.user,skip};
    const result=this.reflection.observe(input);
    const candidate=this.formation.observe({...input,skip:skip||!!result});
    if(result){
      state.learning.formed=1;
      state.learning.notice=`经验复盘（待核实）：${result.reason}。${result.check}`;
      state.reflectionHint=`[经验复盘] ${state.learning.notice}。请区分观察到的结果和可能原因，不把推测当作定论。`;
    }else if(candidate){
      state.learning.formed=1;
      state.learning.notice=candidate.stage==='accepted'?'已关联本次验收，尚未确认为长期规则。':'已记录本次纠正，等待验收。';
    }
  }
  explain(project,reason){
    if(!this.store.memoryCounts(project).length)return this.formation.list(project).length?'目前只有待确认的候选':'当前项目尚无已保存记忆';
    return reasons[reason]??'没有满足全部条件的参考';
  }
}
