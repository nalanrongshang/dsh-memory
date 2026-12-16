import { normalizedCue } from '../teaching.js';

const split = /[，,。；;！!？?\n]/u;
const negative = /(?:并非|不是|不属于|没有|并未|并不|不面向|不用|不需要|不要|排除|取消|未|非|不|没|别)(?:是|属于|面向|发给|针对|使用|处于|为)?$/u;
const uncertain = /(?:上次|上回|之前|以前|此前|历史|昨天|昨日|原以为|如果|假设|假如|可能|是否|待确认|不确定|尚未|计划|打算|预计|未来|明天|下次|原来|当时|曾经|假如|比如|例如|仅这次|这次例外)/u;
const taskStop = /(?:已经|已完成|做完了|写完|发完了|发出去了|发完|签完|签完了|结束了|不用|不需要|暂不|不再|取消|先别|别再|别帮我|别做|不是要|不做了|结束了)/u;
const directStopAfter = /^(?:已经|已完成|做完了|写完了|发完了|签完了|结束了|取消了|不用了|不做了|不需要做了|暂不|不再)/u;
const directStopBefore = /(?:不要|别|不用|不需要|暂不|不再|取消|先别|别再|别帮我|别做|不做|不是要|已经|已完成|做完了|写完了)(?:再|去|帮我)?$/u;
const leadingStop = /^(?:我)?(?:不要|别|不用|不需要|暂不|不再|取消|停止|先别|别再|别帮我|不做|没有涉及|未发生|没有发生|没有出现|不涉及|不是要)/u;
const leadingUncertain = /^(?:如果|假设|假如|可能|是否|不确定|计划|打算|预计|未来|明天|下次|原来|当时|曾经|上次|上回|昨天|昨日)/u;
const requestLead = /^(?:请|帮我|麻烦|给我|需要你|我要|我想|现在|目前|正在|继续|开始|做|写|生成|恢复|整理|处理|制作|起草|编制|核对|检查|分析|发布|给|为|把|能帮我|能否帮我|可以帮我)/u;
const questionMarker = /(?:如何|怎么|怎样|什么|哪些|哪个|为什么|是否|有没有|吗|[?？])/u;
const safeAnswer = /^[^，,。；;]{1,64}$/u;

export function normalize(text) {
  return normalizedCue(String(text ?? '')).replace(/已经/gu, '已').replace(/尚未|还未|还没(?:有)?|未曾/gu, '未');
}

/**
 * Parse the small condition language used by experience cards. This is syntax
 * parsing only; it does not select a task or an applicable branch.
 */
export function parseCondition(text) {
  const raw = String(text ?? '').trim();
  const value = normalize(raw);
  const pair = /^([^=:]{1,32})[=:]([^=:]+)$/u.exec(value);
  if (pair) return {text: raw, key: `slot:${normalize(pair[1])}`, value: normalize(pair[2]), kind: 'slot'};
  const role = /^(面向|发给|针对|适用于|受众为|受众是|环境为|阶段为|状态为|用途为|类型为)(.+)$/u.exec(value);
  if (role) return {text: raw, key: `slot:${normalize(role[1])}`, value: normalize(role[2]), kind: 'slot'};
  const flag = /^(.+?)(已|未)(.+)$/u.exec(value);
  if (flag) return {text: raw, key: `flag:${normalize(flag[1])}:${normalize(flag[3])}`, value: flag[2], kind: 'flag', subject: normalize(flag[1]), action: normalize(flag[3])};
  return {text: raw, key: `fact:${value}`, value, kind: 'fact'};
}

export function conditionTerms(cards) {
  return cards.flatMap(card => ['required', 'excluded'].flatMap(side =>
    (card.guards?.[side] ?? []).map(text => ({...parseCondition(text), excluded: side === 'excluded', cardId: card.id}))));
}

function clausesOf(text) {
  return String(text ?? '').split(split).map(clause => clause.trim()).filter(Boolean);
}

function clauseHasTerm(clause, term) {
  const text = normalize(clause);
  if (!text) return null;
  const forms = term.kind === 'flag'
    ? [normalize(term.text), `${term.subject}${term.value}${term.action}`, `${term.subject}已经${term.action}`]
    : [term.value, normalize(term.text)];
  for (const form of forms) {
    if (!form) continue;
    const index = text.indexOf(form);
    if (index < 0) continue;
    const prefix = text.slice(Math.max(0, index - 10), index);
    const negated = negative.test(prefix);
    return {matched: !negated, negated, evidence: clause.trim()};
  }
  return null;
}

function hanBigrams(text) {
  const value = normalize(text);
  const output = new Set();
  for (let index = 0; index < value.length - 1; index += 1) {
    if (/\p{Script=Han}/u.test(value[index]) && /\p{Script=Han}/u.test(value[index + 1])) output.add(value.slice(index, index + 2));
  }
  return output;
}

function relatedValues(first, second) {
  const stem = value => normalize(value).replace(/(?:团队|客户|同事|用户|人员|部门|公司|机构|组织|读者|受众|审核方|审批方)$/u, '');
  const firstStem = stem(first), secondStem = stem(second);
  if (firstStem.length >= 2 && secondStem.length >= 2 && (firstStem === secondStem || firstStem.includes(secondStem) || secondStem.includes(firstStem))) return true;
  const left = hanBigrams(firstStem), right = hanBigrams(secondStem);
  if (!left.size || !right.size) return false;
  for (const token of left) if (right.has(token)) return true;
  return false;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function slotMismatch(term, clauses) {
  if (!term.key.startsWith('slot:')) return null;
  const slot = term.key.slice(5);
  let pattern;
  if (slot === '面向') pattern = /(?:面向|给|发给|针对)([\p{L}0-9_-]{2,20}?)(?=看|用|做|写|读|听|审|的|$|[，,。；;！!？?])/u;
  else if (slot === '发给') pattern = /(?:发给|发送给|交给)([\p{L}0-9_-]{2,20}?)(?=看|用|做|写|的|$|[，,。；;！!？?])/u;
  else if (slot === '阶段') pattern = /(?:阶段|环节|时期)(?:为|是|[:：=])?([\p{L}0-9_-]{2,16})|(?:处于|进入|正在|到)([\p{L}0-9_-]{2,16})(?:阶段|环节|时期)/u;
  else if (slot === '环境') pattern = /(?:环境|运行环境)(?:为|是|[:：=])?([\p{L}0-9_-]{2,20})/u;
  else {
    const bare = slot.replace(/[为是]$/u, '');
    pattern = new RegExp(`${escapeRegExp(bare)}(?:为|是|[:：=])([\\p{L}0-9_-]{2,20})`, 'u');
  }
  let mismatch = null;
  for (const clause of clauses) {
    if (uncertain.test(clause) || taskStop.test(clause)) continue;
    const text = normalize(clause);
    pattern.lastIndex = 0;
    const match = pattern.exec(text);
    if (!match) continue;
    const observed = normalize(match[1] ?? match[2] ?? '');
    if (!observed || observed === term.value) continue;
    const before = text.slice(0, match.index);
    if (negative.test(before) || /(?:不要|不用|不需要|不是|并非|排除|取消|未|没)/u.test(before.slice(-10))) continue;
    if (relatedValues(observed, term.value)) continue;
    mismatch = {matched: false, negated: false, slot_mismatch: true, evidence: clause.trim()};
  }
  return mismatch;
}

function observeTerm(term, {query, facts}) {
  const clauses = clausesOf(query);
  let mismatch = null;
  for (const clause of clauses) {
    if (uncertain.test(clause) || taskStop.test(clause)) continue;
    const found = clauseHasTerm(clause, term);
    if (found) {
      if (found.matched) return found;
      mismatch = found;
      continue;
    }
    mismatch = slotMismatch(term, [clause]) ?? mismatch;
  }
  for (const fact of facts) {
    for (const clause of clausesOf(String(fact))) {
      const found = clauseHasTerm(clause, term);
      if (found) return found;
    }
  }
  return mismatch;
}

function directClauseActivity(clause, cue) {
  const text = normalize(clause), index = text.indexOf(cue);
  if (index < 0) return null;
  const before = text.slice(Math.max(0, index - 24), index);
  const after = text.slice(index + cue.length, index + cue.length + 28);
  if (uncertain.test(before) || directStopBefore.test(before.trimEnd())) return {status: 'inactive', evidence: [clause]};
  if (uncertain.test(after)) return {status: 'inactive', evidence: [clause]};
  if (directStopAfter.test(after)) return {status: 'inactive', evidence: [clause]};
  if (questionMarker.test(text) && !/(?:请|帮我|麻烦|给我|需要你)/u.test(text)) return {status: 'uncertain', evidence: [clause]};
  if (/^(?:的(?:格式|模板|写法|要求|流程|规范|方法|规则|事情)?)(?:是|有|为|怎么|如何|什么|吗|[?？])/u.test(after)) return {status: 'uncertain', evidence: [clause]};
  return {status: 'active', evidence: [clause]};
}

function historicalFamilyMention(cue, clauses) {
  const noun = cue.replace(/^(?:编写|撰写|起草|编制|整理|生成|制作|拟写|设计|准备|输出|写|做)/u, '');
  if (noun.length < 3) return false;
  const suffix = noun.length >= 4 ? noun.slice(-4) : noun;
  return clauses.some(clause => {
    const text = normalize(clause);
    if (!text.includes(noun) && !text.includes(suffix)) return false;
    if (!/(?:昨天|昨日|上次|上回|已(?:经)?(?:完成|做完|写完|发完|签完|发出|关闭|结束)|发出去了|签完了|在附件里|附件中|以后|之后)/u.test(text)) return false;
    return !/(?:请|帮我|麻烦|给我|劳驾|写|做|排|拟|起草|整理|制作|生成|核对)/u.test(text);
  });
}

function familyActivity(cue, query, allowNonLiteral) {
  const c = normalize(cue);
  const clauses = clausesOf(query);
  const verdicts = clauses.map(clause => directClauseActivity(clause, c)).filter(Boolean);
  if (verdicts.length) {
    const active = verdicts.find(verdict => verdict.status === 'active');
    const directIndex = clauses.findIndex(clause => normalize(clause).includes(c));
    const trailingHistory = clauses.slice(directIndex + 1).some(clause =>
      /(?:上次|昨天|昨日|之前|以前|曾经|原来|当时)/u.test(normalize(clause)) &&
      !/(?:这次|现在|目前|正在|重新|再次|要|请|帮我)/u.test(normalize(clause)));
    if (active && trailingHistory) return {status: 'uncertain', evidence: active.evidence};
    return active ?? verdicts[0];
  }
  if (!allowNonLiteral) return {status: 'uncertain', evidence: []};
  const text = normalize(query);
  if (/(?:已完成|已经完成|做完了|写完了|发完了|结束了|做过)$/u.test(text) || leadingUncertain.test(text)) return {status: 'uncertain', evidence: []};
  if (historicalFamilyMention(c, clauses)) return {status: 'uncertain', evidence: []};
  const requestClause = clauses.find(clause => requestLead.test(normalize(clause)) && !questionMarker.test(normalize(clause)));
  if (leadingStop.test(text) && !requestClause) return {status: 'uncertain', evidence: []};
  if (questionMarker.test(text) && !/(?:请|帮我|麻烦|给我|需要你)/u.test(text)) return {status: 'uncertain', evidence: []};
  return {status: 'active', evidence: []};
}

function compareTerm(term, observation) {
  if (!observation) return 'unknown';
  if (!term.excluded) return observation.matched ? 'matched' : 'inapplicable';
  return observation.matched ? 'inapplicable' : 'matched';
}

export function branchVerdicts(cards, {query, facts}) {
  const allTerms = conditionTerms(cards);
  const observations = new Map(allTerms.map(term => [term, observeTerm(term, {query, facts})]));
  const siblings = new Map();
  for (const term of allTerms) {
    if (!siblings.has(term.key)) siblings.set(term.key, new Set());
    siblings.get(term.key).add(term.value);
  }
  const slotValues = new Map();
  for (const [key, values] of siblings) {
    const matched = [...values].map(value => ({
      value,
      observation: [...observations.entries()].find(([term, observation]) => term.key === key && term.value === value && observation?.matched)?.[1],
    })).filter(item => item.observation);
    slotValues.set(key, matched);
  }
  const branches = cards.map(card => {
    const terms = allTerms.filter(term => term.cardId === card.id);
    const checks = terms.map(term => {
      let state = compareTerm(term, observations.get(term));
      if (state === 'unknown') {
        const other = (slotValues.get(term.key) ?? []).find(item => item.value !== term.value);
        if (other) state = term.excluded ? 'matched' : 'inapplicable';
      }
      return {term, state};
    });
    const status = checks.some(check => check.state === 'inapplicable') ? 'inapplicable'
      : checks.length && checks.every(check => check.state === 'matched') ? 'applicable'
        : checks.length === 0 ? 'default' : 'unknown';
    return {id: card.id, status, checks};
  });
  return {branches, observations, slotValues};
}

export function extractSituationFrame({query, facts = [], cards, allowSemanticFamily = false, familyHint = null}) {
  const familyCards = cards.filter(card => card.authored);
  if (!familyCards.length) return {activity: {status: 'uncertain', evidence: []}, branches: [], frame: null};
  const cue = familyHint?.cue ?? familyCards[0].cue;
  const familyId = familyHint?.id ?? familyCards[0].familyId ?? familyCards[0].id;
  const activity = familyActivity(cue, query, allowSemanticFamily);
  if (activity.status !== 'active') {
    return {activity, branches: [], frame: {version: 1, query, facts: [...facts], activity, taskFamily: {cue, id: familyId}, slots: [], source: 'local'}, cue, familyId};
  }
  const verdict = branchVerdicts(familyCards, {query, facts});
  const slots = [...verdict.slotValues.entries()].map(([key, values]) => ({
    key,
    status: values.length > 1 ? 'ambiguous' : values.length === 1 ? 'matched' : 'missing',
    value: values.length === 1 ? values[0].value : null,
    evidence: values.flatMap(item => item.observation?.evidence ? [item.observation.evidence] : []),
  }));
  return {
    activity,
    cue,
    familyId,
    slots,
    branches: verdict.branches,
    frame: {version: 1, query, facts: [...facts], activity, taskFamily: {cue, id: familyId}, slots, source: 'local'},
  };
}

function guardEntries(card) {
  return ['required', 'excluded'].flatMap(side => (card?.guards?.[side] ?? []).map(text => ({text, excluded: side === 'excluded', term: parseCondition(text)})));
}

export function missingLabels(cards, branchResults) {
  const unknown = branchResults.filter(item => item.status === 'unknown');
  if (!unknown.length) return {labels: [], choices: [], key: null, excluded: false};
  const byKey = new Map();
  for (const result of unknown) {
    const card = cards.find(item => item.id === result.id);
    if (!card) continue;
    const checks = Array.isArray(result.checks) ? result.checks.filter(check => check?.state === 'unknown' && check.term) : [];
    const missingText = Array.isArray(result.missing) ? result.missing.map(normalize).filter(Boolean) : [];
    const entries = checks.length
      ? checks.map(check => ({text: check.term.text, excluded: Boolean(check.term.excluded), term: check.term}))
      : guardEntries(card).filter(entry => {
          if (!missingText.length) return true;
          return missingText.some(text => text.includes(entry.term.value) || normalize(entry.text).includes(text));
        });
    const selected = entries.length ? entries : guardEntries(card);
    for (const entry of selected) {
      const group = byKey.get(entry.term.key) ?? {key: entry.term.key, labels: new Set(), branches: new Set(), excluded: false};
      group.labels.add(entry.text);
      group.branches.add(result.id);
      group.excluded ||= entry.excluded;
      byKey.set(entry.term.key, group);
    }
  }
  const ranked = [...byKey.values()].sort((left, right) =>
    right.branches.size - left.branches.size || right.labels.size - left.labels.size || left.key.localeCompare(right.key));
  const first = ranked[0];
  return first
    ? {labels: [...first.labels], choices: [...first.branches], key: first.key, excluded: first.excluded}
    : {labels: [], choices: unknown.map(item => item.id), key: null, excluded: false};
}

export function questionFor(labels) {
  const unique = [...new Set((labels ?? []).filter(Boolean))];
  return unique.length === 1 ? `是否满足「${unique[0]}」？`
    : unique.length ? `本次属于哪一种：${unique.slice(0, 4).join('、')}，还是其他情况？` : null;
}

/**
 * Parse a user's short answer to the single pending clarification. It never
 * infers a new task; it only turns an answer into a condition statement that
 * can be observed on the next evaluation.
 */
export function answerFor(answer, labels) {
  if (typeof answer !== 'string' || !Array.isArray(labels) || !labels.length || answer.trim().length > 96 ||
    uncertain.test(answer) || questionMarker.test(answer)) return null;
  const value = normalize(answer).replace(/[。！!]$/u, '');
  if (!value || /(?:另外|顺便|帮我|请|改做|换个|改成|只这次)/u.test(value)) return null;
  if (labels.length === 1 && /^(?:是|是的|对|满足|不是|否|不满足)$/u.test(value)) {
    return [/^(?:不是|否|不满足)/u.test(value) ? `不是${labels[0]}` : labels[0]];
  }
  if (!safeAnswer.test(value)) return null;
  for (const label of labels) {
    const term = parseCondition(label);
    if (value === term.value && term.kind === 'slot') return [label];
    const observed = clauseHasTerm(value, term);
    if (observed) return observed.matched ? [label] : [value];
  }
  return null;
}
