import { normalizedCue } from '../teaching.js';
import { missingLabels, questionFor } from './situation.js';

export const BRANCH_STATUSES = Object.freeze(['applicable', 'inapplicable', 'unknown']);

const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const genericSupport = /^(?:请|帮我|麻烦|给我|一下|可以|能否|能不能|当前|本次|现在|这个|那个|是的|对的|好|嗯|我|你|的|了)$/u;
const policy = (reason, extra = {}) => ({
  decision: reason === 'core_applied' || reason === 'model_verified' ? 'apply' : reason === 'needs_facts' ? 'ask' : 'silent',
  reason, match: null, question: null, basis: [], choices: [], labels: [], ...extra,
});

function missingFor(cards, branches) {
  return missingLabels(cards, branches.filter(branch => branch.status === 'unknown'));
}

function cardFamily(card) {
  return card.familyId ?? `cue:${normalizedCue(card.cue)}`;
}

function groundedStrings(values, haystacks, maxItems, maxLength, minLength = 1) {
  if (!Array.isArray(values)) return [];
  return values
    .map(value => typeof value === 'string' ? value.trim().slice(0, maxLength) : '')
    .filter(value => value.length >= minLength)
    .filter(value => haystacks.some(text => text.includes(value)))
    .slice(0, maxItems);
}

function reviewCaution(card) {
  if (!card) return null;
  if (card.provisional) return 'provisional';
  if (card.signal === 'unhelpful') return 'unhelpful';
  return null;
}

function reviewDecision(card, reason, source, extra) {
  const caution = reviewCaution(card);
  if (!caution) return policy(reason, extra);
  return {...policy('unverified_memory', {match: card, source, caution, ...extra}), decision: 'hint'};
}

function branchBasis(branch, card, source) {
  if (branch.checks.length) return branch.checks.map(check => ({
    fact: check.term?.text ?? check.fact ?? '',
    observed: check.state ?? check.observed ?? (source === 'model' ? 'model_checked' : 'matched'),
  }));
  const required = card.guards?.required ?? [];
  const support = branch.support ?? [];
  return required.map((fact, index) => ({
    fact,
    observed: support.length ? support[Math.min(index, support.length - 1)]
      : source === 'model' ? 'model_checked' : 'matched',
  }));
}

/**
 * Final policy is deterministic and host-owned. A model response supplies a
 * structured situation and three-state branch judgements, but it never grants
 * permission by itself: exact branch coverage, active-task state, unique
 * applicability, unresolved competitors, and the unchanged catalog are all
 * checked here.
 */
export function decideFromBranches({cards, familyCards, branches, activity, source = 'local', familyId = null}) {
  if (!activity || activity.status !== 'active') {
    return policy('not_asserted', {source, trace: {activity, branches}});
  }
  if (!familyCards.length || !branches.length) return policy('no_match', {source, trace: {activity, branches}});
  const byId = new Map(familyCards.map(card => [card.id, card]));
  const normalized = familyCards.map(card => {
    const found = branches.find(branch => branch.id === card.id);
    return {
      id: card.id,
      status: found?.status === 'default' || BRANCH_STATUSES.includes(found?.status) ? found.status : 'unknown',
      checks: Array.isArray(found?.checks) ? found.checks : [],
      support: Array.isArray(found?.support) ? found.support.slice(0, 4) : [],
      missing: Array.isArray(found?.missing) ? found.missing.slice(0, 4) : [],
      reason: clean(found?.reason, 160),
    };
  });
  const guarded = normalized.filter(branch => {
    const guards = byId.get(branch.id)?.guards;
    return Boolean((guards?.required?.length ?? 0) + (guards?.excluded?.length ?? 0));
  });
  const guardedIds = new Set(guarded.map(branch => branch.id));
  const defaults = normalized.filter(branch => !guardedIds.has(branch.id));
  const applicable = guarded.filter(branch => branch.status === 'applicable');
  const unknown = guarded.filter(branch => branch.status === 'unknown');
  if (applicable.length > 1) return policy('ambiguous', {source, trace: {activity, branches: normalized}});
  if (applicable.length === 1 && unknown.length === 0) {
    const card = byId.get(applicable[0].id);
    return reviewDecision(card, source === 'model' ? 'model_verified' : 'core_applied', source, {
      match: card, basis: branchBasis(applicable[0], card, source), source, trace: {activity, branches: normalized},
    });
  }
  if (applicable.length === 0 && unknown.length === 0 && defaults.length) {
    if (defaults.length > 1) return policy('ambiguous', {source, trace: {activity, branches: normalized}});
    const branch = defaults[0];
    if (!['default', 'applicable'].includes(branch.status)) {
      return policy(branch.status === 'unknown' ? 'not_asserted' : 'excluded', {source, trace: {activity, branches: normalized}});
    }
    const card = byId.get(branch.id);
    return reviewDecision(card, source === 'model' ? 'model_verified' : 'core_applied', source, {
      match: card, basis: branchBasis(branch, card, source), source, trace: {activity, branches: normalized},
    });
  }
  if (unknown.length) {
    const labels = missingFor(familyCards, normalized);
    const question = questionFor(labels.labels);
    if (question) {
      return policy('needs_facts', {
        question, labels: labels.labels, choices: labels.choices.length ? labels.choices : unknown.map(branch => branch.id),
        familyId, source, trace: {activity, branches: normalized},
      });
    }
  }
  return policy('excluded', {source, trace: {activity, branches: normalized}});
}

/**
 * Validate and bound a structured situation result. Evidence must be a
 * substring of the current turn or host-observed facts; invented facts,
 * missing branches for the chosen family, or out-of-catalog IDs invalidate the
 * whole result. An unsupported `applicable` verdict is downgraded to unknown.
 */
export function normalizeModelResult(raw, {families, candidates, query, facts = []}) {
  if (!raw || typeof raw !== 'object') return null;
  const activityStatus = raw.activity?.status;
  if (!['active', 'inactive', 'uncertain'].includes(activityStatus)) return null;
  const haystacks = [query, ...facts.map(value => String(value ?? ''))].filter(Boolean);
  const evidence = groundedStrings(raw.activity?.evidence, [query], 3, 120, 2);
  if (activityStatus === 'active' && !evidence.some(value => !genericSupport.test(value))) return null;

  const familyIds = new Set(families.map(family => family.id));
  const familyId = typeof raw.taskFamilyId === 'string' && familyIds.has(raw.taskFamilyId) ? raw.taskFamilyId : null;
  if (activityStatus === 'active' && !familyId) return null;

  const rawBranches = raw.branches;
  if (activityStatus === 'active' && !Array.isArray(rawBranches)) return null;
  if (rawBranches !== undefined && !Array.isArray(rawBranches)) return null;
  const candidateById = new Map(candidates.map(card => [card.id, card]));
  const seen = new Set();
  const branches = [];
  for (const item of rawBranches ?? []) {
    if (!item || typeof item !== 'object' || !candidateById.has(item.id) || seen.has(item.id) || !BRANCH_STATUSES.includes(item.status)) return null;
    seen.add(item.id);
    const support = groundedStrings(item.support, haystacks, 4, 120, 2);
    const missing = Array.isArray(item.missing)
      ? item.missing.map(value => clean(value, 100)).filter(Boolean).slice(0, 4) : [];
    const meaningful = support.some(value => !genericSupport.test(value));
    const status = activityStatus !== 'active' ? 'unknown'
      : item.status === 'applicable' && !meaningful ? 'unknown' : item.status;
    branches.push({
      id: item.id, status, support, missing, reason: clean(item.reason, 160),
    });
  }
  if (activityStatus === 'active') {
    const selected = candidates.filter(card => cardFamily(card) === familyId);
    if (!selected.length || selected.some(card => !seen.has(card.id))) return null;
  }

  const slots = [];
  for (const item of Array.isArray(raw.slots) ? raw.slots.slice(0, 24) : []) {
    if (!item || typeof item !== 'object') continue;
    const key = clean(item.key, 48), value = clean(item.value, 80);
    const slotEvidence = groundedStrings(item.evidence, haystacks, 2, 120, 2);
    if (!key || !value) continue;
    if (!slotEvidence.length && !haystacks.some(text => text.includes(value))) continue;
    slots.push({key, value, evidence: slotEvidence});
  }

  const selectedFamily = families.find(family => family.id === familyId) ?? null;
  return {
    frame: {
      version: 1,
      query,
      facts: [...facts],
      activity: {status: activityStatus, evidence},
      taskFamily: {id: activityStatus === 'active' ? familyId : null, cue: selectedFamily?.cue ?? null},
      slots,
      source: 'model',
    },
    branches,
  };
}
