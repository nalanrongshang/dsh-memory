import { sensitive, words } from './memory.js';
import { createJevJudge } from './jev.js';
import { evaluateCard } from './card-policy.js';

const labels = new Set(['applies', 'does_not_apply', 'unknown']);
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !sensitive(v) && !v.includes('\0');
export const policies = Object.freeze(['facts', 'lexical', 'nli', 'facts_nli', 'jev', 'facts_jev']);

// Only the host supplies the source turn and structured conditions; a model cannot
// create trustworthy facts, select the project, or change the content on disk.
function precheck(input) {
  if (!input || !text(input.sourceText, 500) || !text(input.quote, 500)
      || !text(input.claim, 220) || !input.sourceText.includes(input.quote)) return 'unverifiable_source';
  if (input.doNotRemember === true) return 'do_not_remember';
  if (input.sameProject !== true) return 'outside_project';
  if (input.conflict === true) return 'existing_conflict';
  return null;
}

function factVerdict(input) {
  const constraints = input.constraints ?? [];
  if (!Array.isArray(constraints) || !constraints.length) return 'unknown';
  let missing = false;
  for (const condition of constraints) {
    if (!condition || typeof condition.key !== 'string' || !['string','boolean','number'].includes(typeof condition.equals)) return 'unknown';
    const facts = input.facts;
    if (!facts || !Object.hasOwn(facts, condition.key) || facts[condition.key] == null) missing = true;
    else if (facts[condition.key] !== condition.equals) return 'does_not_apply';
  }
  return missing ? 'unknown' : 'applies';
}

function lexicalVerdict(input) {
  const source = words(input.sourceText), claim = words(input.claim);
  return claim.size && [...claim].filter(word => source.has(word)).length / claim.size >= .6 ? 'applies' : 'unknown';
}

export async function evaluateDraft(input, {policy = 'facts', judge, timeoutMs = 6000} = {}) {
  if (!policies.includes(policy)) throw new TypeError('unknown policy');
  const result = (decision, reason, evaluatedModel = false) => ({decision, reason, evaluatedModel});
  const blocked = precheck(input);
  if (blocked) return result('blocked', blocked);
  const verdict = factVerdict(input);
  if (policy === 'facts' || policy.startsWith('facts_')) {
    if (verdict !== 'applies' || policy === 'facts') return result(verdict, `facts_${verdict}`);
  }
  if (policy === 'lexical') return result(lexicalVerdict(input), 'lexical_overlap');
  if (typeof judge !== 'function') return result('unknown', 'model_unavailable');
  let timer;
  try {
    const abort = new AbortController();
    const value = await Promise.race([
      Promise.resolve().then(() => judge({quote: input.sourceText, claim: input.claim, signal: abort.signal})),
      new Promise(resolve => { timer = setTimeout(() => { resolve(null); abort.abort(); }, timeoutMs); }),
    ]);
    return labels.has(value) ? result(value, `model_${value}`, true) : result('unknown', 'model_unavailable', true);
  } catch { return result('unknown', 'model_unavailable', true); }
  finally { clearTimeout(timer); }
}

export async function evaluateCardDraft(input, {judge, timeoutMs = 6000} = {}) {
  return evaluateCard(input, {judge, timeoutMs});
}

export const createLocalDraftJudge = engine => async ({quote, claim, signal}) => {
  const [result] = (await engine.verifier?.(quote, [{item: {cue: claim}}])) ?? [];
  const s = result?.scores;
  if (signal?.aborted || !s || ![s.entail, s.neutral, s.contradict].every(Number.isFinite)) return null;
  if (s.entail - Math.max(s.neutral, s.contradict) >= .5) return 'applies';
  if (s.contradict - Math.max(s.entail, s.neutral) >= .5) return 'does_not_apply';
  return 'unknown';
};

// Synthetic-only CLI/bench by default. Never passes the source title, ID or full history.
export function createJevDraftJudge(apiKey) {
  const judge = createJevJudge({apiKey});
  return judge && (async ({quote, claim, signal}) => (await judge({query: quote, cues: [claim], signal}))?.[0]);
}

