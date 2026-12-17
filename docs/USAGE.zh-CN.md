# 安装与使用

升级前请完全退出 DSH，备份本机数据目录。新版增加[本轮沉淀、候选确认和失败复盘](LEARNING.zh-CN.md)，无需导入旧聊天。更新后完全重启桌面端，包括托盘进程。

## 环境

- Windows 上的 DeepSeek Harness Desktop；桌面版需要先正常启动过一次，以便生成 `~\.dsh\profiles\desktop`。
- Node.js `>=22.16`（使用内建 `node:sqlite`）。
- 公开 beta 的安装脚本不依赖 Python，不需要单独安装 npm 依赖即可运行普通模式。
- 兼容 DSH Desktop 0.3.0-rc.3；经验核对工具使用命名空间名称 `dsh_memory_experience_read`，可与 `session-experience-notes` 等同时安装而不触发工具重名。

## 安装

```powershell
git clone https://github.com/nalanrongshang/dsh-memory.git
cd dsh-memory
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

脚本会：

1. 找到本机 `DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd`；
2. 执行 `dsh plugin --profile desktop add <本仓库路径>`；
3. 如果 desktop profile 的 `dsh.profile.bundles` 还没有 `dsh-memory`，将其加入；
4. 输出默认数据库路径。

安装完成后请**从托盘彻底退出 DSH 再启动**。如果失败，先确认 `dsh plugin --profile desktop --help` 能运行，并保留报错信息提交 issue；不要直接把令牌贴进 issue。

## 第一次使用

1. 在 DSH 里打开一个具体工作目录（不要停在未选择目录的临时聊天）。
2. 普通对话即可。输入框下方会出现 `记忆` 控件。
3. 教一条明确做法，例如：
   - “以后编写交付简报，如果面向内部团队，就保留全部技术细节。”
   - “以后编写交付简报，如果面向外部客户，就只写整体进度。”
4. 在同一工作目录的新会话中请求“请编写交付简报，面向外部客户”。
5. 点击 **本次参考** 查看来源与原因，并用 **有用 / 不相关 / 无用 / 已弃用** 反馈。

### 推荐和实际采用的区别

“本次参考”表示插件向模型提供的候选和条件，**不表示模型一定采纳**。如果模型没有按预期使用经验，请结合原文判断原因：是理解偏差、条件没有触发，还是主模型选择忽略旧做法。反馈和后续纠正会分别记录。

## 普通模式与智能模式

- 普通模式是默认值，按工作目录保存，不发送网络请求。
- 普通模式默认执行本地情境解析、五通道候选召回、三态适用性和确定性分发；缺一个会改变决策的条件时只问一个问题，并在下一轮短答中绑定原任务、项目、会话和目录快照。
- 点击“智能模式”会调用 `applyRecallMode`，为当前项目保存设置，并懒加载可用模型。智能模式下，远端决策模型从情境理解入口参与；模型不可用或加载失败时返回具体错误，不改变 UI 状态。远端模型配置合法只显示“已配置，尚未验证”；首次判决后若失败，控件会显示鉴权失败、超时或协议错误等健康状态，不把它伪装成正常智能判决。
- 模型失败或返回不自洽时不会自动放行本地动作；有精确本地候选时只显示未验证提示，结构化条件明确缺失时最多继续本地一问。
- 关闭智能模式不会删除记忆中已存内容，只影响后续请求的召回路径。
- 旧的对话方式仍兼容：“开启本项目智能召回”“关闭本项目智能召回”与按钮走同一宿主操作。

## 智能模式配置

### 远端 OpenAI-compatible 决策模型

设置以下环境变量后重启 DSH：

```powershell
$env:DSH_MEMORY_DECISION_BASE_URL = 'https://provider.example/v1'
$env:DSH_MEMORY_DECISION_MODEL = 'your-model-name'
$env:DSH_MEMORY_DECISION_API_KEY = '<由安全凭据工具注入>'
```

地址也支持本机回环 HTTP 测试服务器。只允许 HTTPS 或 loopback；密钥不会被插件写入磁盘或界面。调用只发送当前用户文本（最长 1600 字符）、合法工具事实（最多 12 条短事实）、有限任务族和完整候选分支（任务、必要/排除条件、动作），不发送来源全文、历史对话或数据库；含疑似凭据或敏感内容的字段会在本地拒绝。

若提供商不能稳定输出要求的 JSON，可将其配置为强制 JSON 模式或换用支持结构化输出的模型；插件对任何不合规输出 fail-closed，不会猜测修正。

### 本机离线语义模型（高级）

本机模式需要 `%LOCALAPPDATA%\DSH-Memory\semantic-v1` 下的 `@huggingface/transformers` 运行库及权重。仓库不附带权重，安装脚本也不会静默下载。模型缺失时智能模式按钮禁用；普通模式不受影响。

当前本机 E5 + NLI 路径主要是离线兼容和实验用途。它适合作为候选提名，不应被当成已经验证的专业条件判断器。

如果同时配置远端决策模型并希望用本机 E5 补足语义候选，可设置 `DSH_SEMANTIC_RECALL=1`（或插件配置 `semanticRecall: true`）；此时 E5 只向决策模型和宿主提名任务族，不直接选择具体动作。未配置本机权重时该通道为空，不影响远端模型对已有候选的判断。

## 数据与隐私

| 数据 | 位置/流向 |
|---|---|
| 项目记忆 SQLite | `%LOCALAPPDATA%\DSH-Memory\recall.sqlite`，只在本地 |
| 本轮参考账 | 内存，最多 128 个会话；单会话保留本轮最近 16 条并报告截断；关闭/重启后不保留 |
| 反馈和来源 | 本地 SQLite；来源含会话标题、会话 ID 和回合指针 |
| API Key | 只从环境变量读取，不写日志或数据库 |
| 远端决策请求 | 只含当前用户文本、合法工具事实、有限任务族及完整候选任务/条件/动作，不含库文件和历史原文 |

不要把 `recall.sqlite`、运行日志或 `.env` 上传到公开仓库。公开源码的测试和发布包不包含任何个人数据库。

## 卸载

先完全退出 DSH。备份记忆库（若以后还要用），再运行：

```powershell
$dsh = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
& $dsh plugin --profile desktop remove dsh-memory
```

然后从 `~\.dsh\profiles\desktop\package.json` 的 `dsh.profile.bundles` 中手动移除 `dsh-memory`。这一步只移除插件，不会删除 `%LOCALAPPDATA%\DSH-Memory\recall.sqlite`。确认不需要后可自行删除该文件或目录。

## 常见问题

**按钮显示模型不可用。** 检查是否配置了决策模型环境变量并重启 DSH；或本机模型文件是否完整。普通模式仍然可用。

**同一个规则没有命中。** 优先看“本次参考”与原文；不要为了提高命中率删掉条件检查。可用更明确的任务描述或补充经验，然后在新会话验证。

**模型超时或鉴权失败。** 该轮不会把本地候选自动升级为确定动作；修正环境变量并重启 DSH 后，智能模式健康状态会重新从未验证开始。

**反馈了却仍出现。**“不相关”只对当前会话生效；“无用”是保留复核的负证据；“已弃用”才是项目范围的暂停。设置按项目保存。

**需要撤销一次错误经验。** 在对话中明确指出并让插件停用/恢复，或者通过 `memory_list` 找 ID 后在对话里要求忘掉；不要在未知情况下直接删除整个数据库。
