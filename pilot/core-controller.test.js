import assert from 'node:assert/strict';
import test from 'node:test';
import { SituationController, catalogStamp } from '../core/controller.js';

const scope = {project: 'proj', session: 'sess'};
const cards = [{id: 'a', familyId: 'family', authored: true, cue: '编写培训手册', action: '先核对', guards: {required: ['面向内部团队'], excluded: []}, evidence: ['mem_a']}];
const request = {query: '请编写培训手册', facts: [], familyId: 'family'};
const decision = {decision: 'ask', question: '是否满足「面向内部团队」？', labels: ['面向内部团队'], familyId: 'family'};

test('pending clarification resumes only for the same project, catalog and answerable next turn', () => {
  const c = new SituationController(null);
  assert.equal(c.remember({scope, decision, request, cards}), true);
  const resumed = c.prepare({scope, user: '是', cards});
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.query, request.query);
  assert.deepEqual(resumed.facts, ['面向内部团队']);
  assert.equal(c.prepare({scope, user: '继续', cards}).resumed, false);
});

test('pending clarification is invalidated by project, expiry, guard/action change or mute change', async () => {
  const c = new SituationController(null, {ttlMs: 10});
  c.remember({scope, decision, request, cards});
  assert.equal(c.prepare({scope: {...scope, project: 'other'}, user: '是', cards}).resumed, false);
  c.remember({scope, decision, request, cards});
  assert.notEqual(catalogStamp(cards), catalogStamp([{...cards[0], action: '改成另一做法'}], new Set()));
  assert.equal(c.prepare({scope, user: '是', cards: [{...cards[0], guards: {required: ['面向外部客户'], excluded: []}}]}).resumed, false);
  c.remember({scope, decision, request, cards});
  assert.equal(c.prepare({scope, user: '是', cards, muted: new Set()}).resumed, true);
  c.remember({scope, decision, request, cards, muted: new Set()});
  assert.equal(c.prepare({scope, user: '是', cards, muted: new Set(['other'])}).resumed, false);
  const expired = new SituationController(null, {ttlMs: 1});
  expired.remember({scope, decision, request, cards});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(expired.prepare({scope, user: '是', cards}).resumed, false);
});

test('non-answer starts a new request and clears the old clarification', () => {
  const c = new SituationController(null);
  c.remember({scope, decision, request, cards});
  const fresh = c.prepare({scope, user: '换个话题，帮我写周报', cards});
  assert.deepEqual(fresh, {query: '换个话题，帮我写周报', facts: [], familyId: null, resumed: false});
  const later = c.prepare({scope, user: '是', cards});
  assert.equal(later.resumed, false);
});
