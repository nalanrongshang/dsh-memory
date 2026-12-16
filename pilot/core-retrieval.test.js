import assert from 'node:assert/strict';
import test from 'node:test';
import { candidateBranches, completeFamilies, recallFamilies, stateSignals, tokens } from '../core/retrieval.js';

const card = (id, familyId, cue, fields = {}) => ({
  id, familyId, authored: true, cue, action: fields.action ?? '按参考做法处理', evidence: [`mem_${id}`], ...fields,
});

test('tokenisation keeps English word boundaries and exposes multi-channel recall', async () => {
  assert.deepEqual([...tokens('Deploy FAILED 部署失败')].sort(), ['deploy', 'failed', '部署', '署失', '失败'].sort());
  assert.ok(stateSignals('已经完成部署，下一页计划重试').has('completed'));
  assert.ok(stateSignals('已经完成部署，下一页计划重试').has('planned'));

  const cards = [
    card('a', 'brief', '编写交付简报', {action: '保留全部技术细节', guards: {required: ['面向内部团队'], excluded: []}}),
    card('b', 'brief', '编写交付简报', {action: '只写整体进度', guards: {required: ['面向外部客户'], excluded: []}}),
    card('c', 'weekly', '生成本周周报', {action: '使用三栏结构'}),
  ];
  const result = await recallFamilies({query: '请编写交付简报，面向内部团队', cards});
  assert.equal(result.exactFamily.id, 'brief');
  assert.equal(result.channels.exact[0].id, 'brief');
  assert.ok(result.channels.lexical.some(item => item.id === 'brief'));
  assert.ok(result.channels.condition.some(item => item.id === 'brief'));
  assert.equal(result.ranked[0].family.id, 'brief');

  const natural = await recallFamilies({query: '下发给审查团队的记录', cards: [card('d', 'audit', '整理审计记录', {guards: {required: ['面向审查团队'], excluded: []}})]});
  assert.equal(natural.channels.condition[0].familyId, 'audit');
});

test('semantic channel is nomination only and respects score plus margin', async () => {
  const cards = [card('a', 'alpha', '恢复历史归档', {action: '先读目录'}), card('b', 'beta', '恢复历史归档备份', {action: '先读索引'})];
  const semantic = {status: 'ready', rank: async () => [{item: {id: 'alpha'}, score: 0.95}, {item: {id: 'beta'}, score: 0.94}]};
  const separated = await recallFamilies({query: '把以前封存资料找回来', cards, semantic});
  assert.equal(separated.semanticFamily.id, 'alpha');
  assert.equal(separated.channels.semantic.length, 2);
  const close = {status: 'ready', rank: async () => [{item: {id: 'alpha'}, score: 0.95}, {item: {id: 'beta'}, score: 0.945}]};
  const ambiguous = await recallFamilies({query: '把以前封存资料找回来', cards, semantic: close});
  assert.equal(ambiguous.semanticFamily, null);
  const low = {status: 'ready', rank: async () => [{item: {id: 'alpha'}, score: 0.7}, {item: {id: 'beta'}, score: 0.1}]};
  assert.equal((await recallFamilies({query: '把以前封存资料找回来', cards, semantic: low})).semanticFamily, null);
});

test('completeFamilies never truncates a task family into an unsafe partial candidate set', async () => {
  const cards = [
    ...Array.from({length: 25}, (_, index) => card(`large_${index}`, 'large', '大任务族')),
    card('small', 'small', '小任务族'),
  ];
  const recall = await recallFamilies({query: '小任务族', cards});
  const selected = completeFamilies(recall.ranked, {limit: 24, includeFamilies: 4});
  assert.ok(selected.candidates.every(item => item.id !== 'large_0'));
  assert.ok(selected.candidates.some(item => item.id === 'small'));
  assert.equal(candidateBranches(recall.ranked, {limit: 24}).length, 1);
});