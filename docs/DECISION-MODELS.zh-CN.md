# 决策模型配置与协议

## 1. 目标与边界

智能模式不是“再调用一个大模型自由决定记忆”。它是一个受约束的情境理解与适用性判断器：

- 输入是当前文字、宿主合法读回的短事实、有限任务族和完整候选分支；
- 输出是任务活跃性、选中的任务族、槽位和逐分支 `applicable / inapplicable / unknown`；
- 最终策略由宿主代码执行，模型不能直接写库、暂停经验、改变项目设置或创建新候选。

普通模式不需要配置模型。`recallPipeline` 默认为 `cognitive`；只有显式设置 `recallPipeline: 'legacy'` 才回到旧规则基线。

## 2. 远端 OpenAI-compatible 通道

### 2.1 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `DSH_MEMORY_DECISION_BASE_URL` | 是 | 例如 `https://provider.example/v1`；插件请求 `{base}/chat/completions` |
| `DSH_MEMORY_DECISION_API_KEY` | 是 | 只作为 Authorization Bearer 发送；不写日志或仓库 |
| `DSH_MEMORY_DECISION_MODEL` | 否 | 模型名；默认兼容旧试点 `jev-1.14.0`，生产请显式填写 |
| `DSH_MEMORY_DECISION_TIMEOUT_MS` | 否 | 暂未暴露为独立环境变量；可在插件配置 `decisionTimeoutMs` 指定 1000–30000ms，默认 12000ms |

兼容别名：`DSH_JEV_BASE_URL`、`DSH_JEV_API_KEY` 仅在未提供主变量时回退读取。插件不会读取或解密任何系统账号凭据。

### 2.2 请求

`POST {base}/chat/completions`，`redirect: 'error'`，`temperature: 0`，`stream: false`。

```json
{
  "model": "your-model",
  "messages": [
    { "role": "system", "content": "情境理解与三态适用性判断说明" },
    {
      "role": "user",
      "content": "{\"current\":\"用户当前原文\",\"observed_facts\":[\"合法工具事实\"],\"families\":[{\"id\":\"brief\",\"cue\":\"编写交付简报\"}],\"candidates\":[{\"id\":\"inner\",\"familyId\":\"brief\",\"task\":\"编写交付简报\",\"required\":[\"面向内部团队\"],\"excluded\":[],\"action\":\"保留全部技术细节\"}]}"
    }
  ]
}
```

宿主在调用前执行的硬限制：

- `current` 最长 1600 字符；`observed_facts` 最多 12 条、每条最多 160 字符，且不能含疑似敏感内容；
- 最多 6 个任务族、24 个候选；默认认知运行时最多发送 4 个任务族；
- 每个候选最多 6 个必要条件、4 个排除条件；
- 任务族、cue、动作、条件和事实中出现疑似凭据/密码/令牌会本地拒绝，不发请求；
- 只允许 HTTPS 或本机回环 HTTP，不跟随重定向；
- 不发送来源会话、数据库路径、历史全文、未选中的其他项目内容和工具原始输出；
- 没有正召回信号（exact / lexical / condition / state / semantic）的零分任务族不进入模型请求。

## 3. 返回协议

模型必须返回一个 JSON 对象（允许代码围栏，解析器只取一个 JSON 对象）：

```json
{
  "activity": {
    "status": "active",
    "evidence": ["请编写交付简报"]
  },
  "taskFamilyId": "brief",
  "slots": [
    {"key": "面向", "value": "内部团队", "evidence": ["面向内部团队"]}
  ],
  "branches": [
    {
      "id": "inner",
      "status": "applicable",
      "checks": [
        {"condition": "面向内部团队", "status": "matched", "evidence": ["面向内部团队"]}
      ],
      "support": ["面向内部团队"],
      "missing": [],
      "reason": "受众明确且任务正在请求中"
    },
    {
      "id": "outer",
      "status": "inapplicable",
      "checks": [
        {"condition": "面向外部客户", "status": "not_matched", "evidence": ["面向内部团队"]}
      ],
      "support": ["面向内部团队"],
      "missing": [],
      "reason": "同一受众槽位互斥"
    }
  ],
  "reason": "不超过 160 字"
}
```

协议规则：

- `activity.status` 只能是 `active`、`inactive`、`uncertain`；
- `active` 时必须从 `families` 原样选一个 `taskFamilyId`，并为该任务族全部候选各返回且仅返回一项分支；
- `branches[].status` 只能是 `applicable`、`inapplicable`、`unknown`；
- 带 required/excluded 的候选必须在 `branches[].checks` 中为每条条件返回且仅返回一项：`condition` 原样复制候选条件，`status` 只能是 `matched`、`not_matched`、`unknown`；无 guard 的默认分支使用空数组；
- `applicable` 要求全部 required 为 `matched` 且全部 excluded 为 `not_matched`；`inapplicable` 要求至少一条 required 为 `not_matched` 或至少一条 excluded 为 `matched`；决定性的 `matched/not_matched` 检查必须带可定位证据，否则检查降为 `unknown`；
- `support`、`checks[].evidence`、`activity.evidence`、`slots[].evidence` 必须是 `current` 或 `observed_facts` 中连续出现的短句；改写或编造会被降级或使整份结果失效；
- `active` 但没有可定位的非泛化证据、选中家族覆盖不完整、ID 多出/缺失/重复、字段缺失或出现协议外字段时返回失败关闭；
- 任务未活跃、历史提及、假设、否定、已完成、计划到以后或纯问规则时不能标为 `active`；
- `provisional` 或用户标为“无用”的卡片即使通过条件判断，也只能成为待复核提示，不能自动升级为确定动作。

## 4. 宿主校验与确定性分发

`decision-provider.js` 只负责网络协议、大小/长度/隐私护栏、JSON 解析、精确 ID 校验、缓存和健康状态。`core/applicability.js` 与 `core/runtime.js` 再做一次不依赖 provider 的归属校验：

1. 宿主重新归一化原始模型输出；provider 返回的 `normalized` 字段不作为可信结果；
2. 任务活跃性和任务族必须来自请求中的枚举与候选；
3. 选中任务族的分支必须完整覆盖，模型不能漏掉竞争分支；
4. 逐条校验 `checks` 的条件名、数量、顺序无关的精确集合、证据可定位性和分支状态一致性；缺失、多出、重复、无证据或自相矛盾时降级为 `unknown`；
5. 模型标 `applicable` 但无可定位的非泛化证据时降级为 `unknown`；无证据的 `inapplicable` 也要由本地明确反证或保留为 `unknown`；
6. 本地明确 `inapplicable` 优先于模型 `applicable`，不能由模型覆盖；
7. 默认分支只有在模型标 `applicable` 或本地条件层标 `default` 时才可作为兜底；模型明确标为 `unknown` 或 `inapplicable` 时保持静默；
8. 最终策略由宿主执行：唯一适用且无未知竞争 → 给线索；缺一个会改变决策的条件 → 只问一个问题并绑定下一轮；多适用、冲突、第三选项、历史/否定/完成 → 静默。

超时、鉴权失败、HTTP 错误、格式错误、候选快照变化或模型返回不自洽时不自动执行本地动作；有精确本地候选时只给 `reason: 'model_failed'` 的未验证提示，结构化条件明确缺失时最多继续本地确定性追问。

## 5. 健康状态与缓存

配置合法只表示 `remote_unverified`（已配置，尚未验证），不等于服务可用。每次实际调用后更新内存健康状态：

- `remote_ready`：最近一次调用成功通过协议与宿主校验；
- `remote_failed`：鉴权失败、接口/模型不存在、频率限制、超时、连接失败或协议错误；界面显示分类，不回显密钥或响应原文；
- 相同请求体会缓存最近 64 个已验证响应，避免同一轮或重复工具步重复计费；失败响应不缓存；
- 重启 DSH 后健康状态回到未验证，这是界面保守状态，不是远端真实状态。

## 6. 本机离线语义模型

路径：`%LOCALAPPDATA%\\DSH-Memory\\semantic-v1`。

需要 `@huggingface/transformers` 运行库及以下权重：

```text
semantic-v1/
  node_modules/@huggingface/transformers/
  models/Xenova/multilingual-e5-small/
  models/Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7/
```

本机模型由 CPU 量化 ONNX 运行，不联网下载。当前 `cognitive` 运行时把 E5 只用于任务族提名：即使向量分数较高，也只显示未验证家族提示，不直接给具体动作。缺失权重时状态为 unavailable，不影响普通模式。

## 7. 建议的评测方式

1. 固定普通模式源码、候选目录和工具事实，记录每轮请求快照；
2. 只替换决策通道，对比旧规则、认知本地普通、认知 + 本机语义、认知 + 远端模型、认知 + 领域小模型；
3. 至少报告：正确动作率、错误动作率、应问追问率、不应问追问率、有效静默率、候选提示噪声、p50/p95 延迟、失败率和费用；
4. 先锁定独立专业留出集，再跑题；已参与调参的题目不能称为盲测；
5. 只有当独立留出显示“任务族提名 + 条件三态”仍难以提升时，才训练专用检索/判决小模型；训练目标是分支状态校准和拒答，不是直接生成动作。

仓库内 36 条冻结合成回放不是独立盲测，也不是外部排行榜成绩。真实远端模型和专用小模型的效果必须按上述方式单独测量。

## 8. 密钥管理

密钥只存在于运行时环境或系统凭据注入的进程中。不要把真实密钥写入 `cordis.patch.yml`、仓库文件、问题或日志。若怀疑密钥泄露，应在提供商处立即轮换，再更新本机环境保护的副本。
