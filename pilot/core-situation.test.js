import assert from 'node:assert/strict';
import test from 'node:test';
import { answerFor, branchVerdicts, extractSituationFrame, missingLabels, parseCondition, questionFor } from '../core/situation.js';
import { decideFromBranches, normalizeModelResult } from '../core/applicability.js';

const evidence = ['mem_test'];
const guarded = (id, required, excluded = [], fields = {}) => ({
  id, familyId: 'family', authored: true, cue: '编写培训手册', action: `动作-${id}`,
  guards: {required, excluded}, evidence, ...fields,
});

test('condition syntax and task activity reject negation, completion and historical mentions', () => {
  assert.deepEqual(parseCondition('面向内部团队'), {text: '面向内部团队', key: 'slot:面向', value: '内部团队', kind: 'slot'});
  assert.equal(parseCondition('部署已经通过审批').key, 'flag:部署:通过审批');

  const cards = [guarded('a', ['面向内部团队'])];
  const status = query => extractSituationFrame({query, cards, allowSemanticFamily: false}).activity.status;
  assert.equal(status('请编写培训手册，面向内部团队'), 'active');
  for (const query of ['不要再编写培训手册', '别编写培训手册', '不做编写培训手册', '编写培训手册已经完成', '编写培训手册，上次做过', '上次编写培训手册，这次只检查附件']) {
    assert.notEqual(status(query), 'active', query);
  }
  assert.equal(status('上次编写培训手册，现在重新编写培训手册，面向内部团队'), 'active');
  const eventCards = [{id: 'queue', familyId: 'queue', authored: true, cue: '队列重复入队', action: '核对幂等键', evidence, guards: {required: [], excluded: []}}];
  assert.equal(extractSituationFrame({query: '遇到队列重复入队了，帮我分析', cards: eventCards}).activity.status, 'active');
  assert.equal(extractSituationFrame({query: '假设想把封存文件找回来', cards, allowSemanticFamily: true}).activity.status, 'uncertain');
});

test('branch checks distinguish present, contradicted, sibling and explicit third values', () => {
  const cards = [
    guarded('internal', ['面向内部团队']),
    guarded('external', ['面向外部客户']),
    {id: 'fallback', familyId: 'family', authored: true, cue: '编写培训手册', action: '默认做法', evidence, guards: {required: [], excluded: []}},
  ];
  const internal = branchVerdicts(cards, {query: '请编写培训手册，面向内部团队', facts: []}).branches;
  assert.equal(internal.find(item => item.id === 'internal').status, 'applicable');
  assert.equal(internal.find(item => item.id === 'external').status, 'inapplicable');

  const third = branchVerdicts(cards, {query: '请编写培训手册，面向合作伙伴', facts: []}).branches;
  assert.equal(third.find(item => item.id === 'internal').status, 'inapplicable');
  assert.equal(third.find(item => item.id === 'external').status, 'inapplicable');
  assert.equal(third.find(item => item.id === 'fallback').status, 'default');
  const teamCards = [guarded('rd', ['面向研发团队']), guarded('buy', ['面向采购团队'])];
  const team = branchVerdicts(teamCards, {query: '请编写培训手册，面向研发团队', facts: []}).branches;
  assert.equal(team.find(item => item.id === 'rd').status, 'applicable');
  assert.equal(team.find(item => item.id === 'buy').status, 'inapplicable');

  const excluded = guarded('not-external', [], ['面向外部客户']);
  assert.equal(branchVerdicts([excluded], {query: '请编写培训手册，面向外部客户', facts: []}).branches[0].status, 'inapplicable');
  assert.equal(branchVerdicts([excluded], {query: '请编写培训手册，不是面向外部客户', facts: []}).branches[0].status, 'applicable');
});

test('missing labels cover excluded guards and answers turn into checkable condition facts', () => {
  const cards = [guarded('a', ['面向内部团队']), guarded('b', [], ['面向内部团队'])];
  const verdict = branchVerdicts(cards, {query: '请编写培训手册', facts: []});
  const labels = missingLabels(cards, verdict.branches);
  assert.deepEqual(labels.labels, ['面向内部团队']);
  assert.match(questionFor(labels.labels), /面向内部团队/);
  assert.deepEqual(answerFor('是', labels.labels), ['面向内部团队']);
  assert.deepEqual(answerFor('不是', labels.labels), ['不是面向内部团队']);
  assert.deepEqual(answerFor('内部团队', labels.labels), ['面向内部团队']);
  assert.equal(answerFor('另外换个任务', labels.labels), null);
});

test('policy asks one changing question and never applies an ambiguous or unverified action', () => {
  const cards = [guarded('a', ['面向内部团队']), guarded('b', ['面向外部客户'])];
  const missing = decideFromBranches({familyCards: cards, branches: branchVerdicts(cards, {query: '请编写培训手册', facts: []}).branches, activity: {status: 'active'}});
  assert.equal(missing.decision, 'ask');
  assert.ok(missing.question && missing.question.includes('面向内部团队'));

  const both = decideFromBranches({familyCards: cards, branches: [
    {id: 'a', status: 'applicable'}, {id: 'b', status: 'applicable'},
  ], activity: {status: 'active'}});
  assert.equal(both.decision, 'silent');
  assert.equal(both.reason, 'ambiguous');

  const unhelpful = decideFromBranches({familyCards: cards, branches: [
    {id: 'a', status: 'applicable'}, {id: 'b', status: 'inapplicable'},
  ], activity: {status: 'active'}});
  assert.equal(unhelpful.reason, 'core_applied');
  const review = decideFromBranches({familyCards: [{...cards[0], signal: 'unhelpful'}, cards[1]], branches: [
    {id: 'a', status: 'applicable'}, {id: 'b', status: 'inapplicable'},
  ], activity: {status: 'active'}});
  assert.equal(review.decision, 'hint');
  assert.equal(review.caution, 'unhelpful');
});

test('a default branch cannot override a model unknown or explicit inapplicable verdict', () => {
  const cards = [guarded('a', ['面向内部团队']),
    {id: 'fallback', familyId: 'family', authored: true, cue: '编写培训手册', action: '默认做法', evidence, guards: {required: [], excluded: []}}];
  const base = {
    cards, familyCards: cards, activity: {status: 'active'}, source: 'model', familyId: 'family',
    branches: [
      {id: 'a', status: 'inapplicable', support: ['面向外部客户'], missing: [], reason: '另一受众'},
      {id: 'fallback', status: 'applicable', support: ['请编写培训手册'], missing: [], reason: '默认'},
    ],
  };
  assert.equal(decideFromBranches(base).decision, 'apply');
  for (const status of ['unknown', 'inapplicable']) {
    const result = decideFromBranches({...base, branches: [base.branches[0], {...base.branches[1], status}]});
    assert.equal(result.decision, 'silent');
    assert.equal(result.match, null);
  }
});

test('model normalisation requires grounded active evidence and complete selected-family coverage', () => {
  const cards = [guarded('a', ['面向内部团队']), guarded('b', ['面向外部客户'])];
  const families = [{id: 'family', cue: '编写培训手册'}];
  const base = {
    activity: {status: 'active', evidence: ['请编写培训手册']}, taskFamilyId: 'family', slots: [],
    branches: [
      {id: 'a', status: 'applicable', checks: [{condition: '面向内部团队', status: 'matched', evidence: ['面向内部团队']}], support: ['面向内部团队'], missing: [], reason: 'ok'},
      {id: 'b', status: 'inapplicable', checks: [{condition: '面向外部客户', status: 'not_matched', evidence: ['面向内部团队']}], support: [], missing: [], reason: 'no'},
    ],
  };
  assert.ok(normalizeModelResult(base, {families, candidates: cards, query: '请编写培训手册，面向内部团队', facts: []}));
  assert.equal(normalizeModelResult({...base, activity: {status: 'active', evidence: ['']}}, {families, candidates: cards, query: '请编写培训手册', facts: []}), null);
  assert.equal(normalizeModelResult({...base, branches: base.branches.slice(0, 1)}, {families, candidates: cards, query: '请编写培训手册', facts: []}), null);
  const hallucinated = normalizeModelResult({...base, branches: [
    {id: 'a', status: 'applicable', checks: [{condition: '面向内部团队', status: 'matched', evidence: ['不存在的原文']}], support: ['不存在的原文'], missing: [], reason: 'fake'}, base.branches[1],
  ] }, {families, candidates: cards, query: '请编写培训手册，面向内部团队', facts: []});
  assert.equal(hallucinated.branches.find(item => item.id === 'a').status, 'unknown');
  const factBacked = normalizeModelResult({...base, branches: [
    {id: 'a', status: 'applicable', checks: [{condition: '面向内部团队', status: 'matched', evidence: ['内部团队']}], support: ['内部团队'], missing: [], reason: 'observed'}, base.branches[1],
  ] }, {families, candidates: cards, query: '请编写培训手册', facts: ['面向内部团队']});
  assert.equal(factBacked.branches.find(item => item.id === 'a').status, 'applicable');
  const missingCheck = normalizeModelResult({...base, branches: [
    {id: 'a', status: 'applicable', checks: [{condition: '面向内部团队', status: 'unknown', evidence: []}], support: ['请编写培训手册'], missing: [], reason: '未核对'}, base.branches[1],
  ] }, {families, candidates: cards, query: '请编写培训手册，面向内部团队', facts: []});
  assert.equal(missingCheck.branches.find(item => item.id === 'a').status, 'unknown');
  const omittedChecks = normalizeModelResult({...base, branches: [
    {id: 'a', status: 'applicable', support: ['面向内部团队'], missing: [], reason: '省略检查'}, base.branches[1],
  ] }, {families, candidates: cards, query: '请编写培训手册，面向内部团队', facts: []});
  assert.equal(omittedChecks.branches.find(item => item.id === 'a').status, 'unknown');
  const inactive = normalizeModelResult({activity: {status: 'inactive', evidence: ['上次']}, taskFamilyId: null, branches: []}, {families, candidates: cards, query: '上次编写培训手册', facts: []});
  assert.equal(inactive.frame.activity.status, 'inactive');
});
