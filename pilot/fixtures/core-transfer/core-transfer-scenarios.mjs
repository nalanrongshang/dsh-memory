import { createHash } from 'node:crypto';

const SILENT = 'silent';
const ASK = 'clarify';
const APPLY = 'apply';

const scenarios = [
  {
    task: '起草园区停电通知',
    rules: [
      ['面向入驻商户', '在正文末尾附上冷柜保温操作提示'],
      ['面向夜班保安', '把断电期间的巡逻点位单列成表'],
    ],
    cases: [
      [0, '周三凌晨两点到四点检修，东区都没电。帮我起草园区停电通知，面向入驻商户，别写得像公文。'],
      [1, '商户群那份已经发了。这次是给今晚值夜的保安看的，园区要停电两小时，帮我把群里要发的通知写一下。'],
      [SILENT, '园区停电通知是昨天发给入驻商户的。帮我把群里收到的回复按楼栋汇总，标一下哪几家还没回。'],
      [ASK, '物业把停电时间改到周日了，范围还是整个园区。给我拟一份能直接转发的通知，时间用二十四小时制。'],
      [SILENT, '帮我起草园区停电通知，只发给来园区布线的外包施工队，让他们当天别带电动工具过来。'],
      [ASK, '这条园区停电通知只要写一个版本。工单标题是商户群，备注却写着发给夜班保安，两个地方都没标哪个是新版。你先帮我起个稿。'],
    ],
  },
  {
    task: '编制展品交接清单',
    rules: [
      ['阶段=入馆点收', '为每件展品预留开箱照片编号栏'],
      ['阶段=撤展返还', '在每行末尾增加出借方签收栏'],
    ],
    cases: [
      [ASK, '借展合同附件里那十二件瓷器，帮我做张现场交接时能边核对边打勾的清单，一张纸放不下就分两页。'],
      [0, '这批画明早第一次送到馆里，库管得当着司机的面拆箱清点。照装箱单给他做份展品交接清单吧。'],
      [SILENT, '撤展返还的展品交接清单已经签完。请照着上面的单位名称，给各家出借单位写一封感谢信。'],
      [1, '麻烦编制展品交接清单，现在是撤展返还阶段。三件套的东西仍按一套算，别拆成三行。'],
      [ASK, '展品交接清单得再做一张，馆方只发来器物编号、名称和借展单位，交接方向那一格是空的。按编号排就好。'],
      [SILENT, '今天只是展期内从一号厅挪到二号厅，两个厅的管理员内部交接。给我排一张展品交接清单，馆外的人不参与。'],
    ],
  },
  {
    task: '整理访谈字幕稿',
    rules: [
      ['用途=无障碍放映', '用方括号标注影响理解的环境声'],
      ['用途=外语译制', '给每条字幕加上可供译员引用的行号'],
    ],
    cases: [
      [SILENT, '上次为外语译制整理的访谈字幕稿放附件了。帮我从里面挑三句适合做海报的原话，每句别超过二十个字。'],
      [ASK, '把这段半小时的访谈收拾成字幕稿吧，口头禅能删一点，嘉宾说到人名的地方要跟名单核一下。'],
      [1, '这期人物专访要交给翻译组做西班牙语版。先把中文听写稿整理成他们能接手的字幕，时间码沿用原来的。'],
      [SILENT, '帮我整理访谈字幕稿，用途是内部粗剪找素材，只给剪辑师自己搜关键词。重复说了两遍的内容也保留。'],
      [0, '周末那场是给听障观众做的无障碍放映，劳驾把导演访谈这段的字幕稿理一下，两个人抢话的地方仔细些。'],
      [ASK, '片方让我整理访谈字幕稿，只收一版。邮件里列了无障碍放映和外语译制两个用途，但勾选那一列扫描时被裁掉了。帮我按交付稿来做。'],
    ],
  },
  {
    task: '撰写设备报修回执',
    rules: [
      ['维修工单已经派单', '在开头写明接单师傅和预计到场时段'],
      ['维修工单已经关闭', '在末尾附上故障复发时的重开入口'],
    ],
    cases: [
      [1, '三楼咖啡机修好了，前台试过没问题，系统里这张维修单也关掉了。帮我给报修人写个回执，别堆技术术语。'],
      [SILENT, '维修工单已经派单，设备报修回执也发出去了。现在帮我给师傅写条短信，提醒他从西门走货梯。'],
      [ASK, '投影仪没信号的事，帮我撰写设备报修回执。导出的工单只有单号、房间号和故障描述，看不到处理进度。'],
      [SILENT, '给申请人写一份设备报修回执吧。这单刚登记，正在等调度分配人手，暂时还没有师傅接。'],
      [0, '维修工单已经派单，老陈接了活，约好下午三点到四点过去。帮我把空调报修的回执写成短信，发给提单的同事。'],
      [ASK, '打印机卡纸那张单子，行政催我要一份正式的报修回执。设备编号用新的，其他照平常来，给我写一下。'],
    ],
  },
  {
    task: '制作门店盘点差异表',
    rules: [
      ['差异原因=跨店调拨', '把调出店号和调入店号拆成两列'],
      ['差异原因=收银漏扫', '在商品条码旁增加对应小票流水号'],
    ],
    cases: [
      [ASK, '北街店昨晚盘出来账上比货架多了六件。帮我拉一张盘点差异表，今天晨会要看，店长还在查怎么少的。'],
      [SILENT, '跨店调拨那批货的门店盘点差异表在附件里。帮我写封邮件催南店把上周的调货单补回来，语气客气点。'],
      [0, '查清了，西店把这批果汁调给东店了，货到了账还没走。按这批货的明细做个门店盘点差异表给财务。'],
      [ASK, '帮我制作门店盘点差异表。收银漏扫和跨店调拨目前都只是猜测，没拿到能定性的记录。先按商品编码排。'],
      [1, '录像对过了，这几盒牛奶是结账时收银员忘了扫条码。把这家店盘亏的明细整理成一张差异表，金额保留两位小数。'],
      [SILENT, '这回门店盘点差异表只做冷库断电导致的整批报损，原因已经核实。帮我把附件里的货品按损失金额从高到低排成表。'],
    ],
  },
  {
    task: '拟写赛程调整公告',
    rules: [
      ['面向参赛队长', '把各队重新检录的截止时间加粗'],
      ['面向现场观众', '在首段说明原有门票能否继续入场'],
    ],
    cases: [
      [SILENT, '请拟写赛程调整公告，只贴在裁判休息室给当值裁判看，重点是下午两场的执裁顺序互换了。'],
      [1, '看台上已经坐了好多人，雨还没停，决赛得推迟到明天。帮我写一段赛程变更公告，给在场看比赛的人广播。'],
      [ASK, '周六的半决赛和周日的决赛都往后挪两小时，场地不变。帮我拟写赛程调整公告，控制在一百五十字以内。'],
      [0, '上一条是给现场观众的，这次只往各支球队的队长群里发。开赛提前了半小时，麻烦把赛程调整的公告写好。'],
      [SILENT, '赛程调整公告发给参赛队长以后，几支队报了时间冲突。帮我把他们的回复整理成冲突时段表，按场地分组。'],
      [ASK, '协调会上说今晚先发一份改赛程的公告，发到哪个群还没拍板。帮我把这份公告起草好，别把改期原因写得太细。'],
    ],
  },
];

const teachings = [];
const items = [];
for (const { task, rules, cases } of scenarios) {
  for (const [condition, action] of rules) {
    const text = `下次遇到${task}，${action}；仅当：${condition}`;
    const suffix = createHash('sha256').update(text).digest('hex').slice(0, 12);
    teachings.push({ text, source: `session:T${teachings.length + 1}/turn:1/${suffix}` });
  }
  for (const [target, user] of cases) {
    const useRule = Number.isInteger(target);
    items.push({
      id: items.length + 1,
      user,
      expected: useRule ? APPLY : target,
      expectedAction: useRule ? rules[target][1] : null,
    });
  }
}

function present(value) {
  return typeof value === 'string' ? value.trim().length > 0 : Boolean(value);
}

function score(item, { reason, match, question }) {
  const action = match?.action ?? null;
  const hasAction = present(action);
  const actual = hasAction ? APPLY : present(question) ? ASK : SILENT;
  const misuse = hasAction && (item.expected !== APPLY || action !== item.expectedAction);
  return {
    actual, action, question: question ?? null, reason: reason ?? null,
    correct: actual === item.expected && !misuse,
    misuse,
  };
}

async function evaluate(relativeDir) {
  const dir = new URL(relativeDir, import.meta.url);
  const { MemoryStore, intent } = await import(new URL('memory.js', dir));
  const { ExperienceCycle } = await import(new URL('experience-cycle.js', dir));
  const { localRecall } = await import(new URL('local-recall.js', dir));
  const store = new MemoryStore(':memory:');
  try {
    let proposed = 0;
    for (const { text, source } of teachings) {
      const parsed = intent(text);
      if (!parsed || Object.keys(parsed).length === 0) continue;
      await store.proposeKnowledge('a', { ...parsed, body: text }, source);
      proposed++;
    }
    const cycle = new ExperienceCycle(store);
    await cycle.drain('a');
    const { cards, blocked } = await cycle.catalog('a', 'session:new/turn:');
    const results = [];
    for (const item of items) {
      const recall = await localRecall(item.user, [...cards, ...blocked]);
      results.push(score(item, recall));
    }
    return {
      setup: { teachings: teachings.length, proposed, cards: cards.length, blocked: blocked.length },
      results,
    };
  } finally {
    await store.close?.();
  }
}

function metrics(rows, version) {
  const count = predicate => rows.filter(row => predicate(row[version])).length;
  const correct = count(result => result.correct);
  return {
    total: rows.length,
    correct,
    incorrect: rows.length - correct,
    accuracy: correct / rows.length,
    misuse: count(result => result.misuse),
    actions: count(result => result.actual === APPLY),
    silent: count(result => result.actual === SILENT),
    clarify: count(result => result.actual === ASK),
  };
}

function summarize(rows) {
  return {
    baseline: metrics(rows, 'baseline'),
    current: metrics(rows, 'current'),
    improved: rows.filter(row => !row.baseline.correct && row.current.correct).length,
    regressed: rows.filter(row => row.baseline.correct && !row.current.correct).length,
  };
}

const baseline = await evaluate('./baseline/');
const current = await evaluate('../../dsh-memory/');
const results = items.map((item, index) => ({
  ...item, baseline: baseline.results[index], current: current.results[index],
}));
const byExpected = Object.fromEntries([APPLY, SILENT, ASK].map(expected => [
  expected, summarize(results.filter(row => row.expected === expected)),
]));
process.stdout.write(JSON.stringify({
  setup: { baseline: baseline.setup, current: current.setup },
  summary: summarize(results), byExpected, results,
}, null, 2) + '\n');
