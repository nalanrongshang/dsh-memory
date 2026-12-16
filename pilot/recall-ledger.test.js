import assert from 'node:assert/strict';
import test from 'node:test';
import {RecallLedger} from '../recall-ledger.js';

const scope = {session: 'session_a', project: 'project_a'};

test('ledger retains only the latest turn, isolates projects, and deduplicates refreshed branches', () => {
  const ledger = new RecallLedger();
  ledger.begin(scope.session, scope.project, 1);
  ledger.add(scope, {id: 'exp_a', kind: 'experience', title: '内部简报保留技术细节', preview: '保留细节', reason: 'literal', evidenceId: 'mem_a'});
  ledger.add(scope, {id: 'exp_a', kind: 'experience', title: '内部简报保留技术细节', preview: '保留细节', reason: 'local_model', evidenceId: 'mem_a'});
  assert.equal(ledger.list(scope.session, scope.project).items.length, 1);
  assert.equal(ledger.list(scope.session, scope.project).items[0].reason, 'local_model');
  assert.deepEqual(ledger.list(scope.session, 'project_b').items, []);
  ledger.add({session: scope.session, project: 'project_b'}, {id: 'exp_b', kind: 'experience'});
  assert.equal(ledger.list(scope.session, scope.project).items.length, 1);
  ledger.begin(scope.session, scope.project, 2);
  assert.deepEqual(ledger.list(scope.session, scope.project), {turn: 2, items: []});
});

test('feedback is stored on the visible item and non-experience feedback is not enabled', () => {
  const ledger = new RecallLedger();
  ledger.begin(scope.session, scope.project, 3);
  const exp = ledger.add(scope, {id: 'exp_a', kind: 'experience', title: '规则'});
  const mem = ledger.add(scope, {id: 'mem_a', kind: 'memory', title: '资料'});
  assert.equal(exp.canFeedback, true);
  assert.equal(mem.canFeedback, false);
  assert.equal(ledger.setFeedback(scope.session, scope.project, 'exp_a', 'useful').feedback, 'useful');
  assert.equal(ledger.find(scope.session, scope.project, 'exp_a').feedback, 'useful');
  assert.equal(ledger.setFeedback(scope.session, 'another', 'exp_a', 'useful'), null);
});

test('cleanup drops all in-memory recall records', () => {
  const ledger = new RecallLedger();
  ledger.begin(scope.session, scope.project, 1);
  ledger.add(scope, {id: 'exp_a', kind: 'experience', title: '规则'});
  ledger.clear();
  assert.deepEqual(ledger.list(scope.session, scope.project).items, []);
});
