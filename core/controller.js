import {createHash} from 'node:crypto';
import {answerFor} from './situation.js';

export function catalogStamp(cards, muted = new Set()) {
  const rows = cards.filter(card => card?.authored).map(card => [
    card.id, card.familyId ?? null, card.cue ?? '', card.action ?? '', card.guards ?? null,
    card.evidence ?? [], Boolean(card.blocked), Boolean(card.paused), Boolean(card.legacyPaused),
    Boolean(card.provisional), card.signal ?? null, card.version ?? card.revisionId ?? null,
  ]).sort((left, right) => String(left[0]).localeCompare(String(right[0])));
  return createHash('sha256').update(JSON.stringify([rows, [...muted].map(String).sort()])).digest('hex');
}

/**
 * Holds one pending clarification per session. Binding includes project,
 * session, catalog content (including cue/action/guards), muted set, and expiry;
 * a changed catalog or a new topic drops the old clarification instead of
 * replaying it.
 */
export class SituationController {
  constructor(runtime, {ttlMs = 300000, maxPending = 256} = {}) {
    this.runtime = runtime;
    this.ttlMs = ttlMs;
    this.maxPending = maxPending;
    this.pending = new Map();
  }

  prepare({scope, user, cards, muted = new Set()}) {
    const previous = this.pending.get(scope.session);
    this.pending.delete(scope.session);
    if (!previous || previous.project !== scope.project || previous.expires < Date.now()) {
      return {query: user, facts: [], familyId: null, resumed: false};
    }
    if (previous.stamp !== catalogStamp(cards, muted)) {
      return {query: user, facts: [], familyId: null, resumed: false};
    }
    const answer = answerFor(user, previous.labels);
    if (!answer) return {query: user, facts: [], familyId: null, resumed: false};
    return {
      query: previous.query,
      facts: [...previous.facts, ...answer],
      familyId: previous.familyId,
      resumed: true,
    };
  }

  remember({scope, decision, request, cards, muted = new Set(), observationFacts = []}) {
    if (decision?.decision !== 'ask' || !decision.question || !Array.isArray(decision.labels) || !decision.labels.length) {
      this.pending.delete(scope.session);
      return false;
    }
    this.pending.set(scope.session, {
      project: scope.project,
      query: request.query,
      facts: [...(request.facts ?? []), ...observationFacts],
      familyId: decision.familyId ?? request.familyId ?? null,
      labels: [...decision.labels],
      stamp: catalogStamp(cards, muted),
      expires: Date.now() + this.ttlMs,
    });
    if (this.pending.size > this.maxPending) this.pending.delete(this.pending.keys().next().value);
    return true;
  }

  forget(session) {
    this.pending.delete(session);
  }

  clear() {
    this.pending.clear();
  }
}