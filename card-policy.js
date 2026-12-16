import { sensitive } from './memory.js';

const labels = new Set(['applies', 'does_not_apply', 'unknown']);
const fields = Object.freeze(['trigger', 'action', 'check', 'exception']);
const requiredFields = new Set(['trigger', 'action']);
const validText = (value, max) => typeof value === 'string' && value.trim().length > 0
  && value.length <= max && !sensitive(value) && !value.includes('\0');

const narrowScope = /(?:本项目|当前项目|仅本次|只(?:修复|适用于)|不要推广|登录页|新版页面|这个页面)/u;
const broadScope = /(?:所有项目|任何项目|所有页面|任何页面|以后都|一律|全局|必须都|永远)/u;

function precheck(input) {
  if (!input || !validText(input.sourceText, 1200) || !validText(input.quote, 600)
      || !input.sourceText.includes(input.quote)) return 'unverifiable_source';
  if (input.doNotRemember === true) return 'do_not_remember';
  if (input.sameProject !== true) return 'outside_project';
  if (input.conflict === true) return 'existing_conflict';
  const draft = input.draft;
  if (!draft || !validText(draft.trigger, 600) || !validText(draft.action, 1200)) return 'missing_required_field';
  if (draft.check != null && !validText(draft.check, 600)) return 'invalid_check';
  if (draft.exception != null && !validText(draft.exception, 600)) return 'invalid_exception';
  if (input.requiredEvidenceFields != null && (!Array.isArray(input.requiredEvidenceFields)
      || !input.requiredEvidenceFields.every(field => fields.includes(field)))) return 'invalid_coverage_contract';
  return null;
}

function scopeWarnings(sourceText, claim) {
  return narrowScope.test(sourceText) && broadScope.test(claim) ? ['scope_expansion'] : [];
}

export async function evaluateCard(input, {judge, timeoutMs = 6000} = {}) {
  const blocked = precheck(input);
  if (blocked) return {decision: 'blocked', reason: blocked, fields: [], warnings: [], calls: 0};
  if (typeof judge !== 'function') return {decision: 'candidate', reason: 'model_unavailable', fields: [], warnings: [], calls: 0};

  const fieldResults = [];
  // Source-side coverage contract: only the host can provide this list. The
  // generator cannot validate its own coverage by omitting an optional field.
  const warnings = [...new Set(input.requiredEvidenceFields ?? [])]
    .filter(field => input.draft[field] == null).map(field => ({field, reason: 'required_field_omitted'}));
  let calls = 0;
  for (const field of fields) {
    const claim = input.draft[field];
    if (claim == null) continue;
    warnings.push(...scopeWarnings(input.sourceText, claim).map(reason => ({field, reason})));
    calls++;
    let timer;
    let value = null;
    try {
      const abort = new AbortController();
      value = await Promise.race([
        Promise.resolve().then(() => judge({quote: input.sourceText, claim, field, signal: abort.signal})),
        new Promise(resolve => { timer = setTimeout(() => { resolve(null); abort.abort(); }, timeoutMs); }),
      ]);
    } catch {
      value = null;
    } finally {
      clearTimeout(timer);
    }
    const available = labels.has(value);
    fieldResults.push({field, verdict: available ? value : 'unknown', available});
  }

  if (fieldResults.some(result => result.verdict === 'does_not_apply')) {
    return {decision: 'rejected', reason: 'field_contradiction', fields: fieldResults, warnings, calls};
  }
  if (warnings.length || fieldResults.some(result => result.verdict === 'unknown')
      || fields.some(field => requiredFields.has(field) && !fieldResults.some(result => result.field === field))) {
    return {decision: 'candidate', reason: warnings[0]?.reason ?? (fieldResults.some(result => !result.available)
      ? 'model_unavailable' : 'field_evidence_incomplete'),
      fields: fieldResults, warnings, calls};
  }
  return {decision: 'eligible', reason: 'present_fields_supported', fields: fieldResults, warnings, calls};
}
