import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryStore,intent} from '../memory.js';
import {ExperienceCycle} from '../experience-cycle.js';
import {BranchRouter,readFacts} from '../branch-router.js';
import {localRecall} from '../local-recall.js';
import {editRequest,commitEdit,proposeEdit,recordExample} from '../revision.js';
import {ExperienceMaintenance} from '../maintenance.js';
import {SemanticRecall} from '../semantic.js';

const project='laboratory',scope={project,session:'work'},cue='整理测量记录';
const base=`下次遇到${cue}，保留全部原始数据`;
const other=`下次遇到${cue}，只留统计结果；仅当：面向审查团队`;
const source=index=>`session:test${index}/turn:1/abcdef123456`;
function fixture(context,...lessons){
  const store=new MemoryStore(':memory:'),cycle=new ExperienceCycle(store);
  context.after(()=>store.close());
  const save=(body,index=1)=>store.proposeKnowledge(project,{...intent(body),body},source(index)).memoryId;
  lessons.forEach(save);
  cycle.drain(project);
  const cards=()=>{const result=cycle.catalog(project);return [...result.cards,...result.blocked];};
  const choose=facts=>localRecall(cue,cards(),{facts}).match;
  const edit=(facts,text,index=20)=>{
    const selected=choose(facts);
    return proposeEdit(store,cycle,project,{project,id:selected.id,source_id:selected.revisionId,example:facts},editRequest(text),source(index));
  };
  const apply=plan=>commitEdit(store,cycle,project,plan);
  return {store,cycle,save,cards,choose,edit,apply};
}

test('明确拒绝和已结束任务不能由语义提名绕过',context=>{
  const {cards}=fixture(context,base);
  for(const query of ['暂不整理测量记录','上次整理测量记录，这次只检查附件','整理测量记录已经完成']){
    assert.equal(localRecall(query,cards(),{family:cue}).match,null);
  }
});
test('任务对象与受众可在不同子句，不能把收件人当成文件名',context=>{
  const {cards}=fixture(context,'下次遇到编写培训手册，附上基础练习；仅当：面向新同事');
  assert.equal(localRecall('给新同事看的那本培训手册，帮我写一下。',cards()).match?.action,'附上基础练习');
  assert.equal(localRecall('请编写培训手册，面向新同事，面向外部顾问。',cards()).match,null);
});
test('冲突来源不能代替用户确认，答复可单独解决；拒绝一种风格不等于否定任务',context=>{
  const {cards}=fixture(context,other,base);
  const query='整理测量记录，附件上写面向审查团队，说明却写面向工程团队，不知道哪个是新版。';
  assert.equal(localRecall(query,cards()).reason,'needs_facts');
  assert.equal(localRecall(query,cards(),{facts:['面向审查团队']}).match.action,'只留统计结果');
  assert.equal(localRecall('请整理测量记录，面向审查团队，别写得太啰嗦。',cards()).match.action,'只留统计结果');
});
test('自然带教、临时例外、自然纠正分别是正式分支、不写入、未核对线索',context=>{
  const {choose}=fixture(context,'以后整理测量记录，如果面向审查团队，就只留统计结果。');
  assert.equal(choose(['面向审查团队']).action,'只留统计结果');
  assert.equal(intent('这里不对，月末对账要先核对本期流水和总账。').status,'candidate');
  for(const prefix of ['仅这次','只本次','仅本次','这次例外','不要记'])assert.equal(intent(`${prefix}，${base}`),null);
});
test('新条件在空闲编译前就阻断默认；暂停的特例不得回退到默认',context=>{
  const {save,cycle,choose}=fixture(context,base);
  assert.ok(choose([]));save(other,4);assert.equal(choose([]),null);
  const special=choose(['面向审查团队']);assert.ok(cycle.setPaused(project,special.id,true));
  assert.equal(choose(['面向审查团队']),null);
});
test('旧版主题停用不可因分支换 ID 自动失效',context=>{
  const {store,choose}=fixture(context,other);
  const entry=choose(['面向审查团队']);
  store.db.prepare('INSERT INTO experience_paused VALUES(?,?)').run(project,entry.familyId);
  assert.equal(choose(['面向审查团队']),null);
});
test('共存但不互斥的条件不会自动按分数选一个',context=>{
  const {choose}=fixture(context,other,`${base}；仅当：阶段=验收`);
  assert.equal(choose(['阶段=验收','面向审查团队']),null);
  assert.equal(choose(['阶段=验收']),null);
  assert.equal(choose(['阶段=验收','面向内部团队']).action,'保留全部原始数据');
});
test('追问只绑定本项目、本会话、下一轮、未变化版本和有效时间',context=>{
  const {cards,save}=fixture(context,other);
  const router=new BranchRouter();
  const ask=()=>router.decide(scope,{query:cue,facts:[]},cards(),new Set());
  assert.match(ask().question,/面向审查团队/);
  assert.equal(router.consume({...scope,project:'else'}),null);
  ask();assert.equal(router.consume({...scope,session:'new'}),null);
  const pending=router.consume(scope);assert.equal(router.consume(scope),null);
  assert.deepEqual(router.frame('审查团队',pending,cards()).facts,['面向审查团队']);
  assert.deepEqual(router.frame('审查团队',{...pending,expires:0},cards()).facts,[]);
  assert.deepEqual(router.frame('看看天气',pending,cards()).facts,[]);
  save(base,3);assert.deepEqual(router.frame('审查团队',pending,cards()).facts,[]);
});
test('工具条件需来源、对象、阶段、时间和会话匹配；矛盾不能覆盖',context=>{
  const {cards}=fixture(context,other,base);
  const receipt={...scope,turn:3,observedAt:100000,phase:'prepare',object:'doc01',source:'document.service',facts:['面向审查团队']};
  for(const change of [{session:'x'},{project:'unrelated'},{turn:2},{source:''},{object:''},{observedAt:69999},{observedAt:100001},{facts:['x，y']}])assert.equal(readFacts({...receipt,...change},scope,3,100000),null);
  const observation=readFacts(receipt,scope,3,100000);
  const router=new BranchRouter();
  const decide=facts=>router.decide(scope,{query:cue,facts},cards(),new Set(),observation);
  assert.equal(decide([]).match.action,'只留统计结果');
  assert.equal(decide(['面向内部团队']).reason,'conflict');
});
test('只学有用实例的一个差异；两项一起变或无正例则拒绝猜测',context=>{
  const {store,choose,edit,apply}=fixture(context,base);
  const positive=['面向工程团队','阶段=测试'],negative=['面向审查团队','阶段=测试'];
  const correction='不对，只保留摘要。';
  assert.equal(edit(negative,correction),null);
  recordExample(store,project,choose(positive),positive);
  assert.equal(edit(['面向审查团队','阶段=交付'],correction),null);
  const plan=edit(negative,correction);assert.equal(plan.condition,'面向审查团队');
  assert.equal(choose(negative).action,'保留全部原始数据');
  const result=apply(plan);assert.ok(result.saved&&result.checks>=3);
  assert.equal(choose(negative).action,'只保留摘要');assert.equal(choose(positive).action,'保留全部原始数据');
  assert.equal(apply(plan).reason,'duplicate');
});
test('特例改坏有用正例时整笔回滚，包括知识卡和历史',context=>{
  const {store,choose,edit,apply}=fixture(context,base);
  const positive=['面向工程团队'];recordExample(store,project,choose(positive),positive);
  const plan=edit(positive,'以后只在面向工程团队时，改为隐藏原始数据。');
  assert.equal(apply(plan).reason,'regression');assert.equal(choose(positive).action,'保留全部原始数据');
  assert.equal(store.listKnowledge(project).length,1);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS total FROM branch_changes').get().total,0);
});
test('同分支改版后旧提案、迟到事件、跨项目写均失败；恢复历史内容产生新版本',context=>{
  const {store,choose,edit,apply,cycle}=fixture(context,base,other);
  const facts=['面向审查团队'],otherFacts=['面向工程团队'];
  const initial=choose(facts),neighbor=choose(otherFacts);
  const plan=edit(facts,'这条经验改为只保留摘要。'),late=edit(facts,'这条经验改为保留修订对照表。',21);
  assert.equal(commitEdit(store,cycle,'else',plan).saved,false);
  assert.equal(apply(plan).version,2);assert.equal(apply(late).reason,'stale');
  const restored=apply(edit(facts,'把这条经验改回只留统计结果。',22));
  assert.equal(restored.version,3);assert.notEqual(restored.revision,initial.revisionId);
  assert.equal(choose(facts).id,initial.id);assert.equal(choose(otherFacts).revisionId,neighbor.revisionId);
  assert.equal(apply(plan).reason,'duplicate');
  assert.equal(store.read(project,initial.revisionId),null);
});
test('同一槽位重复决定、迟到重放、标题变化、忘掉后的防复活',context=>{
  const {store,save}=fixture(context);
  const first='本项目周报默认栏目为进展和风险。',second='本项目周报默认栏目为进展和计划。';
  const original=save(first,1);assert.equal(save(first,2),original);save(second,3);
  assert.equal(save(first,2),null);
  assert.equal(store.write(project,{...intent(first),body:first},source(1).replace('/abcdef','/title:renamed/abcdef')),null);
  const current=save(first,4);assert.ok(current&&current!==original);assert.equal(save(second,3),null);
  store.revoke(project,current);assert.equal(save(first,5),null);assert.equal(store.list(project).length,0);
});
test('反馈同事件去重，忘掉同时清除衍生正例和标记',context=>{
  const {store,cycle,choose}=fixture(context,base);
  const entry=choose([]),journal=new ExperienceMaintenance(store);
  const feedback={experienceId:entry.id,version:1,feedback:'useful',contextRef:source(12),taskRef:source(11),sourceId:entry.revisionId};
  journal.recordFeedback(project,feedback);journal.recordFeedback(project,feedback);
  assert.equal(journal.listEvents(project).length,1);cycle.signal(project,entry,'useful');
  recordExample(store,project,entry,['面向审查团队']);store.revoke(project,entry.revisionId);
  for(const table of ['branch_examples','branch_signals','experience_maintenance_events'])assert.deepEqual(store.db.prepare(`SELECT * FROM ${table}`).all(),[]);
});
test('模型只提名任务族，不能裁掉条件分支或越过事实闸门',async context=>{
  const {cards}=fixture(context,base,other);
  const engine=new SemanticRecall({embed:async texts=>texts.map(()=>Float32Array.from({length:384},(_,i)=>Number(i===0))),verify:async(_query,entries)=>{
    assert.equal(entries.length,1);return entries.map(entry=>({...entry,scores:{entail:3,neutral:0,contradict:0}}));
  }});
  const query='把采集的实测数值汇总一下';
  const suggestion=await engine.nominate(query,cards());assert.equal(suggestion.cue,cue);
  assert.equal(localRecall(query,cards(),{family:suggestion.cue}).reason,'needs_facts');
  assert.equal(localRecall(query,cards(),{family:suggestion.cue,facts:['面向审查团队']}).match.action,'只留统计结果');
});
