# MyAI 与 Mika 功能差距和开发优先级

> 评估对象：工作区根项目 MyAI（Go 编程 Agent、Relay、Android 客户端）。基准：`the_baseLIne/Mika/Mika/功能清单.md`，包含 20 项能力、规划项和平台/隐私说明。
> 评估方式：本轮静态阅读仓库文档与源码；不运行测试、构建或真机流程。本文的“本轮未发现”表示在检查范围内没有找到足够的实现证据，不代表已证明整个仓库绝对不存在该能力。

## 结论摘要

MyAI 与 Mika 的共同部分主要在 Agent 基础设施：模型接入、工具循环与审批、Plan、异步子代理、Skills/MCP、知识检索和记忆，以及从手机远程使用电脑端 Agent。MyAI 对编程工作流的实现更深，包括工作区操作、变更检查、运行状态和模型路由。

差距最大的部分来自产品定位。Mika 是 Android 个人设备助理，覆盖手机 App 自动化、系统/文件访问、通知、日程触发、电话与语音；MyAI 是电脑端编程 Agent 加远程手机客户端。MyAI 手机端支持用户主动选取本机文件/图片上传，但仓库中没有证据表明 Agent 可以自行浏览手机目录、操作其他 Android App 或读取通知/联系人等系统数据。因此，不能把 Relay、手机客户端、权限审批或远程聊天算作手机自动化。

建议先完成已交付远程 Agent 的可靠性和运行可见性，再增强编程 Agent 的路由、计划恢复与记忆检索。若产品目标确实要扩展为手机助理，应把定时任务、语音、手机自动化作为独立产品阶段，先设计 Android 权限、用户接管和失败恢复，再逐项实现。

## 口径与状态

- **已确认实现**：专题文档或源码直接说明并提供实现路径。
- **部分实现**：已有相邻能力，但 Mika 的完整场景、入口或限制尚未覆盖。
- **本轮未发现**：本轮查阅范围内没有找到可确认实现的证据；不据此断言绝对不存在。
- Mika 自身标注的“部分支持”“依赖配置”“规划中/暂缓”按原边界保留，不把路线图事项算作已交付。
- `the_baseLIne/` 下的 Mika、ZCode、Codex 是独立项目，其实现不计入 MyAI。
- 持久化（Mongo、Redis、SQLite 检查点）不等于用户可操作的备份、导出和恢复功能；远程手机 UI 也不等于原生 Android 设备控制。

## 逐项对照

| # | Mika 能力（Mika 状态） | MyAI 状态 | 实现证据与差距 |
|---|---|---|---|
| 1 | 后台并行任务（Mika [§1](../the_baseLIne/Mika/Mika/功能清单.md#L12-L16)） | **部分实现** | MyAI 有异步子代理、独立 Task/Run、等待与继续、实时事件及历史回放。它适合拆分编程工作；与 Mika 的独立设备任务队列、计划触发和长期运行任务并不完全等同。子任务审批回复通道尚不可用。见 [子代理实现](FEATURE_SUBAGENT_IMPLEMENTATION.md#L741-L777)、[子代理详情与边界](FEATURE_SUBAGENT_LIVE_INSPECTION.md#L7-L9)及[审批限制](FEATURE_SUBAGENT_LIVE_INSPECTION.md#L45-L51)。 |
| 2 | Android App 自动化、屏幕理解与操作（部分支持/机型依赖；Mika [§2](../the_baseLIne/Mika/Mika/功能清单.md#L18-L22)） | **本轮未发现实现** | MyAI Android 客户端是 Agent 的远程控制端；架构文档列出的职责是聊天、会话、Plan、审批和文件查看，没有其他 App 的无障碍树读取、点击/输入或屏幕任务执行路径。见[产品架构定位](PROJECT_ARCHITECTURE_GUIDE.md#L13-L21)。 |
| 3 | 手机数据与系统控制（Mika [§3](../the_baseLIne/Mika/Mika/功能清单.md#L24-L28)） | **部分实现（仅用户选取上传）；其余本轮未发现** | Mobile 可通过 Android 文件选择器选取文件/图片并上传到 Agent；本轮未发现 Agent 可自行浏览手机授权目录、读取通知/联系人或控制系统的能力。MyAI 的 workspace 文件工具针对电脑工作区，不能当作手机本机文件访问。见[手机附件菜单](../mobile/src/components/chat/Composer.tsx#L75-L103)、[架构边界](PROJECT_ARCHITECTURE_GUIDE.md#L13-L21)和[本地工具注册](../core/App.go#L1292-L1323)。 |
| 4 | 网页检索、抓取与内置浏览器（Mika [§4](../the_baseLIne/Mika/Mika/功能清单.md#L30-L34)） | **部分实现** | Agent 可通过 MCP 扩展外部工具；本轮没有确认内置网页搜索、交互式浏览器或网页条件监控实现。MCP 接入不是自带浏览器功能。Mika 的网页监控也依赖其只读沙箱与定时触发，不能把它的路线图能力算作现状。 |
| 5 | Linux 沙箱、工作区文件与终端（Mika [§5](../the_baseLIne/Mika/Mika/功能清单.md#L36-L45)） | **部分实现；本机 Shell 隔离需区分** | MyAI 提供工作区列举/读写/搜索、Shell、共享文件、工作区历史变更查看与恢复入口；工具调用经过权限、Hook 和 Plan 门禁。文件工具检查 workspace 路径，但本机 Shell 不是 OS 级隔离，危险命令策略也不是沙箱保证；OpenSandbox 才提供隔离执行环境。其目标是电脑工作区，不提供 Mika 所述 arm64 手机 Linux 沙箱、手机授权目录读写或手机终端。见[本地工具表](../core/App.go#L1292-L1323)、[工具权限与审批](FEATURE_TOOL_EXECUTION_IMPLEMENTATION.md#L306-L351)、[Shell 隔离边界](../core/tool/local/shell.go#L64-L65)和[本机执行器范围](../core/adapter/execution/local/executor.go#L114-L161)。 |
| 6 | 图片、视频、音频与多模态生成（Mika [§6](../the_baseLIne/Mika/Mika/功能清单.md#L47-L51)） | **部分实现** | 支持图片附件/预览、视觉模型请求路径和独立生图模型配置；`generate_image` 已注册。视频能力仅有声明，视频传输尚未接入，PDF 也不作为模型附件传输；本轮未发现与 Mika 对应的音频生成、转写和视频抽帧管线。见[工具注册](../core/App.go#L1306-L1313)、[生图设置](../mobile/src/components/settings/ImageModelSettingsSection.tsx#L169-L193)、[手机端视频/PDF 状态](../mobile/src/components/settings/SettingsPanel.tsx#L301-L306)、[路由能力限制](FEATURE_MODEL_ROUTING_DESIGN.md#L3-L7)。 |
| 7 | 任务安全、确认与用户接管（Mika [§7](../the_baseLIne/Mika/Mika/功能清单.md#L53-L57)） | **部分实现** | 工具权限、只读/询问/完整权限模式、手机审批回传、Plan 执行门禁和 Hook 已实现。这覆盖电脑 Agent 的工具执行安全，不等于对拨号、付款、系统设置或其他手机操作提供 Mika 式安全卡与接管流程。见[权限矩阵](FEATURE_TOOL_EXECUTION_IMPLEMENTATION.md#L306-L351)。 |
| 8 | 定时、重复与条件任务（Mika [§8](../the_baseLIne/Mika/Mika/功能清单.md#L61-L65)） | **本轮未发现实现** | MyAI 的子代理调度器负责接收并运行异步 Task（工作进程和队列），不是面向用户的 cron/提醒/网页条件任务功能。Mika 自己也说明其时效受 Android 闹钟、后台限制等条件约束，登录态 App 监控仍是规划项。MyAI 后续如做此能力需单独建立持久化调度、时区、重试、取消和执行授权模型。见[子代理队列调度器](../core/adapter/subagent/local/scheduler.go#L28-L85)。 |
| 9 | 记忆、画像与任务摘要（Mika [§9](../the_baseLIne/Mika/Mika/功能清单.md#L67-L71)） | **部分实现，已有项目知识检索** | MyAI 有作用域 AI 记忆、运行后提取候选、人工审核、版本管理、Dream 审核及生成前检索；另有独立 RAG 知识库。尚无夜间/闲置 Dream、自动 supersede 和记忆向量检索。Mika 的画像和手机任务摘要不应据此视为覆盖。见[AI Memory 状态](FEATURE_AI_MEMORY_IMPLEMENTATION.md#L16-L29)和[RAG 对话接入](FEATURE_RAG_RETRIEVAL_IMPLEMENTATION.md#L3-L6)。 |
| 10 | 技能、示范教学与经验回放（Mika [§10](../the_baseLIne/Mika/Mika/功能清单.md#L73-L77)） | **部分实现** | MyAI 有 Skill 安装/管理、MCP 工具、Hooks 和子代理定义；没有发现手机上示范 App 操作、经确认生成路线并自动回放的功能。技能脚本/手机操作回放不是同一能力。见[插件/扩展能力边界](FEATURE_PLUGIN_IMPLEMENTATION.md#L9-L28)。 |
| 11 | 小应用与常用任务模板（Mika [§11](../the_baseLIne/Mika/Mika/功能清单.md#L79-L83)） | **本轮未发现实现** | 本轮未发现 MyAI 对话生成带独立数据和界面的小应用、桌面胶囊入口或可填字段任务模板的产品能力。工作区内生成普通代码/文件不等同于小应用容器。 |
| 12 | 语音输入、朗读与实时语音（Mika [§12](../the_baseLIne/Mika/Mika/功能清单.md#L87-L91)） | **本轮未发现实现** | 本轮查阅的 Android 客户端结构与协议中没有确认的语音输入、TTS 自动朗读或实时语音会话链路。模型协议支持不自动代表具备语音产品功能。Android Manifest 未声明录音权限；这是静态边界线索，不代替对所有运行时能力的证明。见[Android 权限与服务声明](../mobile/android/app/src/main/AndroidManifest.xml#L2-L10)。 |
| 13 | 应用内语音通话、AI 接打电话（Mika [§13](../the_baseLIne/Mika/Mika/功能清单.md#L93-L97)） | **本轮未发现实现** | 未发现 Android 电话状态、通话音频路由、自动接听/拨号、转写摘要或跟进草稿等功能；Manifest 未声明电话权限。见[Android 权限与服务声明](../mobile/android/app/src/main/AndroidManifest.xml#L2-L10)。 |
| 14 | 通知读取与主动学习（Mika [§14](../the_baseLIne/Mika/Mika/功能清单.md#L99-L103)） | **本轮未发现实现** | Android Relay 前台服务通知用于维持网络连接，不是读取其他应用通知或从通知中提取待办。Manifest 声明的 `POST_NOTIFICATIONS` 用于本 App 通知；本轮未发现通知监听服务、内容筛选、话题归纳及通知问答能力。见[Android 权限与服务声明](../mobile/android/app/src/main/AndroidManifest.xml#L2-L10)和[Relay 前台服务](../mobile/android/app/src/main/AndroidManifest.xml#L25-L26)。 |
| 15 | 微信、Telegram、Discord、Slack 与飞书渠道（Mika [§15](../the_baseLIne/Mika/Mika/功能清单.md#L105-L109)） | **部分实现，渠道范围不同** | MyAI 提供手机 Relay，并有 OneBot v11 QQ 机器人命令与工具接入；本轮未发现 Mika 列出的微信、Telegram、Discord、Slack、飞书连接器实现。Relay 远程聊天与第三方消息渠道也应区分。见[OneBot 命令](../core/cmd/onebot.go#L28-L72)。 |
| 16 | 多模型服务商与模型组（Mika [§16](../the_baseLIne/Mika/Mika/功能清单.md#L113-L117)） | **部分实现，路由较丰富但未完全闭环** | MyAI 支持 OpenAI Chat Completions、Anthropic、Gemini、Mistral、Ollama 等协议，以及条件模型路由、Planner/Executor 角色、顺序备用和意图规则。当前路由原因尚未完整成为聊天时间线事件；视频/PDF 不支持入载荷，角色模型不可用时恢复提示仍需完善。见[模型协议](FEATURE_MODEL_GENERATION_IMPLEMENTATION.md#L142-L152)与[路由状态和限制](FEATURE_MODEL_ROUTING_DESIGN.md#L3-L7)。 |
| 17 | 电脑 CLI/Skill、MCP 与远程网关（Mika [§17](../the_baseLIne/Mika/Mika/功能清单.md#L119-L123)） | **部分实现** | MyAI 有 Agent/Chat/Relay/Skill/Trust CLI、MCP 客户端和手机 Relay；用户可从手机操作电脑 Agent。尚不能据此推断 MyAI 提供 Mika 手机任务的 MCP Server/Skill，也没有确认与 Mika 相同的 USB ADB/自托管手机网关能力。见[架构职责](PROJECT_ARCHITECTURE_GUIDE.md#L13-L21)、[MCP 插件运行方式](FEATURE_PLUGIN_IMPLEMENTATION.md#L9-L20)及[工具注册](../core/App.go#L1327-L1345)。 |
| 18 | 插件扩展（Mika [§18](../the_baseLIne/Mika/Mika/功能清单.md#L125-L129)） | **部分实现** | MyAI 扫描并加载本地插件目录，支持 MCP stdio 进程、启停和重载，Mobile 管理页已接入。尚无在线市场、签名验证、自动更新、统一 Skill/Hook/子代理打包或插件级沙箱。见[插件已实现与未实现范围](FEATURE_PLUGIN_IMPLEMENTATION.md#L9-L28)。 |
| 19 | 运行记录、导出、诊断与备份（Mika [§19](../the_baseLIne/Mika/Mika/功能清单.md#L131-L135)） | **部分实现** | MyAI 有 AgentRun 状态/事件、子代理过程回放、持久化会话及工作区变更历史，但本轮未发现面向用户的一站式对话报告导出、诊断包和可恢复应用备份流程。Android Manifest 的 `allowBackup=true` 表示系统备份机制允许参与，不等于应用内 ZIP 管理、可选导出范围或 MyAI 自有恢复界面。见[运行记录架构](PROJECT_ARCHITECTURE_GUIDE.md#L15-L21)、[子代理回放机制](FEATURE_SUBAGENT_LIVE_INSPECTION.md#L85-L111)及[Android 应用声明](../mobile/android/app/src/main/AndroidManifest.xml#L18-L18)。 |
| 20 | 浏览体验、文件共享及设置页面（Mika [§20](../the_baseLIne/Mika/Mika/功能清单.md#L137-L141)） | **部分实现** | MyAI Mobile 有设置、文件预览、工作区变更、知识/记忆、插件及子代理页面；支持 Agent 分享工作区资源。未发现 Mika 式系统级悬浮胶囊、站内浏览器或从其他 App 分享屏幕/手机文件直接派发任务等完整手机体验。见[架构职责](PROJECT_ARCHITECTURE_GUIDE.md#L13-L21)、[客户端管理页面审计](AUDIT_IMPLEMENTATION_AND_API_20261215.md#L56-L59)。 |

## 平台与隐私边界

MyAI 的核心逻辑运行在 Go Agent 进程，手机是 Relay 客户端；会话、模型调用、工具执行和工作区文件都由电脑端 Agent 提供。手机聊天输入框也明确标注“在电脑上执行”，附件入口区分本机上传、电脑工作区文件和知识/记忆引用。Mika 则以 Android App 为中心，依赖无障碍、通知、文件夹、悬浮窗、电话等设备权限。两者可比较 Agent、模型、记忆和远程控制的基础能力，但设备权限和运行位置不同，不能仅按名称或 UI 相似度判定等价。见[MyAI 架构说明](PROJECT_ARCHITECTURE_GUIDE.md#L13-L28)及[手机端任务输入](../mobile/src/components/chat/Composer.tsx#L69-L103)。

MyAI 将用户内容发送给用户配置的模型服务商；访问电脑文件和执行命令的风险由工作区边界、权限模式和审批共同决定。手机 Relay 队列存在静默淘汰旧消息的静态风险，另有 outbox 恢复与会话冷加载竞态；Relay 慢写阻塞有本机隔离探针复现。它们是已交付能力的可靠性风险，不属于 Mika 功能差异。以上发现来自仓库审计记录（2026-12-15），本轮未重跑探针或端到端验证。见[审计摘要与证据等级](AUDIT_IMPLEMENTATION_AND_API_20261215.md#L3-L12)。

Mika 清单另外提示：它自己的 ZIP 备份不加密，部分本地明文数据、模型供应商处理和 Android 授权需要用户评估；路线图中的监控增强、网页经验回放和其他暂缓项并非已完成能力。这里将这些条件保留为基准限制，不把 Mika 路线图当成 MyAI 的待办事实。见[Mika 规划与隐私说明](../the_baseLIne/Mika/Mika/功能清单.md#L143-L166)。

## 后续开发优先级

优先级依据：现有功能影响范围、对 MyAI 编程 Agent 定位的直接价值、与其他工作依赖关系。P0 是先处理当前审计发现的可靠性风险；P1/P2 延续 MyAI 已有定位；P3 才是扩展为手机个人助理的高成本路线。

| 优先级 | 阶段与工作 | 价值 / 依赖 | 完成标志建议 |
|---|---|---|---|
| **P0** | 处理 Relay 慢写阻塞、Android 原生队列溢出无缺口通知、outbox 恢复与冷加载竞态 | 直接影响远程聊天事件、权限请求和已保存会话上下文；先保障当前功能可靠性。缺陷状态以审计记录为准，不等同于本轮复现。 | 写入超时可释放处理协程；队列丢失能触发明确重同步；首次会话加载等待恢复完成或合并 pending records；补充针对性复现和端到端验证。 |
| **P1** | 完成 AgentRun/子代理的可观测性、错误恢复与资源续期；补齐异步审批/任务控制的产品闭环 | 已有子代理详情、事件回放，但审批不可回复、资源链接有时效、事件存储失败可能造成过程缺口。改善并行编程任务体验。 | 任务可以从 Mobile 查看、取消/继续/批准；断线后过程可恢复；资源过期状态和续期路径明确。先按现有协议和用户体验边界拆解。 |
| **P1（若清单要求沙箱级隔离）** | 对本机 Shell 增加真实隔离执行，或将默认执行切换到 OpenSandbox | 目前 workspace 路径边界保护文件工具，但本机命令可访问 workspace 外资源；命令黑名单不是 OS 隔离。执行器接口和 OpenSandbox 适配可作为依赖入口。 | 明确默认执行环境与回退策略；对工作区外读写、网络、子进程和资源限制做可验证的隔离策略，并在 UI 中准确标注本机执行与沙箱执行。 |
| **P1** | 完善模型路由记录和计划暂停恢复；补足记忆检索的自动化缺口 | 使用已有模型组/Planner/Executor 和 AI Memory，不需要先引入手机系统控制；路由理由与恢复按钮提高可解释性，Dream 调度和向量检索提高长期复用。 | 时间线可解释本轮选模/切换；Executor 不可用时提供清晰恢复动作；记忆检索边界、Dream 调度、自动 supersede 与向量检索分别定义验收指标。 |
| **P2** | 强化知识库增量同步、容量淘汰和可诊断性 | MyAI 已有 RAG 和本地优先检索；文档列出 LRU/容量淘汰、远程关键词等缺口。对大型代码库和长期使用有直接价值。 | 设定容量上限及恢复行为；保留检索来源与降级诊断；按实际检索质量评估增量策略，而非仅增加存储通道。 |
| **P2** | 补上用户可控的导出、备份与恢复方案 | 现有数据库和历史检查点不是完整的用户备份。开发前需要明确凭据加密、恢复冲突处理和跨版本策略。 | 提供可预览的导出范围、秘密数据处理、版本兼容校验和可验证恢复流程；避免把历史文件快照冒充完整配置备份。 |
| **P3（产品方向决策后）** | 增加日程/定时任务与主动通知 | 能覆盖 Mika 的部分提醒/后台任务差距，但需要持久调度、时区/DST、离线与重试策略、重复执行保护、通知授权、取消和任务来源权限。 | 从低风险一次性提醒开始；具备查看、编辑、暂停、取消、触发记录和失败恢复，再考虑网页条件任务。 |
| **P3（产品方向决策后）** | 增加 Android App 自动化与手机文件/通知访问 | 与 MyAI 现有电脑 Agent 架构差异最大；涉及 Accessibility/SAF/Notification 等原生权限、屏幕隐私、设备兼容、执行确认和误操作补偿。投入显著高于补齐现有 Agent。 | 先做只读屏幕理解/用户选定目录访问原型；每项权限单独启用、任务显示动作预览、可中止并记录结果；之后再评估写操作。不要直接复用电脑端 `Full` 权限语义。 |
| **P3（后续专项）** | 评估语音/电话、多渠道和小应用 | 需要语音服务、电话系统能力或额外渠道运维，且不是 MyAI 当前编程 Agent 主路径。 | 先明确目标场景和数据流，再按语音输入、TTS、消息渠道分步评估；电话自动接听与系统写操作最后考虑。插件市场/签名/沙箱也应先于开放第三方脚本生态。 |

### 建议顺序

1. 先收敛 P0 可靠性风险，并将其标记为单独的修复任务。
2. 再完成 P1 子代理、路由恢复和记忆检索闭环，巩固 MyAI 当前产品定位。
3. 将备份/恢复与 RAG 容量纳入 P2，避免用户数据安全与规模增长成为后续阻塞。
4. 由产品目标决定是否进入 P3 手机助理路线；如果进入，从定时提醒、只读设备能力和语音输入等可控切片开始。

## 审阅范围和限制

- 只做静态源码与文档审阅，没有运行测试、构建、设备安装或 Android 真机验证。
- 仓库中的 [实现/API 审计](AUDIT_IMPLEMENTATION_AND_API_20261215.md)日期为 2026-12-15；本文引用其作为仓库内审计记录，不声称是本轮重新验证。
- “本轮未发现”不等于绝对不存在；如某项需要进入开发承诺，应先定位对应代码路径并验证入口、权限和运行条件。
- Mika 基准以其功能清单现有描述为准，Mika 的独立代码并未作为 MyAI 实现证据。
