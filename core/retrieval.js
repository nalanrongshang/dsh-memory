import { normalizedCue } from '../teaching.js';
import { parseCondition } from './situation.js';

const splitTerms = text => String(text ?? '').normalize('NFKC').toLowerCase().match(/\p{Script=Han}+|[a-z0-9][a-z0-9_-]{1,30}/gu) ?? [];
const statePatterns = [
  ['completed', /已完成|已经完成|做完了|写完了|发完了|签完了|结束了/gu],
  ['unfinished', /未完成|尚未完成|还没完成|未结束/gu],
  ['active', /正在|仍在|进行中|处理中/gu],
  ['cancelled', /已取消|取消了|作废|撤销/gu],
  ['current', /当前|目前|现在|本轮|本次|今天|今日/gu],
  ['historical', /历史|上次|上回|昨天|昨日|以前|此前|原来|曾经/gu],
  ['planned', /计划|打算|预计|未来|明天|下次|稍后/gu],
  ['approved', /已通过|已经通过|审批通过/gu],
  ['unapproved', /未通过|尚未通过|没有通过|待审批|等待审批/gu],
];

export function tokens(text) {
  const output = new Set();
  for (const part of splitTerms(text)) {
    if (/^\p{Script=Han}/u.test(part)) {
      if (part.length === 1) output.add(part);
      for (let index = 0; index < part.length - 1; index += 1) output.add(part.slice(index, index + 2));
    } else output.add(part.toLowerCase());
  }
  return output;
}

export function stateSignals(text) {
  const value = normalizedCue(text);
  const output = new Set();
  for (const [label, pattern] of statePatterns) {
    pattern.lastIndex = 0;
    if (pattern.test(value)) output.add(label);
  }
  return output;
}

export function familyKey(card) {
  return card.familyId ?? `cue:${normalizedCue(card.cue)}`;
}

export function groupFamilies(cards) {
  const families = new Map();
  for (const card of cards.filter(entry => entry.authored)) {
    const key = familyKey(card);
    if (!families.has(key)) families.set(key, {id: key, cue: card.cue, familyId: card.familyId ?? key, cards: []});
    families.get(key).cards.push(card);
  }
  return [...families.values()];
}

function overlap(queryTokens, targetTokens) {
  if (!queryTokens.size || !targetTokens.size) return 0;
  let hit = 0;
  for (const token of targetTokens) if (queryTokens.has(token)) hit += 1;
  return hit / Math.sqrt(targetTokens.size);
}

function guardTerms(cards) {
  return ['required', 'excluded'].flatMap(side => cards.flatMap(card => (card.guards?.[side] ?? []).map(text => ({text, excluded: side === 'excluded'}))));
}

function conditionValue(text) {
  return normalizedCue(parseCondition(text).value);
}

function semanticAllowed(semantic) {
  return semantic && semantic.status === 'ready' && typeof semantic.rank === 'function';
}

function channelBlock(entry) {
  return {id: entry.family.id, familyId: entry.family.id, cue: entry.family.cue, score: Number(entry.score.toFixed(4))};
}

function uniqueTop(items, {score, margin}) {
  if (!items.length) return null;
  const first = items[0];
  const second = items[1];
  if (!(first.score >= score)) return null;
  if (second && first.score - second.score < margin) return null;
  return first.family;
}

/**
 * Multi-channel candidate recall. Channels nominate and rank families; none of
 * them is an applicability verdict. Reciprocal-rank fusion keeps a family
 * visible when several independent signals agree while preserving exact cues.
 */
export async function recallFamilies({
  query,
  cards,
  semantic = null,
  semanticPolicy = {score: 0.88, margin: 0.008},
  lexicalPolicy = {score: 0.55, margin: 0.12},
  conditionPolicy = {score: 1, margin: 0.5},
  statePolicy = {score: 1, margin: 0.5},
}) {
  const families = groupFamilies(cards);
  if (!families.length) {
    return {families: [], ranked: [], exactFamily: null, exactFamilies: [], lexicalFamily: null, conditionFamily: null, stateFamily: null, semanticFamily: null,
      channels: {exact: [], lexical: [], condition: [], state: [], semantic: []}};
  }
  const q = normalizedCue(query), queryTokens = tokens(query), queryStates = stateSignals(query);
  const exact = [], lexical = [], condition = [], state = [];
  for (const family of families) {
    const cue = normalizedCue(family.cue);
    if (cue.length >= 3 && q.includes(cue)) exact.push({family, score: 1});
    const representation = [family.cue, ...family.cards.flatMap(card => [card.action ?? '', ...guardTerms([card]).map(term => term.text)])].join(' ');
    lexical.push({family, score: overlap(queryTokens, tokens(representation)) + (q.includes(cue) ? 4 : 0)});
    const terms = guardTerms(family.cards);
    const hits = terms.filter(term => {
      const value = conditionValue(term.text);
      return value.length >= 2 && q.includes(value);
    }).length;
    condition.push({family, score: hits});
    const familyStates = stateSignals(representation);
    const stateHits = [...queryStates].filter(signal => familyStates.has(signal)).length;
    state.push({family, score: stateHits});
  }

  const byScore = (left, right) => right.score - left.score || left.family.id.localeCompare(right.family.id);
  lexical.sort(byScore);
  condition.sort(byScore);
  state.sort(byScore);

  let semanticRanked = [];
  if (semanticAllowed(semantic)) {
    try {
      const prepared = families.map(family => ({id: family.id, cue: family.cue, authored: true, evidence: family.cards.flatMap(card => card.evidence ?? []).slice(0, 1)}));
      const ranked = await semantic.rank(query, prepared);
      semanticRanked = (Array.isArray(ranked) ? ranked : [])
        .map(entry => ({family: families.find(family => family.id === (entry?.item?.id ?? entry?.id)), score: Number(entry?.score)}))
        .filter(entry => entry.family && Number.isFinite(entry.score))
        .sort(byScore);
    } catch { semanticRanked = []; }
  }

  const positive = list => list.filter(item => item.score > 0);
  const lexicalPositive = positive(lexical);
  const conditionPositive = positive(condition);
  const statePositive = positive(state);
  const score = new Map(families.map(family => [family.id, 0]));
  for (const list of [exact, lexicalPositive, conditionPositive, statePositive, semanticRanked]) {
    list.slice(0, 12).forEach((entry, index) => {
      if (score.has(entry.family.id)) score.set(entry.family.id, score.get(entry.family.id) + 1 / (60 + index + 1));
    });
  }
  const ranked = families.map((family, familyOrder) => ({family, score: score.get(family.id), familyOrder}))
    .sort((left, right) => right.score - left.score || left.familyOrder - right.familyOrder);
  const exactFamilies = exact.map(entry => entry.family);
  return {
    families,
    ranked,
    exactFamily: exactFamilies.length ? [...exactFamilies].sort((left, right) => right.cue.length - left.cue.length || left.id.localeCompare(right.id))[0] : null,
    exactFamilies,
    lexicalFamily: uniqueTop(lexicalPositive, lexicalPolicy),
    conditionFamily: uniqueTop(conditionPositive, conditionPolicy),
    stateFamily: uniqueTop(statePositive, statePolicy),
    semanticFamily: uniqueTop(semanticRanked, semanticPolicy),
    channels: {
      exact: exact.map(channelBlock),
      lexical: lexicalPositive.slice(0, 12).map(channelBlock),
      condition: conditionPositive.slice(0, 12).map(channelBlock),
      state: statePositive.slice(0, 12).map(channelBlock),
      semantic: semanticRanked.slice(0, 12).map(channelBlock),
    },
  };
}

/**
 * Select only complete task families. A family larger than the request budget
 * is omitted rather than silently truncated: an omitted branch must never
 * disappear from applicability checks.
 */
export function completeFamilies(ranked, {limit = 24, includeFamilies = 4} = {}) {
  const families = [], candidates = [];
  for (const entry of ranked.slice(0, includeFamilies)) {
    const cards = entry.family.cards.filter(card => !card.blocked && !card.paused && !card.legacyPaused);
    if (!cards.length || candidates.length + cards.length > limit) continue;
    if (cards.some(card => candidates.some(item => item.id === card.id))) continue;
    families.push(entry.family);
    candidates.push(...cards);
  }
  return {families, candidates};
}

export function candidateBranches(ranked, options = {}) {
  return completeFamilies(ranked, options).candidates;
}
