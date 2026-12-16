import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MemoryStore } from '../memory.js';
import { ExperienceMaintenance } from '../maintenance.js';
import { reviewAndStage } from '../maintenance-pipeline.js';

function setup(t) {
  const root=mkdtempSync(path.join(tmpdir(),'dsh-maintenance-'));
  const store=new MemoryStore(path.join(root,'recall.sqlite'));
  t.after(() => {store.close(); rmSync(root,{recursive:true,force:true});});
  return new ExperienceMaintenance(store);
}
const input = {
  draft: {title:'回填验收', trigger:'浏览器回填验收', action:'回填后读回字段值。'},
  source: {sessionId:'s1', sessionTitle:'表单回填纠正', turnRef:'turn:7'},
  evidence: {sourceText:'回填后读回字段值。', quote:'读回字段值', sameProject:true,
    constraints:[{key:'project.same', equals:true}], facts:{'project.same':true}},
};

test('有支持的草稿仅落为候选，记录来源和策略，按项目隔离', async t => {
  const journal = setup(t);
  const out = await reviewAndStage(journal, 'p1', input, {policy:'facts_jev', judge:args => {
    assert.equal(args.claim, input.draft.action);
    assert.ok(!Object.hasOwn(args, 'source'));
    return 'applies';
  }});
  assert.equal(out.event.status, 'candidate');
  assert.deepEqual(journal.listEvents('p1'), [out.event]);
  assert.deepEqual(journal.listEvents('p2'), []);
  assert.equal(out.event.source.sessionTitle, input.source.sessionTitle);
  assert.equal(out.event.assessment.policy, 'facts_jev');
  assert.equal(journal.recordFeedback('p1', {experienceId:out.event.experienceId, version:1, feedback:'deprecated'}).suggestion.status, 'paused');
});

test('禁止保存直接阻断；有反证不落草稿', async t => {
  const journal = setup(t);
  const blocked = await reviewAndStage(journal,'p1',{...input,evidence:{...input.evidence,doNotRemember:true}},
    {policy:'jev',judge:() => assert.fail('model must not be called')});
  assert.equal(blocked.assessment.decision,'blocked');
  const denied = await reviewAndStage(journal,'p1',input,{policy:'jev',judge:()=>'does_not_apply'});
  assert.equal(denied.event,null);
  assert.deepEqual(journal.listEvents('p1'), []);
});

test('结构化事实缺失不调用下游模型；超时只留待查候选', async t => {
  const journal = setup(t);
  const unknown = await reviewAndStage(journal,'p1',{...input,evidence:{...input.evidence,facts:{}}},
    {policy:'facts_jev',judge:() => assert.fail('model must not be called')});
  assert.equal(unknown.event.assessment.reason,'facts_unknown');
  const slow = await reviewAndStage(journal,'p1',input,
    {policy:'jev',timeoutMs:5,judge:()=>new Promise(()=>{})});
  assert.equal(slow.event.status,'candidate');
  assert.equal(slow.event.assessment.reason,'model_unavailable');
});
