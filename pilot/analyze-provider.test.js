import assert from 'node:assert/strict';
import test from 'node:test';
import { createDecisionProvider } from '../decision-provider.js';

const config = {decisionBaseUrl: 'https://example.test/v1', decisionApiKey: 'fake-testing-credential', decisionModel: 'test-model'};
const families = [{id: 'brief', cue: '编写交付简报'}];
const candidates = [
  {id: 'inner', familyId: 'brief', authored: true, cue: '编写交付简报', action: '保留全部技术细节', guards: {required: ['面向内部团队'], excluded: []}, evidence: ['mem_inner'], source: 'session:private/should-not-send', body: 'private body should not be sent'},
  {id: 'outer', familyId: 'brief', authored: true, cue: '编写交付简报', action: '只写整体进度', guards: {required: ['面向外部客户'], excluded: []}, evidence: ['mem_outer']},
];
const reply = payload => ({ok: true, text: async () => JSON.stringify({model: 'test-model', choices: [{message: {content: JSON.stringify(payload)}}]})});
const valid = {
  activity: {status: 'active', evidence: ['请编写交付简报']}, taskFamilyId: 'brief', slots: [],
  branches: [
    {id: 'inner', status: 'applicable', checks: [{condition: '面向内部团队', status: 'matched', evidence: ['面向内部团队']}], support: ['面向内部团队'], missing: [], reason: '受众明确'},
    {id: 'outer', status: 'inapplicable', checks: [{condition: '面向外部客户', status: 'not_matched', evidence: ['面向内部团队']}], support: ['面向内部团队'], missing: [], reason: '互斥'},
  ],
};

test('analyze sends bounded situation data and returns a host-normalised frame', async () => {
  let calls = 0;
  const provider = createDecisionProvider(config, {env: {}, fetchImpl: async (_url, options) => {
    calls += 1;
    const wire = JSON.parse(options.body); assert.equal(wire.temperature, 0);
    const payload = JSON.parse(wire.messages[1].content);
    assert.equal(payload.current, '请编写交付简报，面向内部团队');
    assert.deepEqual(payload.observed_facts, ['直接工具事实']);
    assert.deepEqual(Object.keys(payload).sort(), ['candidates', 'current', 'families', 'observed_facts'].sort());
    assert.equal(payload.candidates[0].id, 'inner');
    assert.equal(payload.candidates[0].familyId, 'brief');
    assert.equal(payload.candidates[0].action, '保留全部技术细节');
    assert.equal(JSON.stringify(payload).includes('private body'), false);
    assert.equal(JSON.stringify(payload).includes('session:private'), false);
    return reply(valid);
  }});
  const first = await provider.analyze({query: '请编写交付简报，面向内部团队', facts: ['直接工具事实'], families, candidates});
  assert.equal(first.normalized.frame.activity.status, 'active');
  assert.equal(first.normalized.frame.taskFamily.id, 'brief');
  assert.equal(first.normalized.branches.find(item => item.id === 'inner').status, 'applicable');
  await provider.analyze({query: '请编写交付简报，面向内部团队', facts: ['直接工具事实'], families, candidates});
  assert.equal(calls, 1);
  assert.equal(provider.health.state, 'ready');
});

test('analyze fails closed on invalid protocol, invented evidence, unsafe input and inactive-with-action replies', async () => {
  let calls = 0;
  const provider = createDecisionProvider(config, {env: {}, fetchImpl: async (_url, options) => {
    calls += 1;
    const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
    if (payload.current.startsWith('令牌')) return reply(valid);
    return reply({...valid, branches: [{id: 'ghost', status: 'applicable', support: ['面向内部团队']} ]});
  }});
  assert.equal(await provider.analyze({query: '令牌是 test-secret-value', families, candidates}), null);
  assert.equal(await provider.analyze({query: '请编写交付简报，面向内部团队', families, candidates: []}), null);
  assert.equal(await provider.analyze({query: '请编写交付简报，面向内部团队', facts: ['令牌：fake-secret'], families, candidates}), null);
  const invalid = await provider.analyze({query: '请编写交付简报，面向内部团队', families, candidates});
  assert.equal(invalid, null);
  assert.equal(provider.health.state, 'failed');

  const hallucinated = createDecisionProvider(config, {env: {}, fetchImpl: async () => reply({...valid, branches: [
    {id: 'inner', status: 'applicable', checks: [{condition: '面向内部团队', status: 'matched', evidence: ['原文根本没有的句子']}], support: ['原文根本没有的句子'], missing: [], reason: '编造'},
    valid.branches[1],
  ]})});
  const result = await hallucinated.analyze({query: '请编写交付简报，面向内部团队', families, candidates});
  assert.equal(result.normalized.branches.find(item => item.id === 'inner').status, 'unknown');

  const inactive = createDecisionProvider(config, {env: {}, fetchImpl: async () => reply({activity: {status: 'inactive', evidence: ['上次']}, taskFamilyId: null, branches: []})});
  const stopped = await inactive.analyze({query: '上次编写交付简报', families, candidates});
  assert.equal(stopped.normalized.frame.activity.status, 'inactive');
  assert.equal(stopped.normalized.branches.length, 0);
  assert.equal(calls, 1);
});

test('analyze rejects credential-like text in candidate fields before any network call', async () => {
  let calls = 0;
  const provider = createDecisionProvider(config, {env: {}, fetchImpl: async () => { calls += 1; return reply(valid); }});
  const unsafe = [
    {...candidates[0], action: 'api_key=very-secret-token'},
    {...candidates[0], guards: {required: ['api_key=very-secret-token'], excluded: []}},
  ];
  for (const candidate of unsafe) {
    assert.equal(await provider.analyze({query: '请编写交付简报，面向内部团队', families, candidates: [{...candidate}, candidates[0]]}), null);
  }
  assert.equal(calls, 0);
});
