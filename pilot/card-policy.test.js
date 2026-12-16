import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCard } from '../card-policy.js';

const base = {sourceText:'本项目只在登录页先读回字段值。', quote:'先读回字段值。', sameProject:true,
  draft:{trigger:'本项目登录页回填完成后。', action:'先读回字段值。'}};

test('完整卡片要求必需字段都有来源支持', async () => {
  const out = await evaluateCard(base, {judge:()=>'applies'});
  assert.equal(out.decision, 'eligible');
  assert.equal(out.fields.length, 2);
});

test('缺证据或范围扩大只能保留候选', async () => {
  const out = await evaluateCard({...base, draft:{...base.draft, exception:'所有页面都必须跳过核对'}}, {judge:()=>'applies'});
  assert.equal(out.decision, 'candidate');
  assert.ok(out.warnings.some(warning => warning.reason === 'scope_expansion'));
});

test('明确反证拒绝整张卡', async () => {
  const out = await evaluateCard({...base, draft:{...base.draft, action:'不要读回字段值。'}}, {
    judge:({field}) => field === 'action' ? 'does_not_apply' : 'applies'
  });
  assert.equal(out.decision, 'rejected');
  assert.equal(out.reason, 'field_contradiction');
});


test('源侧指定了关键例外时，草稿遗漏它不能通过', async () => {
  const out = await evaluateCard({...base, requiredEvidenceFields:['exception']}, {judge:()=>'applies'});
  assert.equal(out.decision,'candidate');
  assert.equal(out.reason,'required_field_omitted');
});

test('无模型结果与模型主动判缺证分别记录，硬阻断不会调用模型', async () => {
  const out = await evaluateCard(base,{judge:({field})=>field==='action' ? null : 'unknown'});
  assert.equal(out.reason,'model_unavailable');
  assert.deepEqual(out.fields.map(field=>field.available),[true,false]);
  const blocked = await evaluateCard({...base,doNotRemember:true},{judge:()=>assert.fail('must not call')});
  assert.equal(blocked.decision,'blocked');
  assert.equal(blocked.calls,0);
});
