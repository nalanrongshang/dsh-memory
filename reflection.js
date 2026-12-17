import { hash, sensitive } from './memory.js';

const followUpWindow = 30 * 60 * 1000;
const reminderWindow = 30 * 24 * 60 * 60 * 1000;
const fingerprint = (...parts) => hash(JSON.stringify(parts));
const validId = value => typeof value === 'string' && value.length <= 512 && !!value.trim() && !sensitive(value);
const validTurn = turn => Number.isSafeInteger(turn) && turn >= 0;

const checks = new Map([
  ['condition', ['适用条件可能不符', '逐项对照经验前提和本次对象、环境、权限，缺少条件时先确认。']],
  ['version', ['版本变化可能影响适用性', '对照经验记录时和当前的版本，核查接口、字段和操作要求是否变化。']],
  ['execution', ['可能存在执行偏差', '对照原步骤回读实际顺序、输入和中间结果，检查有无遗漏。']],
  ['external', ['可能存在外部故障', '核查同时段的网络、服务状态和错误记录，确认依赖可用后再验证。']],
  ['unknown', ['原因未知', '先取得失败步骤和可核对的错误现象，再确认适用条件和实际操作。']],
]);

function reminder(kind) {
  const entry = checks.get(kind);
  return entry ? {reason:`${entry[0]}，因果未确认`, check:entry[1]} : null;
}

const evidence = [
  ['condition', /(?:条件|前提|环境|场景|对象|范围|权限|配置)(?:与经验|和之前|跟之前|与原来|与要求)?(?:并)?(?:不符|不匹配|不满足|不一致|不同|未满足|不足)|(?:不符合|不满足|未满足|缺少|缺乏|没有)(?:这条经验的|所需的?|必要的?|适用)?(?:条件|前提|权限)/u],
  ['version', /(?:版本|系统|软件|平台|服务端|客户端|组件|依赖)(?:已经|已|刚)?(?:升级|更新|改版|变更|变化|变了|切换)(?!失败|计划|说明|日志)|(?:接口|API|字段|参数|页面|协议)(?:在新版本中|升级后)?(?:已经|已|被)?(?:变了|变更|变化|变(?=[，,。；;！!]|$)|有变|改了|改名|改动|改版|调整|移除|废弃|下线|不兼容)|(?:升级|更新|切换)到(?:新版|v?\d)/iu],
  ['execution', /(?:漏掉|遗漏|跳过|漏做|漏执行|少做|少执行|省略|跳|漏)了?(?:第?[一二三四五六七八九十\d]+步|一个步骤|关键步骤|检查|校验|确认|参数)|(?:顺序|步骤|参数|输入|操作)(?:弄|填|写|传|做|选|用|搞)?(?:错了|错误|反了|颠倒|有误)|(?:没有|没|未)按(?:照)?(?:要求|原顺序|顺序|步骤)执行/u],
  ['external', /(?:网络|连接|网关|服务器|服务端|上游|外部服务|第三方服务|服务|数据库)(?:连接|请求|响应|出现|发生|已)?(?:故障|异常|中断|断开|断了|不通|超时|不可用|宕机|停机|崩溃|挂了|掉线)|(?:服务端?|服务器|网关|上游|接口)(?:返回|报)(?:HTTP)?(?:502|503|504)\b|断网了/iu],
];

const reference = /^(?:我(?:们)?|这次|刚才|刚刚|已经|已|确实|实际|又|重新|再|严格|完整|刚){0,5}(?:按照?|照着?|依照|根据|采用了?|采纳了?|用了?|使用了?|套用了?|应用了?)(你(?:刚才|上轮|上次)?(?:给出|给|提供|推荐|提到|说)的)?((?:这|那|上|上一|刚才那|上面那|上面这|刚才这|上轮那|前面那)一?(?:条|个|份)?)?(?:经验卡?|做法|方法|建议|方案)/u;
const action = /^(?:来|去)?(?:又|实际|已经|重新|再|再次|完整|严格)?(?:操作|执行|尝试|试|做|跑|处理|实践|重试|重跑|复验|复测|验证|测试|复查)(?:过了?|完了?|了|后|一遍|一次|一下|一轮|一趟|一回){0,3}/u;
const resultPrefix = /^[，,。；;]?(?:但(?:是)?|可是|然而|结果|却|最终|这次|仍然|还是|依然|仍|又|也|照样|实际){0,4}/u;
const failed = /^(?:失败|没(?:有)?成功|未成功|没(?:有)?通过|未通过|不成功|不行|没用|无效|报错|出错|没(?:有)?解决|没(?:有)?生效|没(?:有)?跑通)(?:了|啦)?(?:[，,。；;！!：:]|因为|$)/u;
const retest = /复验|复测|重试|重跑|重新(?:验证|测试|执行|跑|试)|再次(?:验证|测试|执行|跑|试)/u;
const privateText = /不要记|别记|不要保存|不保存|别保存|仅本次|只这次|不要留存|不记录|不留存|密码|密钥|口令|令牌|验证码|token|secret|password|api[_-]?key/iu;
const nonReport = /[“”「」『』‘’"'`<>《》?？\r\n]|如果|假如|假设|要是|倘若|万一|比如|例如|举例|引用|转述|听说|据说|示例|假装|开玩笑|这句话|翻译|改写|并非|不是|并未|没有失败|没失败|并没有|不代表|不算|换个?话题|另一个|另外|别的任务|其他任务|无关/u;
const uncertain = /可能|也许|怀疑|猜|似乎|大概|不确定|不知道|是否|排除|并没|未曾|没有(?!按|权限|所需|必要|适用)|(?:没|未|不会)(?:发生|出现|升级|更新|变|改|漏|跳|断)|未发现|无(?:网络|外部|服务|执行|版本)|准备|计划|打算|建议|下次|检查一下/u;

function feedback(user) {
  if (user.length > 512) return null;
  const text = user.replace(/[ \t\u3000]/gu, '').trim();
  if (nonReport.test(text) || sensitive(text) || privateText.test(text)) return null;
  const match = reference.exec(text);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[0];
  const rest = text.slice(start.length);
  const step = action.exec(rest)?.[0] ?? '';
  const result = rest.slice(step.length).replace(resultPrefix, '');
  if (/^(?:复验|复测|重新验证|重新测试)?(?:已|已经|确认)?(?:通过|成功)了?[。！!]?$/u.test(result) && retest.test(text)) return 'passed';
  const applied = /(?:用|采纳)了/u.test(start) || (step && (/[了过完后]/u.test(step) || /实际|已经|刚才|刚刚/u.test(start)));
  if (!applied) return null;
  const failure = failed.exec(result);
  if (!failure) return null;
  const detail = result.slice(failure[0].length);
  if (/成功|通过|解决了|好了|其实|更正|说错|才怪|并不|不确定是否|怎么办|的话|该怎么|会怎样|就回滚/u.test(detail)) return null;
  if (uncertain.test(detail)) return 'unknown';
  const matches = evidence.filter(([, pattern]) => pattern.test(detail));
  return matches.length === 1 ? matches[0][0] : 'unknown';
}

function identity(project, card) {
  const source = Array.isArray(card?.evidence) && card.evidence[0];
  if (!validId(project) || project === 'global' || !validId(card?.id) || !validId(source)) return null;
  if (card.revisionId != null && card.revisionId !== source) return null;
  return {key:fingerprint(project, card.id, source), source};
}

export class Reflection {
  #db;
  #sessions = new Map();

  constructor(store) {
    this.#db = store.db;
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS reflection_cautions (
        card_key TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES recall_records(id) ON DELETE CASCADE,
        event_key TEXT NOT NULL, category TEXT NOT NULL, created INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS reflection_by_source ON reflection_cautions(source_id);
      CREATE TRIGGER IF NOT EXISTS reflection_invalidate AFTER UPDATE OF status ON recall_records
        WHEN new.status != 'active' BEGIN DELETE FROM reflection_cautions WHERE source_id=new.id; END;
      CREATE TABLE IF NOT EXISTS reflection_seen (event_key TEXT PRIMARY KEY, created INTEGER NOT NULL) STRICT;
    `);
    const cutoff = Date.now() - reminderWindow;
    this.#db.prepare('DELETE FROM reflection_seen WHERE created < ?').run(cutoff);
    this.#db.prepare('DELETE FROM reflection_cautions WHERE created < ?').run(cutoff);
  }

  #live(project, source) {
    return this.#db.prepare(`SELECT 1 FROM recall_records WHERE project=? AND id=?
      AND kind='experience' AND status='active'`).get(project, source);
  }

  #eligible(project, card) {
    const ref = identity(project, card);
    if (!ref || card.provisional || card.blocked || card.paused || card.legacyPaused ||
        card.applicable === false || (card.status != null && card.status !== 'active')) return null;
    return this.#live(project, ref.source) ? ref : null;
  }

  #current(key) {
    return this.#db.prepare('SELECT event_key,category,created FROM reflection_cautions WHERE card_key=?').get(key);
  }

  #begin(session, project, turn, blocked) {
    const state = {project, turn, blocked, started:Date.now(), offered:null};
    this.#sessions.delete(session);
    this.#sessions.set(session, state);
    if (this.#sessions.size > 128) this.#sessions.delete(this.#sessions.keys().next().value);
    return state;
  }

  offer({project, session, turn, card}) {
    if (!validId(session) || !validId(project) || !validTurn(turn)) return;
    let state = this.#sessions.get(session);
    if (!state || turn > state.turn) state = this.#begin(session, project, turn, false);
    if (state.blocked || state.project !== project || state.turn !== turn) return;
    const ref = this.#eligible(project, card);
    if (!ref || (state.offered && state.offered.key !== ref.key)) {
      state.blocked = true;
      return;
    }
    state.offered ??= {...ref, prior:this.#current(ref.key)?.event_key};
  }

  observe({project, session, turn, source, user, skip}) {
    if (!validId(session)) return null;
    const previous = this.#sessions.get(session);
    if (!validId(project) || !validTurn(turn)) {
      this.#sessions.delete(session);
      return null;
    }
    const blocked = skip || !validId(source) || typeof user !== 'string' || sensitive(user) || privateText.test(user);
    const event = blocked ? null : fingerprint(project, session, source);
    if (previous?.project === project && previous.turn >= turn) {
      if (turn === previous.turn && (blocked || (previous.event && previous.event !== event))) previous.blocked = true;
      return null;
    }
    const current = this.#begin(session, project, turn, blocked);
    current.event = event;
    if (blocked || previous?.project !== project || previous.blocked || !previous.offered || previous.turn + 1 !== turn) return null;
    if (previous.event === event) return null;
    const elapsed = current.started - previous.started;
    if (elapsed < 0 || elapsed > followUpWindow) return null;
    const kind = feedback(user);
    if (!kind) return null;
    return this.#record(project, previous.offered, kind, event, current.started);
  }

  #record(project, {key, source, prior}, kind, event, now) {
    if (kind === 'passed' && !prior) return null;
    const sql = this.#db;
    sql.exec('SAVEPOINT reflection_feedback');
    try {
      if (!this.#live(project, source) || this.#current(key)?.event_key !== prior) return null;
      if (!sql.prepare('INSERT OR IGNORE INTO reflection_seen VALUES(?,?)').run(event, now).changes) return null;
      if (kind === 'passed') {
        sql.prepare('DELETE FROM reflection_cautions WHERE card_key=? AND event_key=?').run(key, prior);
        return null;
      }
      sql.prepare(`INSERT INTO reflection_cautions VALUES(?,?,?,?,?) ON CONFLICT(card_key) DO UPDATE SET
        event_key=excluded.event_key, category=excluded.category, created=excluded.created`).run(key, source, event, kind, now);
      return reminder(kind);
    } catch (error) {
      sql.exec('ROLLBACK TO reflection_feedback');
      throw error;
    } finally {
      sql.exec('RELEASE reflection_feedback');
    }
  }

  caution(project, card) {
    const ref = this.#eligible(project, card);
    if (!ref) return null;
    const row = this.#current(ref.key);
    const age = Date.now() - row?.created;
    return age >= 0 && age <= reminderWindow ? reminder(row.category) : null;
  }

  clear(project, card) {
    const ref = identity(project, card);
    if (!ref) return false;
    for (const state of this.#sessions.values()) {
      if (state.offered?.key === ref.key) state.blocked = true;
    }
    return this.#db.prepare('DELETE FROM reflection_cautions WHERE card_key=?').run(ref.key).changes === 1;
  }
}
