import { normalizedCue } from '../teaching.js';
import { completeFamilies, familyKey, recallFamilies } from './retrieval.js';
import { extractSituationFrame } from './situation.js';
import { decideFromBranches, normalizeModelResult } from './applicability.js';

const silent = (reason, extra = {}) => ({
  decision: 'silent', reason, match: null, question: null, basis: [], choices: [], labels: [], ...extra,
});

function localContradiction(modelBranches, localBranches) {
  const local = new Map(localBranches.map(branch => [branch.id, branch.status]));
  return modelBranches.map(branch => {
    const localStatus = local.get(branch.id);
    if (branch.status === 'applicable' && localStatus === 'inapplicable') return {...branch, status: 'unknown', reason: 'local_contradiction'};
    if (branch.status === 'inapplicable' && !branch.support?.length && localStatus !== 'inapplicable') return {...branch, status: 'unknown', reason: 'unsupported_inapplicable'};
    return branch;
  });
}

function blockedConflict(query, cards, exactFamilies) {
  const q = normalizedCue(query);
  const blocked = cards.filter(card => card.authored && card.blocked && card.cue && q.includes(normalizedCue(card.cue)));
  if (!blocked.length) return false;
  const exactCues = new Set(exactFamilies.map(family => normalizedCue(family.cue)));
  return blocked.some(card => !exactCues.size || exactCues.has(normalizedCue(card.cue)));
}

function mutedMatch(query, cards, muted) {
  const q = normalizedCue(query);
  return cards.some(card => card.authored && card.cue &&
    (muted.has(card.id) || card.paused || card.legacyPaused) && q.includes(normalizedCue(card.cue)));
}

function orderedForModel(recall, familyHint) {
  const entries = [...recall.ranked];
  const priority = [...recall.exactFamilies, ...(familyHint ? recall.families.filter(family => family.id === familyHint) : [])];
  const allowed = new Set(entries.filter(entry => entry.score > 0).map(entry => entry.family.id));
  for (const family of priority) if (family?.id) allowed.add(family.id);
  const ordered = [];
  const used = new Set();
  for (const family of priority) {
    if (used.has(family.id)) continue;
    const entry = entries.find(item => item.family.id === family.id);
    if (entry) { ordered.push(entry); used.add(family.id); }
  }
  for (const entry of entries) {
    if (!used.has(entry.family.id) && allowed.has(entry.family.id)) ordered.push(entry);
  }
  return ordered;
}

/**
 * Situation -> multi-channel recall -> independent applicability -> deterministic policy.
 *
 * `normal` uses local structured condition checks. `smart` may use a configured
 * structured decision model from the start; without one it can nominate a
 * semantically similar family as an unverified hint. Retrieval never grants an
 * action, and a model response is validated and then filtered by the host.
 */
export class CognitiveMemoryRuntime {
  constructor({model = null, semantic = null} = {}) {
    this.model = model;
    this.semantic = semantic;
  }

  async evaluate({query, facts = [], cards, muted = new Set(), mode = 'normal', signal = null, familyHint = null}) {
    const usable = cards.filter(card => card.authored && Array.isArray(card.evidence) && card.evidence.length > 0 &&
      !card.blocked && !card.paused && !card.legacyPaused && !muted.has(card.id));
    if (!usable.length) {
      return silent(cards.some(card => card.authored && card.blocked) ? 'conflict'
        : mutedMatch(query, cards, muted) ? 'muted' : 'no_match');
    }
    const recall = await recallFamilies({query, cards: usable, semantic: mode === 'smart' ? this.semantic : null});
    if (!recall.families.length) return silent('no_match');
    if (blockedConflict(query, cards, recall.exactFamilies)) return silent('conflict', {retrievalChannels: recall.channels});
    const recalledExact = recall.exactFamilies.length === 1 ? recall.exactFamilies[0] : null;
    const hintFamily = familyHint ? recall.families.find(family => family.id === familyHint) ?? null : null;
    const exactFamily = recalledExact ?? hintFamily;
    const trace = {
      mode,
      source: 'local',
      channels: recall.channels,
      retrieval: recall.ranked.slice(0, 8).map(item => ({id: item.family.id, cue: item.family.cue, score: Number(item.score.toFixed(4))})),
    };
    if (!recall.exactFamilies.length && mutedMatch(query, cards, muted)) return silent('muted', {trace, retrievalChannels: recall.channels});
    if (mode === 'smart' && this.model && typeof this.model.analyze === 'function') {
      const selection = completeFamilies(orderedForModel(recall, familyHint), {limit: 24, includeFamilies: 4});
      const exactCovered = recall.exactFamilies.every(family => selection.families.some(item => item.id === family.id));
      if (selection.candidates.length && exactCovered) {
        let raw = null;
        try {
          raw = await this.model.analyze({
            query,
            facts,
            families: selection.families.map(family => ({id: family.id, cue: family.cue})),
            candidates: selection.candidates,
            signal,
          });
        } catch { raw = null; }
        const payload = raw?.result ?? raw;
        // Re-normalise the raw model result on the host. A provider-supplied
        // `normalized` object is never trusted as evidence or as an action.
        const normalized = payload
          ? normalizeModelResult(payload, {families: selection.families, candidates: selection.candidates, query, facts})
          : null;
        if (normalized) {
          if (normalized.frame.activity.status !== 'active') {
            const decision = decideFromBranches({
              cards: selection.candidates, familyCards: [], branches: [], activity: normalized.frame.activity,
              source: 'model', familyId: null,
            });
            return {
              ...decision, frame: normalized.frame,
              trace: {...trace, source: 'model', model: raw?.model ?? this.model.options?.model ?? null, modelLatencyMs: raw?.latencyMs ?? null},
              retrievalChannels: recall.channels,
            };
          }
          const selected = selection.families.find(family => family.id === normalized.frame.taskFamily.id);
          if (!selected) return silent('not_asserted', {trace, retrievalChannels: recall.channels});
          const familyCards = selection.candidates.filter(card => familyKey(card) === selected.id);
          const modelBranches = normalized.branches.filter(branch => familyCards.some(card => card.id === branch.id));
          const local = extractSituationFrame({query, facts, cards: familyCards, allowSemanticFamily: true, familyHint: selected});
          if (local.activity.status === 'inactive') {
            return silent('not_asserted', {
              frame: {...normalized.frame, activity: local.activity},
              trace: {...trace, source: 'model', localChecks: local.branches, localActivity: local.activity},
              retrievalChannels: recall.channels,
            });
          }
          const checkedBranches = local.activity.status === 'active'
            ? localContradiction(modelBranches, local.branches) : modelBranches;
          const decision = decideFromBranches({
            cards: selection.candidates, familyCards, branches: checkedBranches, activity: normalized.frame.activity,
            source: 'model', familyId: selected.id,
          });
          return {
            ...decision, frame: normalized.frame,
            trace: {
              ...trace, source: 'model', model: raw?.model ?? this.model.options?.model ?? null,
              modelLatencyMs: raw?.latencyMs ?? null, localChecks: local.branches,
            },
            retrievalChannels: recall.channels,
          };
        }
      }
      trace.modelAttempt = {result: selection.candidates.length && exactCovered ? 'rejected_or_unavailable' : 'family_incomplete'};
    }

    if (mode === 'smart' && this.model) {
      // A configured decision model failed or could not see a complete family.
      // Keep a local exact candidate as an unverified hint, never as an action.
      if (!exactFamily) return silent('no_match', {trace, retrievalChannels: recall.channels});
      const familyCards = usable.filter(card => familyKey(card) === exactFamily.id);
      const extraction = extractSituationFrame({query, facts, cards: familyCards, allowSemanticFamily: false, familyHint: exactFamily});
      if (extraction.activity.status !== 'active') return silent('not_asserted', {frame: extraction.frame, trace, retrievalChannels: recall.channels});
      const local = decideFromBranches({cards: familyCards, familyCards, branches: extraction.branches, activity: extraction.activity, source: 'local', familyId: exactFamily.id});
      if (local.decision === 'apply') {
        return {
          ...local, decision: 'hint', reason: 'model_failed', basis: [], frame: extraction.frame,
          trace: {...trace, extraction: extraction.branches}, retrievalChannels: recall.channels,
        };
      }
      return {...local, frame: extraction.frame, trace: {...trace, extraction: extraction.branches}, retrievalChannels: recall.channels};
    }

    if (recall.exactFamilies.length > 1) return silent('ambiguous', {trace, retrievalChannels: recall.channels});
    let semanticFamily = null;
    if (mode === 'smart' && !this.model && !recall.exactFamilies.length) {
      const top = recall.channels.semantic[0], second = recall.channels.semantic[1];
      if (top && top.score >= 0.89 && (!second || top.score - second.score >= 0.02)) {
        semanticFamily = recall.families.find(family => family.id === top.id) ?? null;
      }
    }
    if (semanticFamily) {
      const familyCards = usable.filter(card => familyKey(card) === semanticFamily.id);
      const extraction = extractSituationFrame({query, facts, cards: familyCards, allowSemanticFamily: true, familyHint: semanticFamily});
      if (extraction.activity.status !== 'active') return silent('not_asserted', {frame: extraction.frame, trace: {...trace, source: 'semantic'}});
      return {
        decision: 'hint', reason: 'local_model', match: null, family: {id: semanticFamily.id, cue: semanticFamily.cue},
        candidates: familyCards, question: null, basis: [], choices: [], labels: [],
        frame: extraction.frame, familyId: semanticFamily.id,
        trace: {...trace, source: 'semantic', extraction: extraction.branches}, retrievalChannels: recall.channels,
      };
    }

    if (!exactFamily) return silent('no_match', {trace, retrievalChannels: recall.channels});
    const familyCards = usable.filter(card => familyKey(card) === exactFamily.id);
    const extraction = extractSituationFrame({query, facts, cards: familyCards, allowSemanticFamily: false, familyHint: exactFamily});
    if (extraction.activity.status !== 'active') {
      return silent('not_asserted', {frame: extraction.frame, trace: {...trace, extraction: extraction.branches}, retrievalChannels: recall.channels});
    }
    const decision = decideFromBranches({
      cards: familyCards, familyCards, branches: extraction.branches, activity: extraction.activity,
      source: 'local', familyId: exactFamily.id,
    });
    return {
      ...decision, frame: extraction.frame,
      trace: {...trace, extraction: extraction.branches}, retrievalChannels: recall.channels,
    };
  }
}
