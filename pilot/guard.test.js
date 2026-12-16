import test from 'node:test';
import assert from 'node:assert/strict';
import { guardDecision, legacyVeto } from '../applicability.js';
import { compileCorrection, ExperienceCycle, matchAuthored } from '../experience-cycle.js';
import { intent, MemoryStore } from '../memory.js';
import { SemanticRecall } from '../semantic.js';

const cue='保存之后字段值丢失';
const teaching=`下次遇到${cue}，先检查持久化回执；仅当：目标字段之前已经成功回填、先前填入的是有效值；排除：使用故障演示的沙盒项目`;
const guards={required:['目标字段之前已经成功回填','先前填入的是有效值'],excluded:['使用故障演示的沙盒项目']};
const card={id:'card1',cue,guards,authored:true,evidence:['example-evidence'],action:'先检查持久化回执'};
const entail={entail:3,neutral:0,contradict:-2}, unknown={entail:1,neutral:2,contradict:-1}, contradicted={entail:-2,neutral:0,contradict:3};

test('a guard is scoped, not stored as a loose preference, and cannot bypass checking by literal match',()=>{
  assert.deepEqual(JSON.parse(compileCorrection(teaching).slice(7)).guards,guards);
  assert.equal(intent(`${teaching}；仅当：目标字段已经填写`),null);
  assert.equal(compileCorrection(`下次遇到${cue}，先检查持久化回执；排除：`),null);
  assert.equal(intent(`${teaching}、使用故障演示的沙盒项目`),null);
  assert.deepEqual(matchAuthored(`${cue}，现在看到了`,[card]),[]);
});

test('present, missing and explicitly excluded facts are treated differently',()=>{
  assert.equal(guardDecision(guards,[entail,entail,contradicted]),'eligible');
  assert.equal(guardDecision(guards,[entail,unknown,contradicted]),'unknown');
  assert.equal(guardDecision(guards,[entail,entail,unknown]),'unknown');
  assert.equal(guardDecision(guards,[entail,entail,entail]),'reject');
  assert.equal(guardDecision(guards,[contradicted,entail,unknown]),'reject');
  assert.equal(guardDecision(guards,[entail]),'unknown');
  assert.ok(legacyVeto(contradicted,2));
  assert.ok(!legacyVeto(unknown,2));
  assert.ok(legacyVeto(undefined,2));
});

test('stronger version of a cue does not silently coexist with an unguarded route',()=>{
  const store=new MemoryStore(':memory:');
  try{
    const cycle=new ExperienceCycle(store);
    for(const [index,body] of [teaching,`下次遇到${cue}，先检查持久化回执`].entries())
      store.write('proj',{...intent(body),body},`session:teaching/turn:${index}`);
    const {compiled}=cycle.drain('proj');
    assert.equal(compiled,2);
    assert.equal(cycle.catalog('proj').blocked.length,1);
    assert.equal(cycle.catalog('proj').cards.length,0);
  }finally{store.close();}
});

test('mandatory constraints run before the remote request; only an evidence pointer can pass',async()=>{
  let scores=[entail,entail,unknown], calls=0;
  const engine=new SemanticRecall({embed:async texts=>texts.map(()=>Float32Array.from({length:384},(_value,position)=>position===0?1:0)),
    verify:async (_query,entries)=>entries.map((entry,index)=>({...entry,scores:scores[index],accepted:true}))});
  const batchJudge=async ({cues})=>{assert.deepEqual(cues,[cue]);calls++;return ['applies'];};
  const query=`页面${cue}，帮我看看发生在哪一步`;
  const opts={batchJudge};
  assert.equal(await engine.suggest(query,[card],opts),null);
  scores=[entail,entail,entail];
  assert.equal(await engine.suggest(query,[card],opts),null);
  assert.equal(calls,0);
  scores=[entail,entail,contradicted];
  assert.deepEqual(await engine.suggest(query,[card],opts),{decision:'verify',cue,evidence:card.evidence});
  assert.equal(calls,1);
  assert.equal(await engine.suggest(query.repeat(80),[card],opts),null);
  assert.equal(calls,1);
});
