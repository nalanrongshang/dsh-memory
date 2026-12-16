import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryStore, intent } from '../memory.js';
import { ExperienceCycle, compileCorrection, matchAuthored, matchExperience } from '../experience-cycle.js';

const project='p_demo', ready='不要用固定延时，先等目标控件可交互。';
const state={phase:'choose_wait',object:'dynamic_form',visible:true,interactable:false};
function teach(store,text,session){
  const note=intent(text,'browser');
  assert.equal(note.kind,'experience');
  return store.proposeKnowledge(project,{...note,body:text},`session:${session}/turn:1`).memoryId;
}

test('离线归纳受限于证据，保留原文、合并等价经验、撤销和版本状态不漏召回',()=>{
  const store=new MemoryStore(':memory:');
  try{
    const cycle=new ExperienceCycle(store);
    const first=teach(store,ready,'teach');
    const second=teach(store,'别用固定等待；等待目标按钮可以点击。','again');
    const contextOnly=teach(store,`${ready}但旧版页面除外。`,'exception');
    assert.equal(compileCorrection(`${ready}但旧版页面除外。`),null);
    assert.equal(compileCorrection('不要用固定延时，先等目标控件可交互后马上提交。'),null);
    assert.deepEqual(cycle.cards(project),[]);
    const result=cycle.drain(project,{limit:1});
    assert.equal(result.processed,1);
    assert.equal(cycle.drain(project).processed,2);
    assert.equal(cycle.drain(project).processed,0);
    const [card]=cycle.cards(project);
    assert.equal(card.evidenceCount,2);
    assert.deepEqual(new Set(card.evidence),new Set([first,second]));
    assert.deepEqual(cycle.cards(project,'session:teach/turn:')[0].evidence,[second]);
    assert.equal(store.read(project,first).body,ready);
    assert.match(store.read(project,contextOnly).body,/旧版页面除外/);
    assert.equal(store.read(project,first).status,'candidate');
    assert.deepEqual(cycle.cards('p_other'),[]);
    const conflict=teach(store,'不要等目标控件可交互，改成固定延时。','conflict');
    assert.equal(cycle.drain(project).processed,1);
    assert.deepEqual(cycle.cards(project),[]);
    assert.deepEqual(cycle.cards(project,'session:conflict/turn:'),[]);
    assert.equal(store.revoke(project,conflict),true);
    assert.equal(store.revoke(project,first),true);
    assert.equal(store.read(project,first),null);
    assert.deepEqual(cycle.cards(project)[0].evidence,[second]);
    store.db.prepare('UPDATE recall_records SET created=0 WHERE id=?').run(second);
    assert.deepEqual(cycle.cards(project),[]);
  }finally{store.close();}
});

test('相同词语不绕过现场条件；模型与候选适配器可以插拔',async()=>{
  const store=new MemoryStore(':memory:');
  try{
    const cycle=new ExperienceCycle(store);
    const source=teach(store,ready,'teach');
    cycle.drain(project);
    const cards=cycle.cards(project);
    const match=async(input,config)=>matchExperience({...input,cue:'动态表单弹窗已显示'},cards,config);
    assert.deepEqual((await match(state)).evidence,[source]);
    assert.equal((await match({...state,interactable:undefined})).decision,'verify');
    for(const change of [{interactable:true},{object:'permission'},{phase:'execute'},{visible:false},{visible:undefined}]){
      assert.equal((await match({...state,...change})).decision,'no_recall');
    }
    const [card]=cards;
    const fromExternal=await matchExperience(state,[{...card,tags:[]}],{
      candidateProviders:[async()=>['wrong-project',card.id]],
      judge:async({routes,item,applicability})=>{
        assert.deepEqual(routes,['external']);
        assert.equal(item.id,card.id);
        assert.equal(applicability,'applicable');
        return 0.75;
      },
    });
    assert.equal(fromExternal.decision,'reference');
    assert.equal((await match(state,{judge:()=>0})).decision,'no_recall');
    assert.equal((await matchExperience({...state,cue:'密码: abc1234'},cards)).decision,'no_recall');
  }finally{store.close();}
});

test('同项目的四类浏览器教导按不同阶段区分，旧版整理标记可以重建',async()=>{
  const store=new MemoryStore(':memory:');
  try{
    const cycle=new ExperienceCycle(store);
    const oldId=teach(store,ready,'teach');
    store.db.prepare('INSERT INTO experience_compiled VALUES(?,1,NULL)').run(oldId);
    teach(store,'不要用固定延时，先等列表加载完成，再核对条数。','teach');
    teach(store,'不要写死选择器，先用标签定位。','teach');
    teach(store,'不要只看成功提示，先核对页面回填值。','teach');
    assert.equal(cycle.status(project).pending,4);
    assert.equal(cycle.drain(project).compiled,4);
    const cards=cycle.cards(project);
    assert.equal(cards.length,4);
    assert.match((await matchExperience({...state,object:'loading_list'},cards)).reference,/条数/);
    assert.match((await matchExperience({...state,object:'form_field',phase:'choose_locator'},cards)).reference,/标签/);
    assert.match((await matchExperience({...state,object:'form_field',phase:'verify_result'},cards)).reference,/回填值/);
    assert.equal((await matchExperience({...state,object:'form_field'},cards)).decision,'no_recall');
    assert.equal(cycle.status(project).pending,0);
  }finally{store.close();}
});

test('跨场景自然语言教导只按明确锚点入库，冲突和否定不召回',()=>{
  const store=new MemoryStore(':memory:');
  try{
    const cycle=new ExperienceCycle(store);
    const text='下次遇到「队列重复入队」，先核对幂等键和去重窗口。';
    assert.equal(intent(text).kind,'experience');
    const source=teach(store,text,'teach');
    assert.equal(compileCorrection('下次遇到这个问题，先看原因。'),null);
    assert.equal(compileCorrection('下次遇到队列重复入队，先核对幂等键。本次不要记。'),null);
    cycle.drain(project);
    assert.deepEqual(matchAuthored('怎么处理队列重复入队？',cycle.cards(project))[0].evidence,[source]);
    assert.deepEqual(matchAuthored('没有遇到队列重复入队',cycle.cards(project)),[]);
    assert.deepEqual(matchAuthored('怎么处理队列重复入队？',cycle.cards('p_other')),[]);
    const conflict=teach(store,'以后遇到队列重复入队，先核对队列投递日志。','second');
    cycle.drain(project);
    assert.equal(cycle.status(project).conflicts,1);
    assert.deepEqual(matchAuthored('怎么处理队列重复入队？',cycle.cards(project)),[]);
    store.revoke(project,conflict);
    assert.equal(cycle.status(project).conflicts,0);
    assert.equal(matchAuthored('怎么处理队列重复入队？',cycle.cards(project)).length,1);
  }finally{store.close();}
});
