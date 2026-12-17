import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import vm from 'node:vm';
import { createMemoryUiService } from '../ui-service.js';

const candidate = { id: 'rule-1', cue: '写简报', condition: '面向客户', action: '先写结论', stage: 'pending' };
const learning = { turn: 'turn-1', status: 'ready', formed: 0, reason: '本轮没有新增经验', notice: '', candidates: [] };
const state = progress => ({ project: { id: 'project-1' }, mode: 'normal', references: [{ id: 'ref' }], learning: progress });
const payload = { sessionId: 'session-1', candidateId: candidate.id, operation: 'confirm' };

test('learning: legacy states omit learning; only valid ready counts are definite', async () => {
  const read = progress => createMemoryUiService({ getState: () => state(progress) }).dispatch('get-state', payload);
  assert.equal('learning' in await read(undefined), false);
  assert.deepEqual((await read(learning)).learning, learning);
  for (const status of ['unknown', 'pending', 'error', 'other']) {
    const result = (await read({ ...learning, status })).learning;
    assert.equal(result.status, status === 'other' ? 'unknown' : status);
    assert.equal(result.formed, null);
  }
  for (const formed of [-1, 1.5, '0', NaN, Infinity, null, Number.MAX_SAFE_INTEGER + 1]) {
    const result = (await read({ ...learning, formed })).learning;
    assert.equal(result.status, 'unknown');
    assert.equal(result.formed, null);
  }
});

test('learning: limits public fields and drops invalid, duplicate or oversized identifiers', async () => {
  const long = '字'.repeat(2000);
  const candidates = [null, { ...candidate, stage: 'other' }, { ...candidate, id: long },
    { ...candidate, id: 'bad\nkey' }, { ...candidate, internal: 'private' }, candidate,
    ...Array.from({ length: 40 }, (_, index) => ({ ...candidate, id: String(index), action: long, cue: long, condition: long }))];
  const service = createMemoryUiService({ getState: () => state({ ...learning, internal: 'private',
    reason: '说\u0000明', turn: long, notice: long, candidates }) });
  const result = (await service.dispatch('get-state', payload)).learning;
  assert.equal(result.reason, '说明');
  assert.equal(result.turn.length, 200);
  assert.equal(result.notice.length, 1000);
  assert.ok(!('internal' in result));
  assert.ok(result.candidates.length <= 32);
  assert.deepEqual(result.candidates[0], candidate);
  assert.equal(result.candidates[1].cue.length, 240);
  assert.equal(result.candidates[1].condition.length, 500);
  assert.equal(result.candidates[1].action.length, 1000);
});

test('resolve-candidate: validates membership, operation, host support and strict boolean success', async () => {
  let calls = 0;
  const getState = () => state({ ...learning, candidates: [candidate] });
  const dispatch = (resolveCandidate, overrides = {}) => createMemoryUiService({ getState, callbacks: { resolveCandidate } })
    .dispatch('resolve-candidate', { ...payload, ...overrides });
  for (const [overrides, status] of [[{ sessionId: '' }, 400], [{ operation: 'accept' }, 400],
    [{ candidateId: candidate.id + '\n' }, 400], [{ candidateId: 'ref' }, 404]]) {
    await assert.rejects(dispatch(() => ++calls, overrides), { status });
  }
  assert.equal(calls, 0);
  await assert.rejects(dispatch(undefined), { status: 503 });
  await assert.rejects(dispatch(() => false), { status: 409 });
  await assert.rejects(dispatch(async () => ({ ok: true })), { status: 409 });
  await assert.rejects(dispatch(() => { throw new Error('private'); }), { code: 'candidate_failed', status: 500, message: /处理候选失败/ });
});

test('resolve-candidate: concurrent requests recheck membership under the session lock', async () => {
  const progress = { ...learning, candidates: [candidate] };
  const calls = [];
  const service = createMemoryUiService({ getState: () => state(progress), callbacks: {
    async resolveCandidate(args) {
      calls.push(args);
      await flush();
      progress.candidates = [];
      return true;
    },
  } });
  const results = await Promise.allSettled(['confirm', 'dismiss'].map(operation => service.dispatch('resolve-candidate',
    { ...payload, projectId: 'spoofed', operation })));
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.status, 404);
  assert.deepEqual(calls, [{ ...payload, projectId: 'project-1' }]);
});

const source = readFileSync(new URL('../ui-client.js', import.meta.url), 'utf8');
const text = node => typeof node === 'object' ? node.children.map(text).join('') : String(node);

function mount(service, intercept) {
  let component, tree, cursor, sessionId = payload.sessionId;
  const hooks = [], effects = [], requests = [], timers = new Map(), events = new Map();
  const document = {
    hidden: false,
    addEventListener: (name, handler) => events.set(name, handler),
    removeEventListener: name => events.delete(name),
  };
  function memo(factory, deps) {
    const index = cursor++;
    const cell = hooks[index];
    if (!cell || deps.some((value, pos) => !Object.is(value, cell.deps[pos]))) {
      hooks[index] = { value: factory(), deps };
    }
    return hooks[index];
  }
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children: children.flat().filter(Boolean) }),
    useState(initial) {
      const cell = memo(() => initial, []);
      return [cell.value, next => { cell.value = typeof next === 'function' ? next(cell.value) : next; }];
    },
    useRef: initial => memo(() => ({ current: initial }), []).value,
    useCallback: (fn, deps) => memo(() => fn, deps).value,
    useEffect(fn, deps) {
      const previous = hooks[cursor];
      const cell = memo(() => fn, deps);
      if (previous !== cell) effects.push(() => {
        previous?.cleanup?.();
        cell.cleanup = fn();
      });
    },
  };
  vm.runInNewContext(source, {
    URL, AbortController, document,
    setInterval(handler, ms) { timers.set(handler, ms); return handler; },
    clearInterval: handler => timers.delete(handler),
    __ModuleLoader__: { load: registration => registration.factory(() => React).apply({ slots: {
      inject: (_, setup) => setup(), register: (_, controls) => { component = controls; },
    } }) },
    async fetch(url, init) {
      const envelope = JSON.parse(init.body);
      requests.push(envelope);
      const response = await service.handleRequest(new Request(url, init));
      await intercept?.(envelope, response);
      return response;
    },
  });
  function render() {
    cursor = 0;
    tree = component({ sessionId });
    for (const effect of effects.splice(0)) effect();
  }
  function find(label, node = tree) {
    if (node.type === 'button' && text(node).startsWith(label)) return node.props;
    for (const child of node.children || []) {
      const found = find(label, child);
      if (found) return found;
    }
  }
  render();
  return {
    requests, document, events, timers, find,
    text: () => text(tree),
    click: label => { find(label).onClick(); },
    tick: () => { for (const handler of timers.keys()) handler(); },
    change: id => { sessionId = id; render(); },
    async settle() { await flush(); render(); },
    unmount() { for (const cell of hooks) cell.cleanup?.(); },
  };
}

test('learning UI: collapsed polling, hidden tab, in-flight coalescing, and real zero vs unavailable', async () => {
  let progress;
  const ui = mount(createMemoryUiService({ getState: () => state(progress) }));
  await ui.settle();
  assert.equal(ui.find('本轮沉淀'), undefined);
  assert.ok(ui.find('本次参考 (1)'));
  assert.deepEqual([...ui.timers.values()], [15000]);
  ui.document.hidden = true;
  ui.tick();
  assert.equal(ui.requests.length, 1);
  progress = { ...learning, status: 'pending', reason: '等待本轮完成' };
  ui.document.hidden = false;
  ui.events.get('visibilitychange')();
  ui.tick();
  await ui.settle();
  assert.equal(ui.requests.length, 2);
  assert.deepEqual([...ui.timers.values()], [5000]);
  assert.equal(ui.find('本轮沉淀 · 学习中').title, progress.reason);
  for (const [status, label] of [['error', '学习失败'], ['unknown', '未知']]) {
    progress = { ...learning, status, reason: '未获取结果' };
    ui.tick();
    await ui.settle();
    assert.ok(ui.find(`本轮沉淀 · ${label}`));
    assert.doesNotMatch(ui.text(), /沉淀.*0/);
  }
  progress = learning;
  ui.tick();
  await ui.settle();
  ui.click('本轮沉淀 (0)');
  await ui.settle();
  assert.deepEqual([...ui.timers.values()], [3000]);
  assert.match(ui.text(), /本轮没有新增经验/);
  ui.unmount();
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.events.size, 0);
});

test('learning UI: delayed poll and older timestamps cannot replace the new turn', async () => {
  let snapshot = { ...state(learning), updatedAt: 1 };
  const delayed = Promise.withResolvers();
  let hold = false;
  const ui = mount(createMemoryUiService({ getState: () => snapshot }), () => hold && delayed.promise);
  await ui.settle();
  hold = true;
  ui.tick();
  await ui.settle();
  hold = false;
  snapshot = { ...state({ ...learning, turn: 'turn-2', formed: 3, notice: '经验复盘：核对事实', reason: '' }), updatedAt: 2 };
  ui.click('本轮沉淀');
  await ui.settle();
  assert.ok(ui.find('本轮沉淀 (3)'));
  delayed.resolve();
  await ui.settle();
  assert.match(ui.text(), /经验复盘：核对事实/);
  snapshot = { ...state(learning), updatedAt: 1 };
  ui.tick();
  await ui.settle();
  assert.ok(ui.find('本轮沉淀 (3)'));
});

test('learning UI: late resolve response cannot restore the previous turn or leak into a different session', async () => {
  let progress = { ...learning, candidates: [candidate] };
  const delayed = Promise.withResolvers();
  const ui = mount(createMemoryUiService({ getState: () => state(progress), callbacks: {
    resolveCandidate() { progress = learning; return true; },
  } }), envelope => envelope.endpoint === 'resolve-candidate' && delayed.promise);
  await ui.settle();
  ui.click('本轮沉淀');
  await ui.settle();
  ui.click('项目内记住');
  await ui.settle();
  assert.equal(ui.find('忽略').disabled, true);
  progress = { ...learning, turn: 'turn-2', formed: 2, reason: '新的经验' };
  ui.tick();
  await ui.settle();
  assert.ok(ui.find('本轮沉淀 (2)'));
  delayed.resolve();
  await ui.settle();
  assert.ok(ui.find('本轮沉淀 (2)'));
  assert.doesNotMatch(ui.text(), /已在当前项目记住/);
  progress = undefined;
  ui.change('session-2');
  assert.doesNotMatch(ui.text(), /新的经验/);
  await ui.settle();
  assert.equal(ui.find('本轮沉淀'), undefined);
});

test('learning UI: delayed reference details do not cross turns even with the same reference id', async () => {
  let progress = learning;
  const delayed = Promise.withResolvers();
  const ui = mount(createMemoryUiService({ getState: () => state(progress), callbacks: {
    readReference: () => ({ originalText: '上轮详情' }),
  } }), envelope => envelope.endpoint === 'read-reference' && delayed.promise);
  await ui.settle();
  ui.click('本次参考');
  await ui.settle();
  ui.click('原文');
  await ui.settle();
  assert.equal(ui.find('原文').disabled, true);
  progress = { ...learning, turn: 'next', formed: 4 };
  ui.tick();
  await ui.settle();
  delayed.resolve();
  await ui.settle();
  assert.ok(ui.find('本轮沉淀 (4)'));
  assert.equal(ui.find('原文').disabled, false);
  assert.doesNotMatch(ui.text(), /上轮详情/);
});

test('learning UI: rejection leaves accepted delivery actionable, without claiming a saved rule', async () => {
  const ui = mount(createMemoryUiService({
    getState: () => state({ ...learning, candidates: [{ ...candidate, stage: 'accepted' }] }),
    callbacks: { resolveCandidate: async () => false },
  }));
  await ui.settle();
  ui.click('本轮沉淀');
  await ui.settle();
  ui.click('项目内记住');
  await ui.settle();
  assert.match(ui.text(), /候选未处理/);
  assert.doesNotMatch(ui.text(), /已在当前项目记住/);
  assert.equal(ui.find('项目内记住').disabled, false);
  assert.equal(ui.find('忽略').disabled, false);
});

for (const stage of ['pending', 'accepted']) {
  for (const operation of ['confirm', 'dismiss']) {
    test(`learning UI + service: ${stage} permits ${operation} independently of delivery acceptance`, async () => {
      const progress = { ...learning, candidates: [{ ...candidate, stage }] };
      const calls = [];
      const ui = mount(createMemoryUiService({ getState: () => state(progress), callbacks: {
        resolveCandidate(args) {
          calls.push(args);
          progress.candidates = [];
          return operation === 'confirm' ? true : Promise.resolve(true);
        },
      } }));
      await ui.settle();
      assert.ok(ui.find('本次参考 (1)'));
      ui.click('本轮沉淀 (0)');
      await ui.settle();
      assert.match(ui.text(), /本轮没有新增经验.*规则待确认.*写简报.*面向客户.*先写结论/);
      assert.equal(ui.text().includes('交付物已接受'), stage === 'accepted');
      assert.doesNotMatch(ui.text(), /已记住/);
      assert.equal(ui.find('项目内记住').disabled, false);
      assert.equal(ui.find('忽略').disabled, false);
      ui.click(operation === 'confirm' ? '项目内记住' : '忽略');
      ui.click('忽略');
      await ui.settle();
      assert.deepEqual(ui.requests.filter(item => item.endpoint === 'resolve-candidate'),
        [{ endpoint: 'resolve-candidate', payload: { ...payload, operation } }]);
      assert.deepEqual(calls, [{ ...payload, projectId: 'project-1', operation }]);
      assert.match(ui.text(), operation === 'confirm' ? /已在当前项目记住/ : /已忽略/);
      assert.equal(ui.find('项目内记住'), undefined);
    });
  }
}
