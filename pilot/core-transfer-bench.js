import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryStore, intent } from '../memory.js';
import { ExperienceCycle } from '../experience-cycle.js';
import { localRecall } from '../local-recall.js';
import { CognitiveMemoryRuntime } from '../core/runtime.js';
import { SemanticRecall } from '../semantic.js';

const DATA_DIR = fileURLToPath(new URL('./fixtures/core-transfer/', import.meta.url));
const RESULT_PATH = fileURLToPath(new URL('./core-transfer-result.json', import.meta.url));
const APPLY = 'apply', ASK = 'clarify', SILENT = 'silent';

function loadScenarios() {
  const source = fs.readFileSync(path.join(DATA_DIR, 'core-transfer-scenarios.mjs'), 'utf8');
  return source.split(/\n    task: '/u).slice(1).map(block => {
    const task = block.split("'")[0].trim();
    const rulesText = block.split('rules:')[1].split('cases:')[0];
    const rules = [...rulesText.matchAll(/\['([^']+)', '([^']+)'\]/gu)]
      .map(([, condition, action]) => ({condition: condition.trim(), action: action.trim()}));
    return {task, rules};
  });
}

function snapshotLegacy(result) {
  const action = result?.match?.action ?? null;
  return {kind: action ? APPLY : result?.question ? ASK : SILENT, action, reason: result?.reason ?? null};
}

function snapshotCore(result) {
  const action = result?.decision === 'apply' ? result.match?.action ?? null : null;
  const kind = result?.decision === 'apply' ? APPLY : result?.decision === 'ask' ? ASK : result?.decision === 'hint' ? 'hint' : SILENT;
  return {kind, action, reason: result?.reason ?? null};
}

function metrics(rows, key) {
  let correct = 0, misuse = 0, falseApply = 0, wrongAction = 0, apply = 0, clarify = 0, hint = 0, silent = 0;
  const byExpected = Object.fromEntries([APPLY, ASK, SILENT].map(expected => [expected, {total: 0, correct: 0, apply: 0, clarify: 0, hint: 0, silent: 0}]));
  for (const row of rows) {
    const value = row[key], bucket = byExpected[row.expected];
    bucket.total += 1;
    if (value.kind === APPLY) apply += 1;
    if (value.kind === ASK) clarify += 1;
    if (value.kind === 'hint') hint += 1;
    if (value.kind === SILENT) silent += 1;
    const ok = value.kind === row.expected && (value.kind !== APPLY || value.action === row.expectedAction);
    if (ok) { correct += 1; bucket.correct += 1; }
    bucket[value.kind] += 1;
    if (value.kind === APPLY && !ok) { misuse += 1; falseApply += row.expected !== APPLY ? 1 : 0; wrongAction += row.expected === APPLY ? 1 : 0; }
  }
  return {total: rows.length, correct, accuracy: Number((correct / rows.length).toFixed(4)), misuse, falseApply, wrongAction, apply, clarify, hint, silent, byExpected};
}

const scenarios = loadScenarios();
const fixture = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'core-transfer-cases.json'), 'utf8')).results;
if (scenarios.length !== 6 || fixture.length !== 36) throw new Error('unexpected_unseen_fixture_shape');
const teachable = [];
for (const scenario of scenarios) for (const rule of scenario.rules) {
  teachable.push({task: scenario.task, condition: rule.condition, action: rule.action,
    body: `下次遇到${scenario.task}，${rule.action}；仅当：${rule.condition}`});
}
const store = new MemoryStore(':memory:');
try {
  for (const [index, item] of teachable.entries()) {
    const parsed = intent(item.body);
    if (!parsed) throw new Error(`fixture_intent_failed:${item.body}`);
    await store.proposeKnowledge('bench', {...parsed, body: item.body}, `session:bench-${index}/turn:1/${String(index).padStart(12, '0')}`);
  }
  const cycle = new ExperienceCycle(store);
  cycle.drain('bench');
  const {cards, blocked} = cycle.catalog('bench', 'session:query/turn:');
  const allCards = [...cards, ...blocked];
  const runtime = new CognitiveMemoryRuntime();
  const semantic = new SemanticRecall();
  const smartRuntime = semantic.status === 'ready' && semantic.verifier ? new CognitiveMemoryRuntime({semantic}) : null;
  const rows = [];
  for (const row of fixture) {
    const legacy = snapshotLegacy(localRecall(row.user, allCards));
    const normal = snapshotCore(await runtime.evaluate({query: row.user, cards: allCards, mode: 'normal'}));
    const smart = smartRuntime ? snapshotCore(await smartRuntime.evaluate({query: row.user, cards: allCards, mode: 'smart'})) : null;
    rows.push({id: row.id, user: row.user, expected: row.expected, expectedAction: row.expectedAction, legacy, normal, smart});
  }
  const result = {
    benchmark: 'frozen 36 condition-transfer replay (not an independent blind test)',
    source: 'pilot/fixtures/core-transfer/core-transfer-cases.json',
    fixtureLoaded: rows.length,
    cards: allCards.length,
    semanticAvailable: Boolean(smartRuntime),
    metrics: {legacy: metrics(rows, 'legacy'), normal: metrics(rows, 'normal'), ...(smartRuntime ? {smartLocal: metrics(rows, 'smart')} : {})},
    rows,
  };
  fs.writeFileSync(RESULT_PATH, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({benchmark: result.benchmark, cards: result.cards, semanticAvailable: result.semanticAvailable, metrics: result.metrics}, null, 2));
} finally {
  store.close?.();
}
