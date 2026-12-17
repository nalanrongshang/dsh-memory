/**
 * Host-side adapter for the DSH Memory composer UI.
 *
 * Project resolution, persistence and decision logic remain owned by the
 * plugin. This module only validates the browser request envelope, invokes the
 * injected host callbacks and returns plain JSON Fetch Responses.
 */

export const MEMORY_UI_PATH = '/api/dsh-memory';

export const MEMORY_UI_ENDPOINTS = Object.freeze([
  'get-state',
  'set-mode',
  'read-reference',
  'feedback',
  'resolve-candidate',
]);

const MODES = new Set(['normal', 'smart']);
const FEEDBACK_LABELS = new Set(['useful', 'irrelevant', 'unhelpful', 'deprecated']);
const REFERENCE_KINDS = new Set(['experience', 'memory', 'knowledge', 'rule', 'template']);
const PARTS = new Set(['original', 'source', 'all']);
const MAX_ERROR_MESSAGE = 500;
const MAX_NOTICE = 300;
const MAX_REFERENCE_TITLE = 240;
const MAX_REASON = 500;
const MAX_SOURCE_TITLE = 240;
const MAX_EXCERPT = 8_000;
const MAX_ORIGINAL = 200_000;
const MAX_CANDIDATES = 32;

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const cleanString = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '').trim().slice(0, max)
  : '';
const cleanNullableString = (value, max) => {
  const text = cleanString(value, max);
  return text || null;
};
const cleanBoolean = (value, fallback = false) => typeof value === 'boolean' ? value : fallback;

function normalizeFeedback(value) {
  return FEEDBACK_LABELS.has(value) ? value : null;
}

function normalizeKind(value) {
  return REFERENCE_KINDS.has(value) ? value : 'memory';
}

function normalizeReference(raw, index) {
  if (!isObject(raw)) return null;
  const id = cleanString(raw.id, 200);
  if (!id) return null;
  const title = cleanString(raw.title, MAX_REFERENCE_TITLE) || `参考条目 ${index + 1}`;
  const kind = normalizeKind(raw.kind);
  const feedback = normalizeFeedback(raw.feedback);
  return {
    id,
    kind,
    title,
    preview: cleanString(raw.preview, 1_000),
    reason: cleanString(raw.reasonLabel ?? raw.reason, MAX_REASON),
    sourceSessionTitle: cleanNullableString(raw.sourceSessionTitle ?? raw.sourceTitle, MAX_SOURCE_TITLE),
    status: raw.status === 'question' ? 'question' : 'surfaced',
    feedback,
    canFeedback: cleanBoolean(raw.canFeedback, true),
    canOpenOriginal: cleanBoolean(raw.canOpenOriginal, true),
    canOpenSource: cleanBoolean(raw.canOpenSource, true),
  };
}

function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
}

function normalizeLearning(raw) {
  const status = raw.status === 'ready' && Number.isSafeInteger(raw.formed) && raw.formed >= 0
    ? 'ready' : ['pending', 'error'].includes(raw.status) ? raw.status : 'unknown';
  const candidates = [];
  const seen = new Set();
  if (Array.isArray(raw.candidates)) {
    for (const item of raw.candidates.slice(0, MAX_CANDIDATES)) {
      if (!isObject(item) || !validId(item.id) || seen.has(item.id)) continue;
      if (item.stage !== 'pending' && item.stage !== 'accepted') continue;
      const cue = cleanString(item.cue, MAX_REFERENCE_TITLE);
      const action = cleanString(item.action, 1_000);
      if (!cue || !action) continue;
      seen.add(item.id);
      candidates.push({ id: item.id, cue, condition: cleanString(item.condition, MAX_REASON), action, stage: item.stage });
    }
  }
  return {
    turn: cleanNullableString(raw.turn, 200),
    status,
    reason: cleanString(raw.reason, MAX_REASON),
    formed: status === 'ready' ? raw.formed : null,
    notice: cleanString(raw.notice, 1_000),
    candidates,
  };
}

function normalizeState(raw) {
  if (!isObject(raw)) throw toolError('invalid_state', '记忆状态格式无效。', 503);
  const projectRaw = isObject(raw.project) ? raw.project : {};
  const projectId = cleanString(projectRaw.id ?? raw.projectId, 200);
  if (!projectId) throw toolError('invalid_state', '当前会话没有可用的项目归属。', 503);
  const projectName = cleanString(projectRaw.name ?? projectRaw.label ?? raw.projectName, 200) || '当前项目';
  if (!MODES.has(raw.mode)) throw toolError('invalid_state', '记忆模式状态无效。', 503);
  const smartRaw = isObject(raw.smart) ? raw.smart : {};
  const references = [];
  if (Array.isArray(raw.references)) {
    for (let index = 0; index < raw.references.length && references.length < 64; index += 1) {
      const normalized = normalizeReference(raw.references[index], index);
      if (normalized) references.push(normalized);
    }
  }
  return {
    project: { id: projectId, name: projectName },
    mode: raw.mode,
    smart: {
      available: cleanBoolean(smartRaw.available, false),
      status: cleanString(smartRaw.status, 64) || (smartRaw.available === true ? 'ready' : 'unavailable'),
      reason: cleanString(smartRaw.reason, MAX_ERROR_MESSAGE) || null,
    },
    references,
    ...(isObject(raw.learning) ? { learning: normalizeLearning(raw.learning) } : {}),
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : null,
    truncated: cleanBoolean(raw.truncated, false),
    ...(cleanString(raw.notice, MAX_NOTICE) ? { notice: cleanString(raw.notice, MAX_NOTICE) } : {}),
  };
}

function toolError(code, message, status = 400, details = undefined) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  if (details !== undefined) error.details = details;
  return error;
}

function statusForCode(code, fallback = 500) {
  switch (code) {
    case 'bad_request':
    case 'invalid_request':
    case 'invalid_mode':
    case 'invalid_feedback':
    case 'invalid_reference_id':
      return 400;
    case 'not_found':
    case 'reference_not_found':
      return 404;
    case 'method_not_allowed':
      return 405;
    case 'mode_not_applied':
    case 'mode_change_refused':
    case 'smart_unavailable':
    case 'feedback_unavailable':
    case 'feedback_not_recorded':
    case 'feedback_not_applied':
      return 409;
    case 'unavailable':
      return 503;
    default:
      return fallback;
  }
}

function safeUrl(value) {
  const text = cleanString(value, 2_000);
  if (!text) return null;
  if (/^(?:https?:\/\/|\/(?!\/))/iu.test(text)) return text;
  return null;
}

function normalizeDetails(raw) {
  if (!isObject(raw)) return null;
  const sourceRaw = isObject(raw.source) ? raw.source : null;
  const originalSource = typeof raw.originalText === 'string' ? raw.originalText : '';
  return {
    id: cleanString(raw.id, 200),
    title: cleanString(raw.title, MAX_REFERENCE_TITLE),
    originalText: cleanString(originalSource, MAX_ORIGINAL),
    originalFormat: raw.originalFormat === 'markdown' ? 'markdown' : 'text',
    originalTruncated: cleanBoolean(raw.originalTruncated, false) || originalSource.length > MAX_ORIGINAL,
    source: sourceRaw ? {
      sessionTitle: cleanNullableString(sourceRaw.sessionTitle ?? sourceRaw.session_title, MAX_SOURCE_TITLE),
      title: cleanNullableString(sourceRaw.title, MAX_SOURCE_TITLE),
      label: cleanNullableString(sourceRaw.label, MAX_SOURCE_TITLE),
      excerpt: cleanString(sourceRaw.excerpt ?? sourceRaw.text, MAX_EXCERPT),
      url: safeUrl(sourceRaw.url),
    } : null,
  };
}

function errorDetails(error) {
  if (!isObject(error?.details)) return undefined;
  try {
    const serialized = JSON.stringify(error.details);
    if (serialized.length > 16_000) return undefined;
    return JSON.parse(serialized);
  } catch {
    return undefined;
  }
}

function mapHostError(error, fallbackCode, fallbackMessage, fallbackStatus = 500) {
  if (error?.name === 'AbortError') {
    return { code: 'aborted', message: '请求已取消。', status: 499 };
  }
  if (error && typeof error === 'object') {
    const explicitCode = typeof error.code === 'string' && error.code.trim() ? cleanString(error.code, 80) : null;
    const explicitStatus = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
      ? error.status
      : Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599
        ? error.statusCode
        : null;
    const exposed = explicitStatus !== null || error.expose === true;
    if (exposed) {
      const code = explicitCode || fallbackCode;
      const status = explicitStatus ?? statusForCode(code, fallbackStatus);
      const message = cleanString(error.message, MAX_ERROR_MESSAGE)
        || cleanString(error.notice, MAX_ERROR_MESSAGE)
        || fallbackMessage;
      return { code, message, status, details: errorDetails(error) };
    }
  }
  return { code: fallbackCode, message: fallbackMessage, status: fallbackStatus };
}

function callbackFailure(result, fallbackCode, fallbackMessage) {
  if (!isObject(result) || result.ok !== false) return null;
  const code = cleanString(result.code, 80) || fallbackCode;
  const message = cleanString(result.message ?? result.notice, MAX_ERROR_MESSAGE) || fallbackMessage;
  return toolError(code, message, statusForCode(code, 409), isObject(result.details) ? result.details : undefined);
}

function responseJson(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function createMemoryUiService({ getState, callbacks = {}, resolveCandidate = callbacks?.resolveCandidate } = {}) {
  if (typeof getState !== 'function') throw new TypeError('createMemoryUiService requires getState');
  if (!isObject(callbacks)) throw new TypeError('callbacks must be an object');

  const sessionLocks = new Map();

  async function stateFor(sessionId, signal) {
    let raw;
    try {
      raw = await getState({ sessionId, signal });
    } catch (error) {
      const mapped = mapHostError(error, 'state_unavailable', '无法读取当前项目的记忆状态。', 503);
      throw toolError(mapped.code, mapped.message, mapped.status, mapped.details);
    }
    return normalizeState(raw);
  }

  async function withSessionLock(sessionId, fn) {
    const previous = sessionLocks.get(sessionId) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const chain = previous.catch(() => {}).then(() => gate);
    sessionLocks.set(sessionId, chain);
    try {
      await previous.catch(() => {});
      return await fn();
    } finally {
      release();
      if (sessionLocks.get(sessionId) === chain) sessionLocks.delete(sessionId);
    }
  }

  async function dispatchGetState(payload, signal) {
    return stateFor(payload.sessionId, signal);
  }

  async function dispatchSetMode(payload, signal) {
    if (!MODES.has(payload.mode)) throw toolError('invalid_mode', '记忆模式只能是普通模式或智能模式。', 400);
    if (typeof callbacks.setMode !== 'function') {
      throw toolError('unavailable', '当前宿主未接入记忆模式切换。', 503);
    }
    return withSessionLock(payload.sessionId, async () => {
      const before = await stateFor(payload.sessionId, signal);
      let callbackResult;
      try {
        callbackResult = await callbacks.setMode({
          sessionId: payload.sessionId,
          projectId: before.project.id,
          mode: payload.mode,
          enabled: payload.mode === 'smart',
          snapshot: before,
          signal,
        });
      } catch (error) {
        const mapped = mapHostError(error, 'mode_change_refused', '无法切换当前项目的记忆模式。', 409);
        throw toolError(mapped.code, mapped.message, mapped.status, mapped.details);
      }
      const refused = callbackFailure(callbackResult, 'mode_change_refused', '无法切换当前项目的记忆模式。');
      if (refused) throw refused;
      const after = await stateFor(payload.sessionId, signal);
      if (after.mode !== payload.mode) {
        throw toolError(
          'mode_not_applied',
          after.mode === 'smart' ? '模式切换未生效，当前仍为智能模式。' : '模式切换未生效，当前仍为普通模式。',
          409,
          { currentMode: after.mode },
        );
      }
      const notice = cleanString(callbackResult?.notice, MAX_NOTICE);
      return notice ? { ...after, notice } : after;
    });
  }

  async function dispatchReadReference(payload, signal) {
    if (typeof callbacks.readReference !== 'function') {
      throw toolError('unavailable', '当前宿主未接入原文与来源读取。', 503);
    }
    const part = payload.part === undefined ? 'all' : payload.part;
    if (!PARTS.has(part)) throw toolError('invalid_request', '原文/来源读取范围无效。', 400);
    const snapshot = await stateFor(payload.sessionId, signal);
    const reference = snapshot.references.find(item => item.id === payload.referenceId);
    if (!reference) throw toolError('reference_not_found', '本次参考中没有这条记忆或经验。', 404);
    let raw;
    try {
      raw = await callbacks.readReference({
        sessionId: payload.sessionId,
        projectId: snapshot.project.id,
        referenceId: payload.referenceId,
        part,
        reference,
        snapshot,
        signal,
      });
    } catch (error) {
      const mapped = mapHostError(error, 'reference_read_failed', '暂时无法读取这条参考的原文或来源。', 500);
      throw toolError(mapped.code, mapped.message, mapped.status, mapped.details);
    }
    const refused = callbackFailure(raw, 'reference_read_failed', '暂时无法读取这条参考的原文或来源。');
    if (refused) throw refused;
    if (!isObject(raw)) {
      throw toolError('invalid_reference_detail', '宿主返回的原文详情格式无效。', 500);
    }
    const normalized = normalizeDetails(raw);
    return {
      ...normalized,
      id: normalized.id || reference.id,
      title: normalized.title || reference.title,
    };
  }

  async function dispatchFeedback(payload, signal) {
    if (!FEEDBACK_LABELS.has(payload.feedback)) {
      throw toolError('invalid_feedback', '反馈只能是：有用、不相关、无用或已弃用。', 400);
    }
    if (typeof callbacks.feedback !== 'function') {
      throw toolError('unavailable', '当前宿主未接入记忆反馈。', 503);
    }
    return withSessionLock(payload.sessionId, async () => {
      const before = await stateFor(payload.sessionId, signal);
      const reference = before.references.find(item => item.id === payload.referenceId);
      if (!reference) throw toolError('reference_not_found', '本次参考中没有这条记忆或经验。', 404);
      if (reference.canFeedback === false) {
        throw toolError('feedback_unavailable', '这条参考目前不支持反馈。', 409);
      }
      let callbackResult;
      try {
        callbackResult = await callbacks.feedback({
          sessionId: payload.sessionId,
          projectId: before.project.id,
          referenceId: payload.referenceId,
          feedback: payload.feedback,
          reference,
          snapshot: before,
          signal,
        });
      } catch (error) {
        const mapped = mapHostError(error, 'feedback_not_recorded', '反馈未保存，请稍后重试。', 409);
        throw toolError(mapped.code, mapped.message, mapped.status, mapped.details);
      }
      const refused = callbackFailure(callbackResult, 'feedback_not_recorded', '反馈未保存，请稍后重试。');
      if (refused) throw refused;
      if (callbackResult?.recorded === false) {
        throw toolError('feedback_not_recorded', cleanString(callbackResult.message, MAX_ERROR_MESSAGE) || '反馈未保存，请稍后重试。', 409);
      }
      if (callbackResult?.feedback && callbackResult.feedback !== payload.feedback) {
        throw toolError('feedback_not_recorded', '反馈结果与请求不一致，未确认保存。', 409);
      }
      const after = await stateFor(payload.sessionId, signal);
      const afterReference = after.references.find(item => item.id === payload.referenceId);
      if (!afterReference || afterReference.feedback !== payload.feedback) {
        throw toolError('feedback_not_applied', '反馈请求已提交，但条目状态尚未确认保存。', 409);
      }
      const notice = cleanString(callbackResult?.notice, MAX_NOTICE);
      return {
        state: after,
        referenceId: payload.referenceId,
        feedback: payload.feedback,
        ...(notice ? { notice } : {}),
      };
    });
  }

  async function dispatchResolveCandidate({ sessionId, candidateId, operation }, signal) {
    if (!validId(sessionId) || !validId(candidateId) || !['confirm', 'dismiss'].includes(operation)) {
      throw toolError('invalid_request', '会话、候选标识或处理方式无效。', 400);
    }
    if (typeof resolveCandidate !== 'function') {
      throw toolError('unavailable', '当前宿主未接入候选处理。', 503);
    }
    return withSessionLock(sessionId, async () => {
      const before = await stateFor(sessionId, signal);
      const projectId = before.project.id;
      const candidate = before.learning?.candidates.find(item => item.id === candidateId);
      if (!candidate || projectId === 'unavailable') {
        throw toolError('candidate_not_found', '当前会话中没有这条候选，请刷新后再试。', 404);
      }
      signal?.throwIfAborted();
      let resolved;
      try {
        resolved = await resolveCandidate({ sessionId, projectId, candidateId, operation });
      } catch (error) {
        const mapped = mapHostError(error, 'candidate_failed', '处理候选失败，请刷新后重试。');
        throw toolError(mapped.code, mapped.message, mapped.status);
      }
      if (resolved !== true) throw toolError('candidate_refused', '候选未处理，请刷新后重试。', 409);
      const state = await stateFor(sessionId, signal);
      return { state, candidateId, operation };
    });
  }

  async function dispatch(endpoint, payload, { signal } = {}) {
    const body = isObject(payload) ? payload : {};
    if (!MEMORY_UI_ENDPOINTS.includes(endpoint)) {
      throw toolError('unknown_endpoint', '未知的记忆界面接口。', 404);
    }
    if (endpoint === 'resolve-candidate') return dispatchResolveCandidate(body, signal);
    const sessionId = cleanString(body.sessionId, 200);
    if (!sessionId) throw toolError('invalid_request', '缺少当前会话标识。', 400);
    if (endpoint === 'get-state') return dispatchGetState({ ...body, sessionId }, signal);
    if (endpoint === 'set-mode') return dispatchSetMode({ ...body, sessionId }, signal);
    if (endpoint === 'read-reference') {
      const referenceId = cleanString(body.referenceId, 200);
      if (!referenceId) throw toolError('invalid_reference_id', '缺少参考条目标识。', 400);
      return dispatchReadReference({ ...body, sessionId, referenceId }, signal);
    }
    if (endpoint === 'feedback') {
      const referenceId = cleanString(body.referenceId, 200);
      if (!referenceId) throw toolError('invalid_reference_id', '缺少参考条目标识。', 400);
      return dispatchFeedback({ ...body, sessionId, referenceId }, signal);
    }
    throw toolError('unknown_endpoint', '未知的记忆界面接口。', 404);
  }

  async function handleRequest(request) {
    try {
      if (!request || typeof request !== 'object') throw toolError('bad_request', '请求无效。', 400);
      if (request.method !== 'POST') {
        return responseJson({ ok: false, error: { code: 'method_not_allowed', message: '该接口只接受 POST 请求。' } }, 405, { allow: 'POST' });
      }
      if (typeof request.url === 'string') {
        let pathname;
        try {
          pathname = new URL(request.url, 'http://localhost').pathname;
        } catch {
          throw toolError('bad_request', '请求地址无效。', 400);
        }
        if (pathname !== MEMORY_UI_PATH) {
          return responseJson({ ok: false, error: { code: 'not_found', message: '接口不存在。' } }, 404);
        }
      }
      let envelope;
      try {
        envelope = await request.json();
      } catch {
        throw toolError('bad_json', '请求体不是有效的 JSON。', 400);
      }
      if (!isObject(envelope)) throw toolError('invalid_request', '请求包络必须是 JSON 对象。', 400);
      const endpoint = cleanString(envelope.endpoint, 80);
      if (!endpoint) throw toolError('invalid_request', '缺少接口名称。', 400);
      if (!MEMORY_UI_ENDPOINTS.includes(endpoint)) {
        throw toolError('unknown_endpoint', '未知的记忆界面接口。', 404);
      }
      const payload = isObject(envelope.payload) ? envelope.payload : {};
      const value = await dispatch(endpoint, payload, { signal: request.signal });
      return responseJson({ ok: true, value }, 200);
    } catch (error) {
      if (error?.name === 'AbortError' || error?.code === 'aborted') {
        return responseJson({ ok: false, error: { code: 'aborted', message: '请求已取消。' } }, 499);
      }
      if (error && typeof error === 'object' && typeof error.code === 'string' && Number.isInteger(error.status)) {
        const body = { code: error.code, message: cleanString(error.message, MAX_ERROR_MESSAGE) || '请求失败。' };
        const details = errorDetails(error) ?? (isObject(error.details) ? error.details : undefined);
        if (details !== undefined) body.details = details;
        return responseJson({ ok: false, error: body }, error.status);
      }
      return responseJson({
        ok: false,
        error: { code: 'internal_error', message: '记忆界面暂时不可用，请稍后重试。' },
      }, 500);
    }
  }

  return { handleRequest, dispatch };
}

export default createMemoryUiService;
