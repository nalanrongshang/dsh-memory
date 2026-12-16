# 决策模型配置与协议

## 目标

智能模式不是“再调用一个大模型自由决定记忆”。它是一个受约束的适用性判断器：输入当前任务和有限候选，输出枚举状态；宿主仍拥有项目范围、存储和最终采用权。

## 远端 OpenAI-compatible 通道

### 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `DSH_MEMORY_DECISION_BASE_URL` | 是 | 例如 `https://provider.example/v1`；插件请求 `{base}/chat/completions` |
| `DSH_MEMORY_DECISION_API_KEY` | 是 | 只作为 Authorization Bearer 发送；不写日志或仓库 |
| `DSH_MEMORY_DECISION_MODEL` | 否 | 模型名；默认兼容旧试点 `jev-1.14.0`，生产请显式填写 |
| `DSH_MEMORY_DECISION_TIMEOUT_MS` | 否 | 暂未暴露为独立变量；可在插件配置 `decisionTimeoutMs` 指定 1000–30000ms，默认 12000ms |

兼容别名：`DSH_JEV_BASE_URL`、`DSH_JEV_API_KEY` 仅在未提供主变量时回退读取。插件不会读取或解密任何系统账号凭据。

### 请求

`POST {base}/chat/completions`，`redirect: 'error'`，`temperature: 0`，`stream: false`。

```json
{
  "model": "your-model",
  "messages": [
    { "role": "system", "content": "受限的适用性判断说明" },
    { "role": "user", "content": "{\"current\":\"用户当前原文\",\"candidates\":[{\"id\":\"case_1\",\"task\":\"任务族\",\"required\":[\"必要条件\"],\"excluded\":[\"排除条件\"],\"action\":\"建议动作\"}]}" }
  ]
}
```

约束：

- 最多 24 个候选，每个候选最多 6 个必要条件、4 个排除条件；这是宿主在调用前检查的硬限制。
- 只发送当前用户文本以及候选条件/动作；不发送来源会话、数据库路径、历史全文、工具输出或其他项目内容。
- 文本含疑似凭据/敏感信息、空文本、超长文本、无候选、不可达协议都会本地拒绝，不发请求。
- 只接受 HTTPS 或本机回环 HTTP 地址，不允许重定向到别的地址。

### 返回协议

模型必须返回 JSON（允许代码围栏，解析器只取一个 JSON 对象）：

```json
{
  "applications": [
    {
      "id": "case_1",
      "status": "apply",
      "support": ["文本中可定位的短证据"],
      "missing": [],
      "reason": "不超过 40 字"
    }
  ]
}
```

- `status` 只能是 `apply`、`not_apply`、`unknown`。
- ID 必须恰好覆盖输入候选，不能重复，不能多，不能少。
- 只有所有必要条件都有文本证据、没有排除条件冲突、且用户此刻确实在请求该任务时才能 `apply`。
- `support` 不是宿主事实，只是模型提供的可读解释；当前主流程不回注模型生成的 `support`，只使用目录中已有的可信条件文本做提示，最终采用仍要求宿主检查候选目录未变化、未暂停/冲突/被本次会话跳过。
- 解析失败、HTTP 非 2xx、超时、取消、字段缺失或 ID 不匹配一律返回空；不会用宽松正则或猜测补全。

### 插件接入位置

普通规则已有确定匹配时不调用。智能模式下若普通规则没有确定动作，`index.js` 调用 provider；若恰好一个候选为 `apply`，且目录/项目/会话一致，则把该分支作为“决策模型逐条核对后认为适用”的线索交给主 Agent。其他结果不会增发动作。

### 健康状态

配置合法只表示 `remote_unverified`（已配置，尚未验证）；它不等于服务已经可用。每次实际调用后会更新内存中的健康状态：

- `remote_ready`：最近一次调用成功返回并通过协议校验；
- `remote_failed`：最近一次调用出现鉴权失败、模型/接口不存在、频率限制、超时、连接失败或响应协议错误；界面显示具体类别，并说明本轮仅由普通规则保底。

失败的具体原因不会包含密钥或响应原文。重启 DSH 后状态回到尚未验证；这与模型服务真实健康状态无关，是保守的界面提示。

当前实现还不把远端返回的 `missing` 自动拼成下一轮的结构化追问；这是后续可在不突破安全边界的前提下扩展的点。

## 本机离线语义模型

路径：`%LOCALAPPDATA%\\DSH-Memory\\semantic-v1`。

需要的文件布局由 `semantic.js` 检查：

```text
semantic-v1/
  node_modules/@huggingface/transformers/
  models/Xenova/multilingual-e5-small/
  models/Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7/
```

本机模型由 `@huggingface/transformers` 以 CPU 量化 ONNX 运行，不联网下载。缺失时状态为 unavailable，不把服务端错误伪造成普通模式。

## 建议的评测方式

1. 固定普通模式源码和候选目录，记录每个请求的输入快照。
2. 只替换决策通道，比较普通规则、旧本地 E5+NLI、远端模型、领域微调小模型。
3. 指标至少包括：正确动作率、错误动作率、应问时追问率、不应问时追问率、静默正确率、p50/p95 延迟、失败率、Token/费用。
4. 先锁死独立专业留出集再跑；题目已有调参不可再称盲测。
5. 远程模型是否值得作为默认选项，应由错误动作和成本共同决定，而不是仅凭它在规则未命中时“找到了更多”。

## 密钥管理

密钥只存在于运行时环境或系统凭据注入的进程中。不要把真实密钥写入 `cordis.patch.yml`、本仓库文件、问题或日志。若怀疑密钥泄露，应在提供商处立即轮换，再更新本机环境保护的副本。
