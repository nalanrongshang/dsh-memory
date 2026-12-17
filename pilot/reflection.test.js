import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryStore } from '../memory.js';
import { Reflection } from '../reflection.js';

const project = 'p_demo';
const failure = '照这条经验做了，还是失败了，因为版本更新后接口已变。';
const passed = '我按照这条经验重新验证，结果通过了。';

function setup(context) {
  const store = new MemoryStore(':memory:');
  context.after(() => store.close());
  const reflection = new Reflection(store);
  const teach = (body, changes = {}, scope = project) => store.write(scope, {
    kind:'experience', family:'other', status:'active', slot:'wait', body, ...changes,
  }, `session:teach/turn:1`);
  const id = teach('等待就绪后再读取。');
  const card = {id:'exp_wait', evidence:[id], revisionId:id};
  const offer = (session, turn = 1, entry = card) => reflection.offer({project, session, turn, card:entry});
  const observe = (session, user = failure, turn = 2, extra = {}) => reflection.observe({
    project, session, turn, source:`session:${session}/turn:${turn}/abcdef123456`, user, ...extra,
  });
  const report = (session, user) => {
    observe(session, '请帮我检查这次操作。', 1);
    offer(session);
    return observe(session, user);
  };
  return {store, reflection, card, teach, offer, observe, report};
}

test('明确实际采用且失败：只输出有依据的可能原因与复核建议', context => {
  const {report, reflection, card} = setup(context);
  const cases = [
    [failure, /版本变化/, /接口/],
    ['我照着上面那条经验试过了，结果没成功，因为实际环境与要求不一致。', /条件/, /前提/],
    ['我按这条经验操作了，但仍然报错，执行时漏掉了第二步。', /执行偏差/, /步骤/],
    ['照这条经验做了，还是失败了，因为我漏了一步。', /执行偏差/, /步骤/],
    ['我采用了这条经验，结果失败了，第三方服务宕机了。', /外部故障/, /网络/],
    ['我按你给的经验做了，失败了，服务端返回 503。', /外部故障/, /网络/],
    ['按照这条经验执行后还是失败了。', /未知/, /错误/],
    ['照这条经验做了，失败了，版本相同，网络正常，条件都符合。', /未知/, /错误/],
    ['照这条经验做了，失败了，怀疑是网络中断。', /未知/, /错误/],
    ['照这条经验做了，失败了，接口没有变化。', /未知/, /错误/],
    ['照这条经验做了，还是失败了，没有发生网络故障。', /未知/, /错误/],
    ['照这条经验做了，还是失败了，接口变量名看不懂。', /未知/, /错误/],
    ['照这条经验做了，失败了，网络中断而且权限不足。', /未知/, /错误/],
  ];
  for (const [index, [user, reason, check]] of cases.entries()) {
    const result = report(`case_${index}`, user);
    assert.ok(result, user);
    assert.deepEqual(Object.keys(result).sort(), ['check', 'reason']);
    assert.match(result.reason, reason, user);
    assert.match(result.reason, /因果未确认/);
    assert.match(result.check, check);
    assert.deepEqual(reflection.caution(project, card), result);
  }
});

test('引用、假设、否定、换话题、无明确采用或结果均不触发', context => {
  const {report, reflection, card, store} = setup(context);
  const ignored = [
    '还是失败了，因为接口已变。', '我试了，失败了。', '这条经验不适用。', '我照这条经验做了。',
    '我没按这条经验做，还是失败了。', '我准备照这条经验做，失败了怎么办？',
    '上次不是照这条经验做了才失败的。', '我照这条经验做了，并没有失败。',
    '我照这条经验做了，失败了是假的。', '我照这条经验做了，失败了，后来成功了。',
    `同事说：${failure}`, `“${failure}”`, `> ${failure}`, `\`${failure}\``, `假如${failure}`,
    '按这条经验做了，还是失败了怎么办', '照这条经验做了，还是失败了？',
    '照这条经验做，失败了，就回滚。', '照这条经验做了，还是失败了，这句话怎么翻译',
    '照这条经验做了，另一个任务失败了。', `换个话题，${failure}`, '照这条经验做了，失败了，跟这条经验无关。',
    `${failure}不要记这次。`, `${failure}密码：private_demo`, `${failure} token=demo`, `${failure}13800001111`,
    `${failure}${'长'.repeat(600)}`, '', null,
  ];
  for (const [index, user] of ignored.entries()) assert.equal(report(`ignore_${index}`, user), null, user);
  assert.equal(reflection.caution(project, card), null);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM reflection_seen').get().n, 0);
});

test('同卡重复提供幂等，多卡或来源不一致后不恢复唯一性', context => {
  const {reflection, card, offer, observe, teach} = setup(context);
  const other = teach('先检查状态。', {slot:'other'});
  for (const [session, entry] of [['different', {...card, id:'exp_other'}], ['revision', {id:card.id, evidence:[other]}]]) {
    offer(session);
    offer(session, 1, entry);
    offer(session);
    assert.equal(observe(session), null);
  }
  offer('same');
  offer('same', 1, {...card, evidence:[card.evidence[0], other]});
  const result = observe('same');
  assert.ok(result);
  assert.equal(observe('same'), null);
  assert.deepEqual(reflection.caution(project, card), result);
  assert.equal(reflection.caution(project, {...card, id:'exp_other'}), null);
  assert.equal(reflection.caution(project, {...card, applicable:false}), null);
  assert.equal(reflection.caution('p_other', card), null);
});

test('只接受正式、本项目、当前有效的经验来源', context => {
  const {offer, observe, card, teach} = setup(context);
  const invalid = [
    {provisional:true}, {blocked:true}, {paused:true}, {applicable:false}, {status:'candidate'},
    {evidence:[]}, {revisionId:'mismatch'}, {evidence:['missing'], revisionId:null},
    {evidence:[teach('尚未确认。', {status:'candidate'})], revisionId:null},
    {evidence:[teach('其他类型。', {kind:'rule'})], revisionId:null},
    {evidence:[teach('其他项目。', {}, 'p_other')], revisionId:null},
  ];
  for (const [index, change] of invalid.entries()) {
    const session = `invalid_${index}`;
    offer(session, 1, {...card, ...change});
    assert.equal(observe(session), null, session);
  }
});

test('不跨会话、项目、跳轮、跳过或无关轮次关联；迟到的 offer 不重开窗口', context => {
  const {offer, observe, reflection, card} = setup(context);
  offer('one');
  assert.equal(observe('two'), null);
  assert.equal(observe('one', failure, 2, {project:'p_other'}), null);
  offer('gap');
  assert.equal(observe('gap', failure, 3), null);
  observe('duplicate', '检查一下。', 1, {source:'same_pointer'});
  offer('duplicate');
  assert.equal(observe('duplicate', failure, 2, {source:'same_pointer'}), null);
  offer('topic');
  assert.equal(observe('topic', '换个话题，给我写份总结。'), null);
  offer('topic', 1);
  assert.equal(observe('topic', failure, 3), null);
  for (const [index, change] of [{skip:true}, {source:''}, {source:'密码：private_demo'}].entries()) {
    const session = `blocked_${index}`;
    offer(session);
    assert.equal(observe(session, failure, 2, change), null);
    offer(session, 2);
    assert.equal(observe(session, failure, 3), null);
  }
  assert.equal(reflection.caution(project, card), null);
});

test('清除还会阻断在途反馈，且不影响其他会话再次正式提供', context => {
  const {offer, observe, reflection, card, report} = setup(context);
  assert.ok(report('initial'));
  offer('in_flight');
  assert.ok(reflection.clear(project, card));
  assert.equal(observe('in_flight'), null);
  assert.equal(reflection.caution(project, card), null);
  assert.ok(report('fresh'));
});

test('数据库跨实例去重，不落用户原话、来源指针或会话名，清除后重放不复活', context => {
  const {store, report, card, reflection} = setup(context);
  const user = `${failure}专属标记甲乙丙。`;
  const first = report('session_marker', user);
  assert.ok(first);
  const second = new Reflection(store);
  assert.deepEqual(second.caution(project, card), first);
  const replay = () => {
    const fresh = new Reflection(store);
    fresh.offer({project, session:'session_marker', turn:1, card});
    return fresh.observe({project, session:'session_marker', turn:2, source:'session:session_marker/turn:2/abcdef123456', user});
  };
  assert.equal(replay(), null);
  for (const table of ['reflection_cautions', 'reflection_seen']) {
    const rows = store.db.prepare(`SELECT * FROM ${table}`).all();
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /标记甲乙丙|接口已变|session_marker|abcdef123456/);
  }
  assert.equal(second.clear('p_other', card), false);
  assert.equal(second.clear(project, card), true);
  assert.equal(second.clear(project, card), false);
  assert.equal(replay(), null);
  assert.equal(reflection.caution(project, card), null);
});

test('来源撤销和修订既清理已有提醒，也阻止待反馈和新版继承', context => {
  const {store, report, offer, observe, teach, card, reflection} = setup(context);
  assert.ok(report('old'));
  offer('pending');
  const next = {id:card.id, evidence:[teach('读取前先核对当前版本。')]};
  assert.equal(observe('pending'), null);
  assert.equal(reflection.caution(project, card), null);
  assert.equal(reflection.caution(project, next), null);
  offer('new', 1, next);
  assert.ok(observe('new'));
  offer('before_revoke', 1, next);
  assert.ok(store.revoke(project, next.evidence[0]));
  assert.equal(observe('before_revoke'), null);
  assert.equal(reflection.caution(project, next), null);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM reflection_cautions').get().n, 0);
});

test('只有当前提醒对应的明确复验通过才解除；并发的旧反馈不能清除新提醒', context => {
  const {report, offer, observe, reflection, card} = setup(context);
  const first = report('initial');
  assert.ok(first);
  const ambiguous = ['好了。', '复验通过了。', '照这条经验做了，成功了。', `如果${passed}`, `“${passed}”`, '按这条经验复验，没通过吗？'];
  for (const [index, user] of ambiguous.entries()) {
    assert.equal(report(`unclear_${index}`, user), null);
    assert.deepEqual(reflection.caution(project, card), first);
  }
  offer('late');
  const newer = report('newer', '我按这条经验执行了，还是失败了，因为网络中断。');
  assert.match(newer.reason, /外部故障/);
  assert.equal(observe('late', passed), null);
  assert.deepEqual(reflection.caution(project, card), newer);
  assert.equal(report('recheck', passed), null);
  assert.equal(reflection.caution(project, card), null);
  assert.ok(report('again'));
  assert.equal(report('direct', '按这条经验复验通过了。'), null);
  assert.equal(reflection.caution(project, card), null);
});

test('时间窗限制相邻反馈和长期提醒，拒绝时钟回拨，重复提供不续期', context => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const {offer, observe, report, reflection, card} = setup(context);
  offer('late');
  now += 31 * 60 * 1000;
  offer('late');
  assert.equal(observe('late'), null);
  offer('backward');
  now -= 1000;
  assert.equal(observe('backward'), null);
  assert.ok(report('timely'));
  now += 31 * 24 * 60 * 60 * 1000;
  assert.equal(reflection.caution(project, card), null);
});
