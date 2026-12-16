import assert from 'node:assert/strict';
import test from 'node:test';
import { CognitiveMemoryRuntime } from '../core/runtime.js';

const evidence = ['mem_test'];
const card = (id, familyId, cue, action, guards = {required: [], excluded: []}, fields = {}) => ({
  id, familyId, authored: true, cue, action, guards, evidence, ...fields,
});
const check = (condition, status, evidence = [condition]) => ({condition, status, evidence});
const brief = (fields = {}) => [
  card('inner', 'brief', '编写交付简报', '保留全部技术细节', {required: ['面向内部团队'], excluded: []}, fields),
  card('outer', 'brief', '编写交付简报', '只写整体进度', {required: ['面向外部客户'], excluded: []}, fields),
];

test('normal mode applies only a unique guarded branch and otherwise asks one question', async () => {
  const runtime = new CognitiveMemoryRuntime();
  const cards = brief();
  const applied = await runtime.evaluate({query: '请编写交付简报，面向内部团队', cards, mode: 'normal'});
  assert.equal(applied.decision, 'apply');
  assert.equal(applied.reason, 'core_applied');
  assert.equal(applied.match.id, 'inner');

  const ask = await runtime.evaluate({query: '请编写交付简报', cards, mode: 'normal'});
  assert.equal(ask.decision, 'ask');
  assert.equal(ask.reason, 'needs_facts');
  assert.match(ask.question, /面向内部团队/);

  const external = await runtime.evaluate({query: '请编写交付简报，面向外部客户', cards, mode: 'normal'});
  assert.equal(external.match.id, 'outer');
});

test('third options, negations, history and unrelated queries do not leak an action', async () => {
  const runtime = new CognitiveMemoryRuntime();
  const cards = [
    ...brief(),
    card('fallback', 'brief', '编写交付简报', '默认做法'),
  ];
  const third = await runtime.evaluate({query: '请编写交付简报，面向合作伙伴', cards, mode: 'normal'});
  assert.equal(third.match.id, 'fallback');
  for (const query of ['不要再编写交付简报，面向内部团队', '编写交付简报，上次做过', '编写交付简报已经完成', '轮胎有哪些品牌']) {
    const result = await runtime.evaluate({query, cards, mode: 'normal'});
    assert.equal(result.decision, 'silent', query);
    assert.equal(result.match, null, query);
  }
});

test('conflicts and multiple exact families are silent instead of picking by score', async () => {
  const runtime = new CognitiveMemoryRuntime();
  const cards = brief();
  const conflict = await runtime.evaluate({
    query: '请编写交付简报，面向内部团队',
    cards: [...cards, card('blocked', 'brief', '编写交付简报', '冲突做法', {required: ['面向内部团队'], excluded: []}, {blocked: true})],
    mode: 'normal',
  });
  assert.equal(conflict.decision, 'silent');
  assert.equal(conflict.reason, 'conflict');

  const multiple = await runtime.evaluate({
    query: '先生成周报，再编写交付简报',
    cards: [...cards, card('weekly', 'weekly', '生成周报', '三栏结构')],
    mode: 'normal',
  });
  assert.equal(multiple.decision, 'silent');
  assert.equal(multiple.reason, 'ambiguous');
});

test('unverified and unhelpful memories surface as hints, never as verified actions', async () => {
  const runtime = new CognitiveMemoryRuntime();
  const provisional = await runtime.evaluate({
    query: '请编写交付简报，面向内部团队',
    cards: brief({provisional: true}), mode: 'normal',
  });
  assert.equal(provisional.decision, 'hint');
  assert.equal(provisional.caution, 'provisional');
  const unhelpful = await runtime.evaluate({
    query: '请编写交付简报，面向内部团队',
    cards: brief({signal: 'unhelpful'}), mode: 'normal',
  });
  assert.equal(unhelpful.decision, 'hint');
  assert.equal(unhelpful.caution, 'unhelpful');
});

test('structured model path verifies only grounded, covered and locally non-contradicted branches', async () => {
  const cards = brief();
  const query = '请编写交付简报，面向内部团队';
  const model = {async analyze() { return {model: 'fake', result: {
    activity: {status: 'active', evidence: ['请编写交付简报']}, taskFamilyId: 'brief', slots: [],
    branches: [
      {id: 'inner', status: 'applicable', checks: [check('面向内部团队', 'matched')], support: ['面向内部团队'], missing: [], reason: '明确内部'},
      {id: 'outer', status: 'inapplicable', checks: [check('面向外部客户', 'not_matched', ['面向内部团队'])], support: ['面向内部团队'], missing: [], reason: '互斥'},
    ],
  }}; }};
  const verified = await new CognitiveMemoryRuntime({model}).evaluate({query, cards, mode: 'smart'});
  assert.equal(verified.decision, 'apply');
  assert.equal(verified.reason, 'model_verified');
  assert.equal(verified.match.id, 'inner');

  const contradicted = {async analyze() { return {result: {
    activity: {status: 'active', evidence: ['请编写交付简报']}, taskFamilyId: 'brief', slots: [],
    branches: [
      {id: 'inner', status: 'applicable', checks: [check('面向内部团队', 'matched', ['面向外部客户'])], support: ['面向外部客户'], missing: [], reason: '错误'},
      {id: 'outer', status: 'inapplicable', checks: [check('面向外部客户', 'matched', ['面向外部客户'])], support: ['面向外部客户'], missing: [], reason: '错误'},
    ],
  }}; }};
  const safe = await new CognitiveMemoryRuntime({model: contradicted}).evaluate({query: '请编写交付简报，面向外部客户', cards, mode: 'smart'});
  assert.notEqual(safe.decision, 'apply');
  assert.notEqual(safe.match?.id, 'inner');

  const unsupportedCompetitor = {async analyze() { return {result: {
    activity: {status: 'active', evidence: ['请编写交付简报']}, taskFamilyId: 'family', slots: [],
    branches: [
      {id: 'a', status: 'applicable', checks: [check('环境=生产', 'matched')], support: ['环境=生产'], missing: [], reason: 'ok'},
      {id: 'b', status: 'inapplicable', checks: [check('阶段=验收', 'not_matched', [])], support: [], missing: [], reason: '没证据也说不适用'},
    ],
  }}; }};
  const guardedCards = [
    card('a', 'family', '编写培训手册', '先核对', {required: ['环境=生产'], excluded: []}),
    card('b', 'family', '编写培训手册', '直接输出', {required: ['阶段=验收'], excluded: []}),
  ];
  const blocked = await new CognitiveMemoryRuntime({model: unsupportedCompetitor}).evaluate({query: '请编写培训手册，环境=生产', cards: guardedCards, mode: 'smart'});
  assert.notEqual(blocked.decision, 'apply');
});

test('runtime re-normalises raw model output and ignores forged provider normalisation', async () => {
  const cards = brief();
  const forged = {
    async analyze() { return {
      result: {
        activity: {status: 'active', evidence: ['请编写交付简报']}, taskFamilyId: 'brief', slots: [],
        branches: [
          {id: 'inner', status: 'applicable', checks: [check('面向内部团队', 'matched', ['原文没有的内部团队'])], support: ['原文没有的内部团队'], missing: [], reason: '编造'},
          {id: 'outer', status: 'inapplicable', checks: [check('面向外部客户', 'not_matched', ['面向内部团队'])], support: ['面向内部团队'], missing: [], reason: '互斥'},
        ],
      },
      normalized: {
        frame: {activity: {status: 'active'}, taskFamily: {id: 'brief'}},
        branches: [
          {id: 'inner', status: 'applicable', support: ['面向内部团队']},
          {id: 'outer', status: 'inapplicable', support: ['面向内部团队']},
        ],
      },
    }; },
  };
  const result = await new CognitiveMemoryRuntime({model: forged}).evaluate({query: '请编写交付简报，面向内部团队', cards, mode: 'smart'});
  assert.notEqual(result.decision, 'apply');
  assert.notEqual(result.match?.id, 'inner');
});

test('smart mode does not send zero-signal families to the decision model', async () => {
  const cards = brief();
  const model = {calls: 0, async analyze() { this.calls += 1; return null; }};
  const result = await new CognitiveMemoryRuntime({model}).evaluate({query: '轮胎有哪些品牌', cards, mode: 'smart'});
  assert.equal(model.calls, 0);
  assert.equal(result.decision, 'silent');
});

test('model failure and incomplete task families fail closed instead of becoming local actions', async () => {
  const cards = brief();
  const broken = {async analyze() { throw new Error('timeout'); }};
  const result = await new CognitiveMemoryRuntime({model: broken}).evaluate({query: '请编写交付简报，面向内部团队', cards, mode: 'smart'});
  assert.equal(result.decision, 'hint');
  assert.equal(result.reason, 'model_failed');

  const tooLarge = Array.from({length: 25}, (_, index) => card(`b${index}`, 'big', '执行大任务', `动作${index}`, {required: ['阶段=验收'], excluded: []}));
  const model = {calls: 0, async analyze() { this.calls += 1; return null; }};
  const runtime = new CognitiveMemoryRuntime({model});
  const large = await runtime.evaluate({query: '请执行大任务，阶段=验收', cards: tooLarge, mode: 'smart'});
  assert.equal(model.calls, 0);
  assert.notEqual(large.decision, 'apply');
});

test('local semantic nomination returns a family hint without binding an unverified card', async () => {
  const cards = [card('restore', 'restore', '历史归档恢复', '先读目录清单')];
  const semantic = {status: 'ready', rank: async () => [{item: {id: 'restore'}, score: 0.96}]};
  const result = await new CognitiveMemoryRuntime({semantic}).evaluate({query: '把旧资料找回来吧', cards, mode: 'smart'});
  assert.equal(result.decision, 'hint');
  assert.equal(result.reason, 'local_model');
  assert.equal(result.match, null);
  assert.equal(result.family.id, 'restore');
  assert.equal(result.candidates[0].action, '先读目录清单');
});

test('a strong vector margin remains an unverified hint when the NLI verifier abstains', async () => {
  const cards = [card('restore', 'restore', '历史归档恢复', '先读目录清单')];
  const semantic = {
    status: 'ready',
    rank: async () => [{item: {id: 'restore'}, score: 0.93}],
    suggest: async () => null,
  };
  const hinted = await new CognitiveMemoryRuntime({semantic}).evaluate({query: '我想把旧资料找回来', cards, mode: 'smart'});
  assert.equal(hinted.decision, 'hint');
  assert.equal(hinted.reason, 'local_model');
  assert.equal(hinted.match, null);
  const weak = {...semantic, rank: async () => [{item: {id: 'restore'}, score: 0.88}]};
  const silent = await new CognitiveMemoryRuntime({semantic: weak}).evaluate({query: '我想把旧资料找回来', cards, mode: 'smart'});
  assert.equal(silent.decision, 'silent');
});
