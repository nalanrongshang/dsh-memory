const cleanText = (value, max = 360) => typeof value === 'string'
  ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '').trim().slice(0, max)
  : '';
const cleanId = value => typeof value === 'string' && /^[a-z0-9_:-]{3,96}$/iu.test(value) ? value : null;
const publicReasons = new Map([
  ['literal', '与历史教导直接相符'],
  ['concept', '任务对象与当前操作相符'],
  ['local_model', '本地决策模型提名，仍待核对'],
  ['semantic', '语义候选，仍待核对'],
  ['model_verified', '决策模型逐条核对条件后认为适用'],
  ['core_applied', '当前文字与结构化条件核对后适用'],
  ['unverified_memory', '待复核的历史经验线索'],
  ['model_failed', '决策模型未完成核验，仅保留未验证候选'],
  ['model_question', '缺少区分分支的事实，需要确认'],
  ['needs_facts', '缺少适用条件，需要确认'],
  ['not_asserted', '未确认是当前正在进行的任务'],
  ['excluded', '当前条件与现有做法不符'],
  ['ambiguous', '多个候选同时适用，未猜测'],
  ['conflict', '旧做法存在冲突，未选择'],
  ['no_match', '没有明确匹配'],
  ['keyword', '项目记忆与当前任务相关'],
  ['knowledge', '项目知识卡与当前任务相关'],
  ['browser_observed', '浏览器观察与经验条件相符'],
  ['fill_readback', '回填试跑提示需要读回核对'],
]);

/**
 * Ephemeral, per-session view of what the plugin actually surfaced to the
 * model. It deliberately retains no user request text, credentials or bodies;
 * full source material is fetched from the owning store on an explicit click.
 */
export class RecallLedger {
  #entries = new Map();

  begin(session, project, turn) {
    const key = cleanId(session);
    if (!key || !cleanId(project)) return [];
    const current = this.#entries.get(key);
    if (current && current.project === project && current.turn === (turn ?? null)) return current.items;
    const items = [];
    this.#entries.set(key, {project, turn: turn ?? null, items, dropped: 0});
    this.#trim();
    return items;
  }

  add(scope, input) {
    const session = cleanId(scope?.session);
    const project = cleanId(scope?.project);
    const rowId = cleanId(input?.rowId ?? input?.id);
    if (!session || !project || !rowId) return null;
    const ledger = this.#entries.get(session);
    if (!ledger || ledger.project !== project) return null;
    const kind = ['experience', 'memory', 'knowledge'].includes(input.kind) ? input.kind : null;
    if (!kind) return null;
    const id = kind === 'experience' ? rowId : `${kind}:${rowId}`;
    const next = {
      id,
      rowId,
      kind,
      title: cleanText(input.title, 160) || (kind === 'experience' ? '项目经验' : '项目记忆'),
      preview: cleanText(input.preview, 360),
      reason: publicReasons.has(input.reason) ? input.reason : 'keyword',
      status: input.status === 'question' ? 'question' : 'surfaced',
      evidenceId: cleanId(input.evidenceId),
      sourceTitle: cleanText(input.sourceTitle, 100) || null,
      version: Number.isSafeInteger(input.version) && input.version > 0 ? input.version : 1,
      feedback: null,
      canFeedback: kind === 'experience',
      openable: input.openable !== false,
      canSource: input.canSource !== false,
    };
    const index = ledger.items.findIndex(item => item.id === id);
    if (index === -1) {
      if (ledger.items.length >= 16) { ledger.items.shift(); ledger.dropped += 1; }
      ledger.items.push(next);
    } else {
      const previous = ledger.items[index];
      ledger.items[index] = {...next, feedback: previous.feedback};
    }
    return ledger.items.find(item => item.id === id);
  }

  list(session, project) {
    const key = cleanId(session);
    if (!key || !cleanId(project)) return {turn: null, items: [], dropped: 0};
    const ledger = this.#entries.get(key);
    if (!ledger || ledger.project !== project) return {turn: null, items: [], dropped: 0};
    return {turn: ledger.turn, items: ledger.items.map(item => ({...item})), dropped: ledger.dropped};
  }

  find(session, project, id) {
    const key = cleanId(session);
    const ledger = key && this.#entries.get(key);
    if (!ledger || ledger.project !== project) return null;
    return ledger.items.find(item => item.id === id) ?? null;
  }

  setFeedback(session, project, id, label) {
    const item = this.find(session, project, id);
    if (!item) return null;
    item.feedback = label;
    return {...item};
  }

  clear(session) {
    if (session == null) this.#entries.clear();
    else this.#entries.delete(cleanId(session));
  }

  #trim() {
    while (this.#entries.size > 128) this.#entries.delete(this.#entries.keys().next().value);
  }
}

export function publicRecallReasons() {
  return Object.fromEntries(publicReasons);
}
