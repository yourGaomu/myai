# MyAI 审计复核与 AgentRun 问题清单

2026 年 12 月 15 日 · MyAI `6474623` 及本地工作区 `tabilepie/` · 复核与修复状态

复核对象为[原审计](../AUDIT_IMPLEMENTATION_AND_API_20261215.md)。下文先记录修复前的复现依据；本地工作区随后已落地多项修复，并新增回归测试。A2 曾通过有对照组的冷启动测试复现，A3 曾直接运行两端原生队列方法。另列 10 项 AgentRun 及关联链路问题，编号 AR01–AR10。未把进程故障、消息丢失等模拟条件当作生产事故。

## 当前修复状态

| 编号 | 状态 | 实现与边界 |
| --- | --- | --- |
| A1 | 已修复 | Relay 与 Agent 的通用 WebSocket JSON 写增加 5 秒写期限；尚未做公网慢连接压力测试。 |
| A2 | 已修复 | `ChatService.Bootstrap` 在加载首个会话快照前等待持久化队列回放；有真实临时 SQLite 的冷启动回归。 |
| A3 | 已修复 | 原生队列满时不再淘汰已接收消息，而是拒绝并进入重连／同步路径；手机和平板 Java 队列检查已通过。 |
| AR01 | 已修复 | 运行终态与终态事件由仓储一次提交；Mongo 通过运行文档原子更新内嵌终态事件，通知仅在首次提交时发出。未做真实 Mongo 并发故障测试。 |
| AR02 | 已修复（本地回归） | 每个运行记录保存稳定 OwnerID；启动恢复按当前持久化 journal 的 OwnerID 过滤。不同 workspace/journal 共用 Mongo 时不会互相收尾。同一 journal 的第二个实例仍会被 journal 独占锁拒绝。旧版没有 OwnerID 的运行不会自动恢复，因为无法安全判断归属；真实 Mongo 双实例尚未实测。 |
| AR03 | 已修复 | 每个 Run 终结时单独发 `run_completed`，整轮 `completed` 保持独立。 |
| AR04 | 已修复 | 自动规划执行使用独立原因标记，客户端只把真正结束的阶段作为整轮完成。 |
| AR05 | 已修复 | 手机和平板可从失败、暂停、取消的持久快照结束流式消息。 |
| AR06 | 已修复 | 回退先完成冲突与容量检查，成功后才移除 in-flight 记录；已有队列回归覆盖满队列后重试。 |
| AR07 | 已修复 | 生成和计划执行 panic 均以失败终态收尾；计划路径同时把当前步骤及计划标成失败，避免 UI／存储仍显示运行中。两条路径都有回归测试。 |
| AR08 | 已修复 | 快照查询以最新计划进度事件补齐运行步数；有服务层回归测试。 |
| AR09 | 已修复 | 列表查询可按会话补查客户端仍认为运行中的精确 ID；找到则回写终态，确认不存在则标成不可恢复的失败并结束对应的悬挂回复，未请求的实时 Run 继续保留。手机和平板均有 reducer 和消息收尾回归。 |
| AR10 | 已修复 | 移除把 Run 标题映射成模型名的逻辑。 |

## 1. 原审计复核

| 编号 | 本次结论 | 适用范围 |
| --- | --- | --- |
| A1 | 成立。通用 JSON 写缺少写超时，普通写和控制帧竞争同一写锁。 | 源码复核。原审计的阻塞时长来自原作者的本机测试，本次没有独立测量。部分专用通道已有超时。 |
| A2 | 成立。先加载会话再回放，历史查询已有上一轮消息，下一轮模型输入仍缺少旧回答。 | 临时 SQLite 文件、真实队列、真实 Bootstrap 与业务装配，使用可控执行器、替代仓库、缓存和模型。未连生产 Mongo 或 Redis。 |
| A3 | 成立。已认证原生连接的待交付队列会淘汰旧消息，调用方仍收到成功。 | 手机、平板各自提取现有 Java 方法后在本机 JVM 复现。没有覆盖 Android 服务完整生命周期。 |

### A1　通用写入可能阻塞

[registry.go](../../core/remote/relay/registry.go#L28) 的 `writeJSON` 与 `writeControl` 共用互斥锁。[server.go](../../core/remote/relay/server.go#L285) 的读超时和定时 ping 不能保证已经开始的 JSON 写及时结束。消息处理循环在 [server.go 第 386 行](../../core/remote/relay/server.go#L386) 同步回执。这里能确认连接可能被阻塞，无法据此确定实际发生频率或整个服务都会停顿。

[普通转发](../../core/remote/relay/auth_service.go#L168)和 [Agent 发包](../../core/remote/agent/agent.go#L807)同样要区分通用写入和有单独期限的图片预览、MCP 详情等路径。后续验收应包含普通回复、运行事件、客户端断开和写失败后的资源释放，保证慢连接不拖住其他会话。

### A2　历史已恢复，模型仍读到旧会话

[生产队列装配](../../core/app_outbox.go#L59)把恢复工作交给线程池。[队列构造](../../core/adapter/chat/generation/durable_queue.go#L15)提交任务即可返回，[启动入口](../../core/App.go#L865)随后调用 `Bootstrap`。[启动恢复](../../core/application/session/bootstrap/service/bootstrap_service.go#L27)在当前会话 ID 命中时执行冷加载。[加载器](../../core/application/session/load/service/load_service.go#L31)优先返回内存快照，[回放写入](../../core/adapter/persistence/outbox/repository/writer.go#L31)未替换该快照。[历史查询](../../core/application/session/query/service/message_query_service.go#L23)合并两处数据，[模型循环取快照](../../core/application/chat/generation/service/turn_context.go#L67)仍走内存。

同一条包含工具调用的测试会话，两组都先写入 SQLite，再关闭并重新打开文件。差别仅在于何时允许队列回放。模型替身在真正收到下一轮请求时检查新输入及上一轮回答。

| 调度顺序 | 已接收记录 | 回放后仓库 | 再次加载后内存消息数 | 历史查询 | 模型收到新输入 | 模型收到旧回答 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| 先 Bootstrap，后回放 | 4 | 4 | 1 | 4 | 是 | 否 |
| 先回放，后 Bootstrap | 4 | 4 | 5 | 4 | 是 | 是 |

内存计数包含系统消息。原有[恢复用例](../../core/composition/chat/outbox_recovery_test.go#L88)先 Flush 再加载，因此不会覆盖第一行。建议按会话给首次加载设置恢复屏障，或在装载时合并待回放记录并按稳定 ID 去重。验收时还要覆盖部分回放、重复重启、回放失败和并发新输入。工具副作用不能因恢复而重做。用量及压缩状态需要另行回归，本次没有测出具体数值偏差。

### A3　Android 待交付消息丢失

[手机端](../../mobile/plugins/relay-foreground-service/RelayForegroundService.java#L179)和[平板端](../../tabilepie/plugins/relay-foreground-service/RelayForegroundService.java#L179)的 `Connection.offer` 逻辑一致。分别将一条模拟完成通知和 256 条更新放入已认证队列，两端 257 次调用均返回成功，剩余 256 条，最早的完成通知消失。容量还受 `8 × 1024 × 1024` 个 Java 字符限制。

需区分两层队列。[网络回调等待主线程](../../mobile/plugins/relay-foreground-service/RelayForegroundService.java#L766)超限已有 `postLoss`。本次发现针对主线程交付给 JS 前的已认证队列。此处[仅在从空变为非空时通知](../../mobile/plugins/relay-foreground-service/RelayForegroundService.java#L588)，同连接恢复时 [install 跳过重复连接](../../mobile/src/hooks/useRelayConnection.ts#L97)，[前台恢复](../../mobile/src/hooks/useRelayConnection.ts#L243)没有针对淘汰的独立补偿。Web 不经过这段 Java 代码。

验收时应让两端原生服务在退后台后触发容量与字符限制，再检查恢复标记、运行快照、历史、待审批和待回答问题。验证补偿不会重复执行工具，也不会把其他会话的请求结算掉。

## 2. 协议及原文修订核对

- 对 `core/remote/protocol` 下所有非测试 Go 文件中的 `MessageType` 字面量去重，得到 217 项。`mobile` 和 `tabilepie` 的 `src/protocol.ts` 此时内容一致，各 214 项均在 Go 集合中。仅 Go 有 `agent_online`、`agent_offline`、`mcp_trust_internal`。只统计 `message.go` 会漏掉拆分文件中的上传、预览与 MCP 类型。
- 用[字段名检查脚本](verification/protocol_names.py)比对 207 对能直接提取字段的同名对象，203 对字段名一致。余下四对均有解释。`ErrorPayload` 的三个附加字段由 [Go 错误响应包装](../../core/remote/agent/dispatch.go#L161)提供。`SessionHistoryPayload` 与 `SessionHistoryMetaPayload` 的 TS 声明缺少可选字段 `include_intent_traces`，实际[发送函数](../../mobile/src/hooks/useSessionHistorySync.ts#L112)会显式补上，建议同步类型声明。`SubagentTaskResultPayload` 的 `timed_out` 在 TS 中可选，Go 的[独立等待响应](../../core/remote/agent/subagent_handlers.go#L168)携带该信息。此处比较字段名，未对嵌套类型、必填性和每个值域作全量证明。
- 抽查 [Go 运行及后台事件](../../core/remote/protocol/message.go#L406)与 [TypeScript](../../mobile/src/protocol.ts#L447)的运行 ID、父子关系、事件、消息关联、步数与列表字段，没有发现能直接证明不兼容的差异。Go `omitempty`、客户端可选字段和字符串枚举范围仍需场景验证。消息名集合相同不能证明事件先后顺序、完整性和业务语义一致。
- [上传接口](../../core/remote/protocol/asset_upload.go#L12)与[上传客户端](../../mobile/src/utils/assetUpload.ts#L11)均为 256 KiB 分块、50 MiB 文件上限。[图片预览](../../core/remote/protocol/asset_image_preview.go#L15)和[客户端解码](../../mobile/src/utils/assetImagePreview.ts#L7)的图像上限均为 2 MiB、单边 2048。`[]byte` 的 JSON Base64 表达与客户端字符串对应。文件大小、缩略图大小和信封大小是不同指标。
- 抽查原审计列出的文档修订，源码能支持[未知权限拒绝](../../core/application/tool/service/permission_service.go#L17)、[共享文件要求显式确认](../../core/tool/local/share_file.go#L84)、[结构化资源与兼容读取](../../core/adapter/tool/executor/shared_asset_extractor.go#L15)、[插件与生图设置](../../mobile/src/components/settings/SettingsPanel.tsx)、[子代理查看](../../mobile/src/screens/MobileAppScreen.tsx#L1875)、[工具注册](../../core/App.go#L1292)和 [trust 命令](../../core/cmd/trust.go#L23)。这些抽查不覆盖全部 DTO、所有平台及历史版本。

## 3. AgentRun 和相关链路

以下表格与分节保留修复前的问题证据；当前处置请看文首状态表。优先级是问题刚发现时的评估。复现采用明确的故障条件，各项影响范围见下文。

| 编号 | 优先级 | 问题 | 证据 |
| --- | --- | --- | --- |
| AR01 | 高 | 终态事件与运行记录分两次写，失败或并发会留下互斥结论 | Go 故障注入及并发测试 |
| AR02 | 高，限共享仓库 | 新进程启动时可能把其他仍在运行的任务判为失败 | Go 双服务共享仓库测试，Mongo 查询条件复核 |
| AR03 | 高 | 后台一轮产生多个 Run，结束时只通知最后一个 | Go 回调测试和两端消息回放 |
| AR04 | 高，依赖时序 | 自动规划先完成，前端可能提前结束整个请求 | 两端按指定到达顺序回放 |
| AR05 | 高 | 丢失后台失败通知后，快照无法结束流式消息 | 两端失败快照回放 |
| AR06 | 高 | 队列被重新填满时，失败回退会丢掉原有领取状态 | Go 队列测试 |
| AR07 | 高，限异常退出 | 生成过程 panic 时仍可能记录成功 | Go 生成器异常测试 |
| AR08 | 中 | 计划事件已到第 2 步，运行快照仍显示第 0 步 | Go 查询测试 |
| AR09 | 中，限历史窗口 | 最近 50 条快照覆盖不到的旧运行可能持续显示忙碌 | 两端分页边界回放 |
| AR10 | 中 | 聊天卡片把运行标题当作模型名 | 已连接页面和两端渲染测试 |

### AR01　结束操作可产生两个终态

[CommandService.Finish](../../core/application/agentrun/service/command_service.go#L112) 先读取状态，再追加终态事件，最后单独写运行记录。[Mongo 仓库](../../core/adapter/persistence/mongo/agentrun/repository/repository.go#L39)按 ID 更新；事件序号和事件写入也是单独操作。已有的 `IsTerminal()` 只能挡住已观察到终态的重复调用。

- 故障注入令完成事件成功、最后的 `SaveRun` 失败。查询仍为 `running`，调用恢复后变为 `failed`，事件变成 `[completed, failed]`。
- 让两个 Finish 在写终态事件前相遇，两者都可成功写入，得到两个相互冲突的结束事件。验证的是服务并发语义，未测生产中同一运行的并发结束概率。
- [生成路径](../../core/application/chat/generation/service/task_service.go#L100)在 Finish 出错时只上报错误并跳过 `OnRunCompleted`。聊天回复可以已经成功，而运行记录仍停在 `running`。

**验收**　用带条件的状态迁移确定唯一结束者，终态和终态事件应能原子写入或按同一幂等键补偿。模拟事件写入前后中断、并发结束和重复恢复，每个运行只能有一个权威终态。重复 Finish 不应重复通知业务观察者。

### AR02　启动恢复没有区分运行归属

修复前，[Mongo ListRunning](../../core/adapter/persistence/mongo/agentrun/repository/repository.go#L67)只按 `running` 查询，共用运行仓库的后启动进程可能结束另一实例仍在执行的运行。现在每个 Run 写入稳定的 `OwnerID`；[应用启动](../../core/App.go#L865)先获得本地持久化 journal 独占锁，再按 journal 对应的 OwnerID 调用 [RecoverRunning](../../core/application/agentrun/service/command_service.go#L176)。默认 journal 按 workspace 区分，不同 workspace 即使共用 Mongo 也不会互相恢复；相同 journal 由独占锁避免并发启动。

新增回归覆盖两项：共享内存仓库时恢复 A 不会结束 B；Mongo 查询必须带 `owner_id`；owner 文件在同一 journal 重启后保持稳定，不同 journal 使用不同 ID。尚未以真实 Mongo 双实例执行故障测试。旧版未写入 OwnerID 的运行不会自动恢复，因为无法安全判断它属于哪个仍在线的实例；如需处理这类遗留 `running` 记录，应先通过运行 ID 核实后再单独收尾。更换持久化 journal 路径也会得到新的 owner，需要按迁移流程处理旧 owner 下未终结的运行。

**验收**　已完成代码级所有者隔离与本地回归；后续在双实例 Mongo 环境验证不同 workspace 的并发恢复，以及真实进程退出后原 workspace 重启恢复。终态仍由仓库条件更新保证只提交一次。

### AR03　一次后台计划结束后，多个子运行仍显示进行中

排队的用户请求会通过 [sendMessageLocked](../../core/service/chat.go#L799)进入自动规划路径。[规划和执行](../../core/service/chat.go#L491)各有运行，[每一步](../../core/application/chat/plan/service/execution_service.go#L319)也可有独立运行。它们共享一个后台 `turn_id`。

[后台事件适配](../../core/service/chat_background_events.go#L291)逐个发送 `started`，`OnRunCompleted` 却只覆盖一个 `finishedRun` 变量，整轮结束时才发一条 `completed`。按真实阶段顺序调用生产回调，观察到三个开始通知和唯一一条执行器完成通知。把等价事件送进两个客户端的[后台消息处理](../../mobile/src/hooks/useRemoteMessageHandler.ts#L648)，两端都剩下规划和步骤两个 `running`。即使最后一条消息已显示答复，仍可能保留停止按钮，直至其他快照纠正。[平板忙碌判断](../../tabilepie/src/screens/TabletAppScreen.tsx#L1412)与[手机判断](../../mobile/src/screens/MobileAppScreen.tsx#L1408)都受影响。

**验收**　分别发布每个 Run 的结束和整个 Turn 的结束。最后一次通知应可触发按本轮身份补查。覆盖多个步骤、重试、失败、暂停及断连，无需切换会话就能清掉已结束的忙碌状态。不能把同会话其他仍活跃的任务一起清掉。

### AR04　前台自动规划结束时可能过早结算整轮请求

[生成服务](../../core/application/chat/generation/service/task_service.go#L87)在返回给上层前发布运行完成通知。[自动执行](../../core/service/chat.go#L491)随后才创建执行运行。客户端收到规划完成会查询快照，[恢复逻辑](../../mobile/src/hooks/useRemoteMessageHandler.ts#L491)按 `request_id` 筛掉步骤和内部运行。当快照只含已完成的规划，客户端会将该请求加入 `finishedRequests` 并清理 pending。[后续增量](../../mobile/src/hooks/useChatMessages.ts#L258)随即被忽略。

两端离线顺序为「规划完成 → 仅有规划的快照 → 执行器开始 → 新正文增量」。均复现 `premature=true` 和 `missingDelta=true`。这需要快照恰好落在两阶段之间。最终 `assistant_done` 可能仍能补上全文，现有证据不能推出最终答案永久丢失。

**验收**　显式区分「只规划」和「规划后继续执行」，为一轮请求提供独立的完成依据。分别模拟执行器启动之前与之后收到快照，以及最终帧丢失，检查正文、待审批问题和按钮状态。

### AR05　后台失败或暂停后，流式消息无法靠快照收尾

[后台快照恢复](../../mobile/src/hooks/useRemoteMessageHandler.ts#L504)只处理 `chat + succeeded + 有 message_id 的 answer`。这对标准成功回复有效。模拟开始、部分正文、丢失完成帧，再送达状态为 `failed` 的最终快照，两端 Run 已失败，消息仍为 `streaming`。暂停、无持久答案的成功及后台计划也不满足这段逻辑的筛选条件，后几类仅做了源码核查。

**验收**　按原请求和运行身份分别处理失败、暂停、取消、有无答案和截断。已失败的消息必须停止转圈、保留已有内容并标明失败原因，同时保留其他前台请求。

### AR06　已受理的排队输入在回退时可能消失

[排队入口](../../core/remote/agent/chat_handlers.go#L25)接受用户追加消息后返回 `user_message_queued`。消息先进入[进程内队列](../../core/adapter/chat/pendinginput/queue.go#L68)，模型失败时[尝试重新入队](../../core/service/chat.go#L807)。[RequeueIdentified](../../core/adapter/chat/pendinginput/queue.go#L226)先删掉已领取标记，再检查恢复后的总数是否超过容量。

复现时先领取 1 条用户请求，再排满 8 条新请求，然后让原请求回退。返回队列已满，原请求既不在等待队列，也不在已领取集合里。这里确认丢失的是继续调度所需的队列记录，已经持久化的聊天内容可能仍在。普通用户下一轮在开始处理前也只存在于内存。它与有独立投递仓库的[子代理完成消息](../../core/application/subagent/service/parent_completion.go#L179)需要分别对待。

**验收**　容量和冲突校验通过后再原子移动记录，失败时保留可追踪、可重试状态。对后台任务采用持久受理记录。验证满队列回退和进程重启后，每个已返回排队成功的请求都能找到，或有明确的最终失败回执。

### AR07　异常退出可能记成成功

[TaskService.Generate](../../core/application/chat/generation/service/task_service.go#L89)延迟收尾时，先默认成功，仅在命名返回值 `resultErr` 非空时调整状态。用生成器替身抛出 panic，在测试调用方捕获后，查到 `succeeded` 和 `completed`。这是异常路径，不适用于正常返回的模型错误。[计划执行](../../core/application/chat/plan/service/execution_service.go#L128)也采用类似收尾写法，未单独注入 panic。

**验收**　只有正常完成才记成功。生成器、步骤执行或回调异常时保留原错误，最终记录不能出现成功事件或成功业务通知。

### AR08　事件和快照中的计划步数不一致

[计划事件](../../core/application/chat/plan/service/execution_service.go#L704)携带步数。[Append](../../core/application/agentrun/service/command_service.go#L74)写事件，但没有同步更新 Run 的步数。[查询](../../core/application/agentrun/service/query_service.go#L21)直接组合两者。写入 2/3 的进度，再读快照，事件是 2/3，Run 是 0/3。[客户端初始化快照](../../mobile/src/hooks/useAgentRunState.ts#L196)只排序事件，不按进度事件重建运行摘要。使用会话 `current_plan` 的计划卡不一定受影响。

**验收**　明确运行摘要与进度事件谁是权威值。在最新有效进度为 2/3 时，新设备或重连后也应显示 2/3。重规划改变总步数时，按事件版本处理。

### AR09　最近 50 条之外的旧运行可能长期留在本地

[两端请求](../../mobile/src/hooks/useRemoteRequests.ts#L242)取最近 50 条，[服务端](../../core/adapter/persistence/mongo/agentrun/repository/repository.go#L114)按开始时间截取。[本地合并](../../mobile/src/hooks/useAgentRunState.ts#L174)保留没有出现在返回集合里的 `running`。先在本地放入一条缺失终态的旧运行，再送入 50 条其他已完成快照，旧运行仍然保留。这个选择本身可以保护刚收到的实时事件，但缺少针对旧 ID 的确认途径。风险主要在长时间断线或同一会话产生大量步骤运行时出现。

**验收**　按未决运行 ID 补查，或由服务端另带完整活跃列表和快照水位。不能简单删除本页之外的全部运行。测试旧任务已结束以及新任务在查询途中刚启动两种顺序。

### AR10　模型名位置展示运行标题

[聊天服务](../../core/service/chat.go#L430)设置任务标题，可能是用户输入摘要或 `New chat-时间`。[渲染合并](../../mobile/src/utils/chatRenderItems.ts#L419)将 `run.title` 写入 `turn.model`，[卡片](../../mobile/src/components/chat/AgentTurnCard.tsx#L127)把它放在模型位置。已连接的平板会话中实际看到了类似日期标题。两个客户端使用同一条模拟历史回复也重现了误标。

**验收**　标题与模型分别展示。历史无实际模型时省略模型标签，不能用当前会话选择倒推历史模型。路由组需区分用户选择和该次调用的实际成员。

## 4. 后续工作

- 对 AR02 补做真实双实例 Mongo 故障测试：不同 workspace 并发共享 Mongo 时互不恢复；进程中断后原 workspace 重启能恢复自己的 Run。
- 进行 Relay 慢连接和 Android 真机后台生命周期测试；本地定向测试不能替代公网或设备环境。
- 平板的其他界面观察见[布局记录](2026-12-15-tablet-layout.md)。

## 5. 验证说明

[验证目录](verification/README.md)保留了修复前的故障诊断脚本和本地修复回归。诊断脚本记录的是修复前现象，不应作为当前工作区的验收命令；修复回归以生产包 Go 测试、两端 reducer 测试和原生队列检查为准。

本轮在当前工作区重新运行了 `go test -count=1 -timeout=300s ./...`、`go vet ./...`、手机／平板 TypeScript 检查、两端前端回归测试，以及离线客户端和 Java 队列检查，均通过。尚未执行公网压力测试、真实 Mongo 多实例故障测试或 Android 真机后台测试。
