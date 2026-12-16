import { evaluateCardDraft, evaluateDraft } from './maintenance-policy.js';

// Host-only entry point. Evidence and scope come from the caller, not the draft generator.
export async function reviewAndStage(maintenance, project, {draft, source, evidence}, options = {}) {
  if (options.policy === 'card') {
    const assessment = await evaluateCardDraft({...evidence, draft}, options);
    if (assessment.decision === 'blocked' || assessment.decision === 'rejected') {
      return {assessment, event: null};
    }
    const payload = {...draft, source, assessment: {policy: 'card', ...assessment, evaluatedModel: options.model !== false && assessment.calls > 0}};
    const event = options.stage ? options.stage(payload) : maintenance.proposeDraft(project, payload);
    return {assessment, event};
  }
  const policy = options.policy ?? 'facts';
  const { judge, timeoutMs } = options;
  const assessment = await evaluateDraft({...evidence, claim: draft?.action}, {policy, judge, timeoutMs});
  if (assessment.decision === 'blocked' || assessment.decision === 'does_not_apply') {
    return {assessment, event: null};
  }
  // Even a positive verdict may be wrong. Neither it nor an unknown publishes a live card.
  const event = maintenance.proposeDraft(project, {...draft, source, assessment: {policy, ...assessment}});
  return {assessment, event};
}
