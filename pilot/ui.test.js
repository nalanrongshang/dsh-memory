import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createMemoryUiService, MEMORY_UI_PATH } from '../ui-service.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const uiClientPath = path.resolve(here, '../ui-client.js');
const uiServicePath = path.resolve(here, '../ui-service.js');

function request(endpoint, payload, { method = 'POST', url = `http://localhost${MEMORY_UI_PATH}` } = {}) {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: method === 'POST' ? JSON.stringify({ endpoint, payload }) : undefined,
  });
}

async function json(response) {
  assert.match(response.headers.get('content-type') || '', /^application\/json\b/u);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

function state(overrides = {}) {
  return {
    project: { id: 'p_project_a', name: '测试项目' },
    mode: 'normal',
    smart: { available: true, status: 'ready', reason: null },
    references: [{
      id: 'exp_a',
      kind: 'experience',
      title: '对外简报只写结论',
      reason: '与历史教导直接相符',
      sourceSessionTitle: '第三季度汇报修改',
      feedback: null,
      canFeedback: true,
      canOpenOriginal: true,
      canOpenSource: true,
    }],
    ...overrides,
  };
}

test('ui-service: dispatches get-state as JSON and derives project server-side', async () => {
  const calls = [];
  const service = createMemoryUiService({
    getState: async ({ sessionId }) => {
      calls.push(sessionId);
      return state();
    },
    callbacks: {},
  });
  const response = await service.handleRequest(request('get-state', { sessionId: 's1', projectId: 'spoofed' }));
  assert.equal(response.status, 200);
  const result = await json(response);
  assert.equal(result.ok, true);
  assert.equal(result.value.project.id, 'p_project_a');
  assert.equal(result.value.project.name, '测试项目');
  assert.equal(result.value.references[0].title, '对外简报只写结论');
  assert.deepEqual(calls, ['s1']);
});

test('ui-service: rejects bad methods, paths, JSON, endpoints and payloads with JSON errors', async () => {
  const service = createMemoryUiService({ getState: async () => state() });
  const wrongMethod = await service.handleRequest(new Request(`http://localhost${MEMORY_UI_PATH}`, { method: 'GET' }));
  assert.equal(wrongMethod.status, 405);
  assert.equal((await json(wrongMethod)).error.code, 'method_not_allowed');

  const wrongPath = await service.handleRequest(request('get-state', { sessionId: 's1' }, { url: 'http://localhost/api/other' }));
  assert.equal(wrongPath.status, 404);

  const badJson = await service.handleRequest(new Request(`http://localhost${MEMORY_UI_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{bad',
  }));
  assert.equal(badJson.status, 400);
  assert.equal((await json(badJson)).error.code, 'bad_json');

  const unknown = await service.handleRequest(request('nope', { sessionId: 's1' }));
  assert.equal(unknown.status, 404);
  assert.equal((await json(unknown)).error.code, 'unknown_endpoint');

  const missingSession = await service.handleRequest(request('get-state', {}));
  assert.equal(missingSession.status, 400);
  assert.equal((await json(missingSession)).error.code, 'invalid_request');

  const badMode = await service.handleRequest(request('set-mode', { sessionId: 's1', mode: 'turbo' }));
  assert.equal(badMode.status, 400);
  assert.equal((await json(badMode)).error.code, 'invalid_mode');

  const badFeedback = await service.handleRequest(request('feedback', { sessionId: 's1', referenceId: 'exp_a', feedback: 'bad' }));
  assert.equal(badFeedback.status, 400);
  assert.equal((await json(badFeedback)).error.code, 'invalid_feedback');
});

test('ui-service: mode switch is only successful after re-reading the persisted mode', async () => {
  let current = state({ mode: 'normal' });
  const modeCalls = [];
  const service = createMemoryUiService({
    getState: async () => current,
    callbacks: {
      setMode: async input => {
        modeCalls.push(input);
        current = state({ mode: input.mode });
        return { ok: true, notice: '已为本项目开启智能模式。' };
      },
    },
  });
  const response = await service.handleRequest(request('set-mode', { sessionId: 's1', mode: 'smart', projectId: 'spoofed' }));
  assert.equal(response.status, 200);
  const result = await json(response);
  assert.equal(result.ok, true);
  assert.equal(result.value.mode, 'smart');
  assert.equal(result.value.notice, '已为本项目开启智能模式。');
  assert.equal(modeCalls.length, 1);
  assert.equal(modeCalls[0].projectId, 'p_project_a');
  assert.equal(modeCalls[0].enabled, true);
  assert.equal(modeCalls[0].snapshot.mode, 'normal');
});

test('ui-service: mode switch reports refusal and never fakes a successful state', async () => {
  const service = createMemoryUiService({
    getState: async () => state({ mode: 'normal', smart: { available: false, status: 'missing', reason: '模型文件缺失' } }),
    callbacks: {
      setMode: async () => ({ ok: false, code: 'smart_unavailable', notice: '智能模型不可用，未切换。', details: { reason: '模型文件缺失' } }),
    },
  });
  const response = await service.handleRequest(request('set-mode', { sessionId: 's1', mode: 'smart' }));
  assert.equal(response.status, 409);
  const result = await json(response);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'smart_unavailable');
  assert.equal(result.error.message, '智能模型不可用，未切换。');
  assert.equal(result.error.details.reason, '模型文件缺失');

  const stale = createMemoryUiService({
    getState: async () => state({ mode: 'normal' }),
    callbacks: { setMode: async () => ({ ok: true }) },
  });
  const staleResponse = await stale.handleRequest(request('set-mode', { sessionId: 's1', mode: 'smart' }));
  assert.equal(staleResponse.status, 409);
  assert.equal((await json(staleResponse)).error.code, 'mode_not_applied');
});

test('ui-service: read-reference checks membership and normalizes original/source details', async () => {
  let seen = null;
  const service = createMemoryUiService({
    getState: async () => state(),
    callbacks: {
      readReference: async input => {
        seen = input;
        return {
          id: 'exp_a',
          title: '对外简报只写结论',
          originalText: '原始经验全文',
          originalFormat: 'text',
          source: {
            sessionTitle: '第三季度汇报修改',
            excerpt: '只写整体进度和结论。',
            url: 'javascript:alert(1)',
          },
        };
      },
    },
  });
  const response = await service.handleRequest(request('read-reference', { sessionId: 's1', referenceId: 'exp_a', part: 'all' }));
  assert.equal(response.status, 200);
  const result = await json(response);
  assert.equal(result.value.originalText, '原始经验全文');
  assert.equal(result.value.source.sessionTitle, '第三季度汇报修改');
  assert.equal(result.value.source.url, null);
  assert.equal(seen.projectId, 'p_project_a');
  assert.equal(seen.part, 'all');

  const missing = await service.handleRequest(request('read-reference', { sessionId: 's1', referenceId: 'exp_missing' }));
  assert.equal(missing.status, 404);
  assert.equal((await json(missing)).error.code, 'reference_not_found');
});

test('ui-service: feedback is verified against the refreshed state before returning success', async () => {
  let current = state();
  let call = null;
  const service = createMemoryUiService({
    getState: async () => current,
    callbacks: {
      feedback: async input => {
        call = input;
        current = state({ references: [{ ...current.references[0], feedback: input.feedback }] });
        return { recorded: true, feedback: input.feedback };
      },
    },
  });
  const response = await service.handleRequest(request('feedback', { sessionId: 's1', referenceId: 'exp_a', feedback: 'useful' }));
  assert.equal(response.status, 200);
  const result = await json(response);
  assert.equal(result.ok, true);
  assert.equal(result.value.referenceId, 'exp_a');
  assert.equal(result.value.feedback, 'useful');
  assert.equal(result.value.state.references[0].feedback, 'useful');
  assert.equal(call.projectId, 'p_project_a');

  const unconfirmed = createMemoryUiService({
    getState: async () => state(),
    callbacks: { feedback: async () => ({ recorded: true }) },
  });
  const unconfirmedResponse = await unconfirmed.handleRequest(request('feedback', { sessionId: 's1', referenceId: 'exp_a', feedback: 'useful' }));
  assert.equal(unconfirmedResponse.status, 409);
  assert.equal((await json(unconfirmedResponse)).error.code, 'feedback_not_applied');

  const noFeedback = createMemoryUiService({
    getState: async () => state({ references: [{ ...state().references[0], canFeedback: false }] }),
    callbacks: { feedback: async () => ({ recorded: true }) },
  });
  const noFeedbackResponse = await noFeedback.handleRequest(request('feedback', { sessionId: 's1', referenceId: 'exp_a', feedback: 'unhelpful' }));
  assert.equal(noFeedbackResponse.status, 409);
  assert.equal((await json(noFeedbackResponse)).error.code, 'feedback_unavailable');
});

test('ui-service: unexpected host failures do not leak stacks or raw internal messages', async () => {
  const service = createMemoryUiService({
    getState: async () => state(),
    callbacks: {
      feedback: async () => { throw new Error('secret db=/private/path SELECT *'); },
    },
  });
  const response = await service.handleRequest(request('feedback', { sessionId: 's1', referenceId: 'exp_a', feedback: 'useful' }));
  assert.equal(response.status, 409);
  const result = await json(response);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'feedback_not_recorded');
  assert.equal(result.error.message, '反馈未保存，请稍后重试。');
  assert.doesNotMatch(JSON.stringify(result), /secret db|SELECT|private\/path/u);

  const failingState = createMemoryUiService({
    getState: async () => { throw new Error('internal filesystem failure'); },
  });
  const stateResponse = await failingState.handleRequest(request('get-state', { sessionId: 's1' }));
  assert.equal(stateResponse.status, 503);
  const stateResult = await json(stateResponse);
  assert.equal(stateResult.error.code, 'state_unavailable');
  assert.doesNotMatch(JSON.stringify(stateResult), /internal filesystem failure/u);
});

test('ui-service file stays free of local database and path assumptions', () => {
  const source = fs.readFileSync(uiServicePath, 'utf8');
  assert.doesNotMatch(source, /recall\.sqlite|node:sqlite|app\.asar|C:\\Users/iu);
});

function createHarness() {
  let registration = null;
  const context = {
    console,
    URL,
    Request,
    Response,
    AbortController,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    document: { baseURI: 'http://localhost/' },
    fetch: null,
    window: null,
  };
  context.window = context;
  context.__ModuleLoader__ = { load(value) { registration = value; } };
  vm.runInNewContext(fs.readFileSync(uiClientPath, 'utf8'), context, { filename: 'ui-client.js' });
  assert.ok(registration, 'client should call __ModuleLoader__.load');
  assert.equal(registration.id, 'dsh-memory');
  return { context, registration };
}

function createFakeReact() {
  let renderFunction = null;
  let props = null;
  let hookIndex = 0;
  const hooks = [];
  let pendingEffects = [];
  let tree = null;
  let scheduled = false;

  function sameDeps(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((value, index) => Object.is(value, b[index]));
  }

  function schedule() {
    if (scheduled || !renderFunction) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      render();
    });
  }

  function render() {
    hookIndex = 0;
    pendingEffects = [];
    tree = renderFunction(props);
    const effects = pendingEffects;
    pendingEffects = [];
    for (const effect of effects) effect();
    return tree;
  }

  const React = {
    createElement(type, elementProps, ...children) {
      return {
        type,
        props: elementProps || {},
        children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false),
      };
    },
    useState(initial) {
      const index = hookIndex++;
      if (!(index in hooks)) hooks[index] = { value: typeof initial === 'function' ? initial() : initial };
      const cell = hooks[index];
      const setter = next => {
        const value = typeof next === 'function' ? next(cell.value) : next;
        if (!Object.is(cell.value, value)) {
          cell.value = value;
          schedule();
        }
      };
      return [cell.value, setter];
    },
    useRef(initial) {
      const index = hookIndex++;
      if (!(index in hooks)) hooks[index] = { current: initial };
      return hooks[index];
    },
    useCallback(fn, deps) {
      const index = hookIndex++;
      const previous = hooks[index];
      if (!previous || !sameDeps(previous.deps, deps)) hooks[index] = { fn, deps };
      return hooks[index].fn;
    },
    useEffect(fn, deps) {
      const index = hookIndex++;
      const previous = hooks[index];
      if (!previous || !sameDeps(previous.deps, deps)) {
        hooks[index] = { deps };
        pendingEffects.push(fn);
      }
    },
  };

  return {
    React,
    mount(component, initialProps) {
      renderFunction = component;
      props = initialProps;
      return render();
    },
    currentTree() {
      return tree;
    },
  };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  await Promise.resolve();
}

function nodes(tree, predicate = () => true, found = []) {
  if (!tree || typeof tree !== 'object') return found;
  if (predicate(tree)) found.push(tree);
  for (const child of tree.children || []) nodes(child, predicate, found);
  return found;
}

function textContent(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  return (node.children || []).map(textContent).join('');
}

function buttonByText(tree, label) {
  return nodes(tree, node => node.type === 'button' && textContent(node) === label)[0] || null;
}

function buttonStartingWith(tree, prefix) {
  return nodes(tree, node => node.type === 'button' && textContent(node).startsWith(prefix))[0] || null;
}

test('ui-client: registers only through the loader, requires only react, and uses theme variables', () => {
  const source = fs.readFileSync(uiClientPath, 'utf8');
  const required = [...source.matchAll(/require\((['"])([^'"]+)\1\)/gu)].map(match => match[2]);
  assert.deepEqual([...new Set(required)], ['react']);
  assert.doesNotMatch(source, /#[\da-f]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/iu);
  assert.doesNotMatch(source, /\.innerHTML\b|\.outerHTML\b|\.appendChild\b|\.insertAdjacentHTML\b|document\.body|app\.asar/iu);
  assert.match(source, /window\.__ModuleLoader__\.load|__ModuleLoader__/u);
  assert.match(source, /conversation\.composer\.dock/u);
  assert.match(source, /--dsw-alias-/u);
});

test('ui-client: renders loading, switches modes only after confirmation, and exposes references', async () => {
  const { context, registration } = createHarness();
  const fake = createFakeReact();
  const plugin = registration.factory(name => {
    assert.equal(name, 'react');
    return fake.React;
  });
  assert.deepEqual([...plugin.inject], ['slots']);
  let injectedSlot = null;
  let registered = null;
  plugin.apply({
    slots: {
      inject(name, callback) {
        injectedSlot = name;
        return callback();
      },
      register(meta, component) {
        registered = { meta, component };
        return () => {};
      },
    },
  });
  assert.equal(injectedSlot, 'conversation.composer.dock');
  assert.equal(registered.meta.name, 'conversation.composer.dock');
  assert.equal(registered.meta.id, 'dsh-memory-controls');
  assert.equal(typeof registered.component, 'function');

  let mode = 'normal';
  let resolveMode = null;
  let feedback = null;
  const requests = [];
  context.fetch = async (_url, init) => {
    const envelope = JSON.parse(init.body);
    requests.push(envelope);
    if (envelope.endpoint === 'get-state') {
      return new Response(JSON.stringify({
        ok: true,
        value: state({ mode, references: [{ ...state().references[0], feedback }] }),
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (envelope.endpoint === 'set-mode') {
      await new Promise(resolve => { resolveMode = resolve; });
      mode = envelope.payload.mode;
      return new Response(JSON.stringify({ ok: true, value: state({ mode }) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (envelope.endpoint === 'feedback') {
      feedback = envelope.payload.feedback;
      return new Response(JSON.stringify({
        ok: true,
        value: { state: state({ mode, references: [{ ...state().references[0], feedback }] }), referenceId: 'exp_a', feedback },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (envelope.endpoint === 'read-reference') {
      return new Response(JSON.stringify({
        ok: true,
        value: {
          id: 'exp_a',
          title: '对外简报只写结论',
          originalText: '完整经验原文',
          source: { sessionTitle: '第三季度汇报修改', excerpt: '来源摘录' },
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`unexpected endpoint ${envelope.endpoint}`);
  };

  fake.mount(registered.component, { sessionId: 's1' });
  assert.match(textContent(fake.currentTree()), /记忆 · 加载中/u);
  await flush();
  let tree = fake.currentTree();
  assert.match(textContent(tree), /项目：测试项目 · 普通模式/u);
  assert.equal(buttonByText(tree, '普通模式').props['aria-pressed'], true);
  assert.equal(buttonByText(tree, '智能模式').props['aria-pressed'], false);

  buttonByText(tree, '智能模式').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.equal(buttonStartingWith(tree, '普通模式').props['aria-pressed'], true, 'must not optimistically switch');
  assert.equal(buttonStartingWith(tree, '智能模式').props['aria-pressed'], false);
  resolveMode();
  await flush();
  tree = fake.currentTree();
  assert.equal(buttonStartingWith(tree, '智能模式').props['aria-pressed'], true);
  assert.equal(buttonStartingWith(tree, '普通模式').props['aria-pressed'], false);
  assert.equal(requests.some(item => item.endpoint === 'set-mode' && item.payload.mode === 'smart' && !('projectId' in item.payload)), true);

  buttonByText(tree, '本次参考 (1)').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.match(textContent(tree), /对外简报只写结论/u);
  assert.match(textContent(tree), /来源会话：第三季度汇报修改/u);
  assert.match(textContent(tree), /原因：与历史教导直接相符/u);

  buttonByText(tree, '原文').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.match(textContent(tree), /完整经验原文/u);

  buttonByText(tree, '来源').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.match(textContent(tree), /来源会话：第三季度汇报修改/u);
  assert.match(textContent(tree), /来源摘录/u);

  buttonByText(tree, '有用').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.equal(buttonByText(tree, '有用').props['aria-pressed'], true);
});

test('ui-client: shows real errors and unavailable model without pretending success', async () => {
  const { context, registration } = createHarness();
  const fake = createFakeReact();
  const plugin = registration.factory(() => fake.React);
  let registered = null;
  plugin.apply({
    slots: {
      inject: (_name, callback) => callback(),
      register: (_meta, component) => { registered = { component }; },
    },
  });

  let failInitial = true;
  context.fetch = async (_url, init) => {
    const envelope = JSON.parse(init.body);
    if (envelope.endpoint === 'get-state') {
      if (failInitial) {
        failInitial = false;
        return new Response(JSON.stringify({ ok: false, error: { code: 'state_unavailable', message: '服务暂时不可用' } }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        ok: true,
        value: state({ mode: 'normal', smart: { available: false, status: 'missing', reason: '模型文件缺失' } }),
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (envelope.endpoint === 'set-mode') {
      return new Response(JSON.stringify({ ok: false, error: { code: 'mode_not_applied', message: '模式切换未生效' } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error('unexpected');
  };

  fake.mount(registered.component, { sessionId: 's2' });
  await flush();
  let tree = fake.currentTree();
  assert.match(textContent(tree), /记忆不可用：服务暂时不可用/u);
  assert.equal(buttonByText(tree, '普通模式'), null);
  buttonByText(tree, '重试').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.equal(buttonByText(tree, '智能模式').props.disabled, true);
  assert.match(textContent(tree), /智能模式不可用：模型文件缺失/u);
  assert.equal(buttonByText(tree, '普通模式').props['aria-pressed'], true);
});

test('ui-client: failed feedback stays unselected and reports the failure', async () => {
  const { context, registration } = createHarness();
  const fake = createFakeReact();
  const plugin = registration.factory(() => fake.React);
  let registered = null;
  plugin.apply({
    slots: {
      inject: (_name, callback) => callback(),
      register: (_meta, component) => { registered = { component }; },
    },
  });
  context.fetch = async (_url, init) => {
    const envelope = JSON.parse(init.body);
    if (envelope.endpoint === 'get-state') {
      return new Response(JSON.stringify({ ok: true, value: state() }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (envelope.endpoint === 'feedback') {
      return new Response(JSON.stringify({ ok: false, error: { code: 'feedback_not_recorded', message: '反馈写入失败' } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error('unexpected');
  };
  fake.mount(registered.component, { sessionId: 's3' });
  await flush();
  buttonByText(fake.currentTree(), '本次参考 (1)').props.onClick();
  await flush();
  let tree = fake.currentTree();
  buttonByText(tree, '有用').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.equal(buttonByText(tree, '有用').props['aria-pressed'], false);
  assert.match(textContent(tree), /反馈写入失败/u);
});

test('ui-service: low-level host error codes are not exposed to the UI', async () => {
  const service = createMemoryUiService({
    getState: async () => state(),
    callbacks: {
      feedback: async () => {
        const error = new Error('ENOENT /private/secret.sqlite');
        error.code = 'ENOENT';
        throw error;
      },
    },
  });
  const response = await service.handleRequest(request('feedback', { sessionId: 's1', referenceId: 'exp_a', feedback: 'useful' }));
  assert.equal(response.status, 409);
  const result = await json(response);
  assert.equal(result.error.code, 'feedback_not_recorded');
  assert.equal(result.error.message, '反馈未保存，请稍后重试。');
  assert.doesNotMatch(JSON.stringify(result), /ENOENT|secret\.sqlite/u);
});

test('ui-client: failed mode switch keeps the previous mode and reports the error', async () => {
  const { context, registration } = createHarness();
  const fake = createFakeReact();
  const plugin = registration.factory(() => fake.React);
  let registered = null;
  plugin.apply({
    slots: {
      inject: (_name, callback) => callback(),
      register: (_meta, component) => { registered = { component }; },
    },
  });
  context.fetch = async (_url, init) => {
    const envelope = JSON.parse(init.body);
    if (envelope.endpoint === 'get-state') {
      return new Response(JSON.stringify({ ok: true, value: state({ mode: 'normal' }) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (envelope.endpoint === 'set-mode') {
      return new Response(JSON.stringify({ ok: false, error: { code: 'mode_not_applied', message: '模式切换未生效' } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error('unexpected');
  };
  fake.mount(registered.component, { sessionId: 's4' });
  await flush();
  let tree = fake.currentTree();
  buttonByText(tree, '智能模式').props.onClick();
  await flush();
  tree = fake.currentTree();
  assert.equal(buttonByText(tree, '普通模式').props['aria-pressed'], true);
  assert.equal(buttonByText(tree, '智能模式').props['aria-pressed'], false);
  assert.match(textContent(tree), /模式切换未生效/u);
});
