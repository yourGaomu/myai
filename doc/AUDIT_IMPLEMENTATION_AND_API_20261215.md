# MyAI 实现、协议与后端逻辑审计

> 审计日期：2026-12-15
> 范围：Go 后端、`mobile/` Android 客户端及文档；排除 `the_baseLIne/`。
> 证据方法：源码对照、协议/类型静态比对、Go 与 TypeScript 已有验证结果，以及一个本机 Relay 慢连接探针。除明确标注的探针外，本文不声称完成真机或公网端到端验证。

## 摘要

- Mobile 与 Go Relay 协议静态比对未发现已证实的消息类型、DTO 字段或资源上传/预览接口不一致。214 个 Mobile 消息类型字面值均可在 Go 协议中找到；Go 侧另有内部消息类型。
- 发现一个可在本机隔离 Relay 重现的高优先级慢写问题：WebSocket JSON 写没有 deadline，慢客户端能使 ACK 写长期阻塞，并持有与 ping 共用的写锁。
- 发现一个启动恢复与冷加载之间的并发一致性问题（静态路径确认，未进行定向运行时复现）：durable outbox 重放可能与会话加载竞争。若 Mongo 读取早于重放写入，内存会话缓存会保留旧快照，后续模型上下文可能缺少已 durable 接受的消息。历史查询层会合并 Mongo 与内存消息，因此不能据此推断 UI 历史也永久缺失。
- Android 原生 Relay 队列达到上限时会静默删除旧消息；未看到对应的 JS resync 通知。该风险来自源码路径，未在真机/APK 上端到端复现。
- 若干功能文档包含与当前实现不符的旧状态，特别是工具权限分类、未知权限处理、插件页面、共享资源提取和图片功能基线。本轮已修正可确认的陈述。

## 后端逻辑发现

### A1. Relay 慢写可长期占用连接处理协程（高）

**状态：本机可复现；不是公网攻击实测。**

`core/remote/relay/registry.go:28-40` 的 `peer.writeJSON` 持有 `writeMu` 并直接调用 `Conn.WriteJSON`，没有设置写 deadline；`writeControl` 也需要同一把锁。`core/remote/relay/server.go:285-303` 设置读 deadline 并定期发送 ping，但 `server.go:322-340` 的唯一读循环在处理每条客户端消息时同步发送 ACK。读 deadline 无法中止已经阻塞的写操作。客户端连接在 WebSocket 升级时不做配对认证（`server.go:262-272`）；旧版空身份 heartbeat 路径仍被接受（`server.go:592-600`），处理后由 `server.go:860-877` 写 ACK。

本机隔离探针发送约 4.19 MiB 的旧版 heartbeat 后不读取 ACK。65 秒后 goroutine dump 显示 ACK goroutine 阻塞于 `peer.writeJSON → Conn.WriteJSON → netFD.Write`，ping goroutine阻塞在同一把 `writeMu` 上。探针正常退出并关闭 Relay。受影响连接会占用 handler/socket；如果发生在已认证 Agent 或 Mobile 转发写入上，也可能延迟相关消息。尚未验证远程网络条件下的可利用性。

### A2. durable outbox 恢复与会话冷加载没有读屏障（高，静态确认）

**状态：生产装配与数据路径已核对；未运行延迟写的定向复现。**

`core/adapter/chat/generation/durable_queue.go:15-49` 在构造队列时读取 pending journal，启动异步 worker 后立即返回。`core/App.go:864-911` 随后构造 ChatService 并调用 `Bootstrap`，启动路径没有等待队列 flush；`core/service/chat.go:165-179` 的 `Bootstrap` 也没有调用 `FlushPersistence`。

会话 loader 在内存未命中时通过 Store 加载 Mongo 消息并缓存会话快照（`core/application/session/load/service/load_service.go:31-48,57-103`）。Composition 注入 loader 时只有 Session Memory 与 Mongo Store（`core/composition/chat/configuration.go:131-136`），没有 outbox overlay。持久化 writer replay 会写 Mongo 并完成记录（`core/adapter/persistence/outbox/repository/writer.go:31-72`），但不更新或失效 Memory。

因此，若进程在 journal 接受消息后、Mongo 写入前退出，重启时 Bootstrap 的 Mongo 读取先于异步 replay 完成，加载的会话快照会缺少该消息；replay 后续成功也不会刷新已缓存的 Session。模型后续使用的内存会话及相关 token usage/compaction 状态可能落后，用户看得到的历史查询则可从 Mongo 与 Memory 合并读取（`core/application/session/query/service/message_query_service.go:23-35,60-84`）。已存在的恢复测试 `core/composition/chat/outbox_recovery_test.go:88-99` 先 flush 再加载，未覆盖生产启动并发顺序。

建议用可控延迟的 outbox Sink 做最小复现：重启后先触发冷加载，再让 replay 完成，比较同一进程中 Session Snapshot/下一轮模型上下文与 Mongo/历史查询。修复方向应在恢复完成与首次会话加载之间建立屏障，或让 loader 读取并合并 durable pending records，并确保 replay 后缓存可更新。

## Android 原生 Relay 队列发现

### A3. 后台队列溢出时静默丢弃旧消息（中，源码确认）

`mobile/plugins/relay-foreground-service/RelayForegroundService.java:55-56` 将队列限制为 256 条或 8 Mi 字符；已认证连接队列满时，`Connection.offer` 反复删除最旧消息后仍返回成功（`RelayForegroundService.java:179-188`）。消息到达只有在队列之前为空时才发出可用事件（`RelayForegroundService.java:583-595`）；队列溢出/淘汰没有单独的丢失标记或 resync 通知。原生服务仍可保持 `connected`，而 JS 前台恢复时若 `connectionID` 未变，`useRelayConnection.ts:96-107` 会直接跳过重新安装，只 drain 余下队列（`useRelayConnection.ts:243-249`）。

这可能丢失 `assistant_done`、运行完成或权限请求等队列中的旧事件；但本文未验证每种消息的具体可见症状，也未运行真机/APK 复现。应增加可观察的溢出/缺口信号，并在恢复时按会话或请求同步状态。

## API 与协议对照

- Mobile 214 个消息类型字面值均存在于 Go 协议；Go 额外的 `agent_online`、`agent_offline`、`mcp_trust_internal` 用于内部流程。
- DTO 的少量表面字段差异可由响应 wrapper、显式额外字段或兼容扩展解释，未证实为 wire mismatch。
- 配对/授权状态使用 HTTP；业务消息经 `/ws/client`。上传分块、图片预览、关联 ID 与大小限制静态比对一致。
- 这项核对是静态协议审计，不覆盖真机服务生命周期、APK 构建产物或真实网络端到端交互。

## 文档与实现差异（本轮已修订）

| 文档 | 原陈述/遗漏 | 当前实现依据与修订 |
|---|---|---|
| `doc/FEATURE_TOOL_EXECUTION_IMPLEMENTATION.md` | 未知/空权限归一为 `read`；`share_file` 属于 `write`；本地工具表缺项；SharedAsset 仅解析 `share_file` JSON | 未知声明归一为 `unknown` 并拒绝（`core/tool/tool/tool.go:64-73`、`core/application/tool/service/permission_service.go:17-23`）；`share_file` 为 `execute` 且要求显式审批（`core/tool/local/share_file.go:84-90`）；注册表包含 ask_user、attach_image、generate_image 及条件 Knowledge/Memory 搜索（`core/App.go:1292-1322`）；抽取器接受 typed `SharedAsset` 并保留 JSON fallback（`core/adapter/tool/executor/shared_asset_extractor.go:15-46`）。特别是权限分类旧文会错误描述 readonly/Plan 与用户审批边界。 |
| `doc/FEATURE_PLUGIN_IMPLEMENTATION.md` | “Mobile/桌面端管理页面未实现”与后文 Mobile PluginPanel 已接入相矛盾 | 已实现 Android Mobile 刷新、重载、启停；桌面端页面仍未实现（同文第 10 节）。 |
| `doc/FEATURE_SUBAGENT_LIVE_INSPECTION.md` | 把前端入口/详情描述为待实现，称资源适配器仅识别 `share_file` | 当前 Mobile 已接入入口、详情及事件回放；资源提取器支持可信 adapter 的 typed 资源。原清单已标为实现核对项。 |
| `doc/FEATURE_MOBILE_IMAGE_GENERATION_AND_CACHE_PLAN.md` | 现状诊断称只支持 JPEG 且没有生图设置 UI | decoder 支持 JPEG/PNG/GIF/WebP（`mobile/src/utils/assetImagePreview.ts:59-81`），设置页面已存在（`mobile/src/components/settings/ImageModelSettingsSection.tsx:174-193`）；文档已标注为历史基线，持久化缓存继续单独跟踪。 |
| 根 `README.md` | 顶层命令列表未列出 `trust`，平板 App 未登记 | `trust` 已注册为根命令（`core/cmd/trust.go:23-79`）；平板独立位于 `tabilepie/`，使用单独 Android application ID（`tabilepie/README.md:1-3,30`）。README 已补充。 |

平板客户端复用 Relay/Agent 业务流程，不表示其与手机端共享全部源码或 wire 协议完全相同。RAG/Memory/Knowledge 文档抽查未发现可确认的当前差异；`website/` 属于宣传静态站点，不作为应用实现规范。

## 验证记录与限制

- `go test ./core/... ./api/... ./config/... ./utills/... .`：通过；Go 对不存在的 `./api/...`、`./config/...`、`./utills/...` 给出 package warning，`core/...` 与根包通过。
- `go vet ./core/... .`：通过。
- `mobile/` 的 `npm run typecheck`：通过。
- 慢连接探针：本机隔离 Relay，约 4.19 MiB legacy heartbeat、不读取 ACK，65 秒后 goroutine 状态符合预期；探针退出码 0。
- durable queue 并发问题与 Android 原生队列问题：静态路径确认，未做针对性运行时/真机复现。
- 不包含 `the_baseLIne/`、Android 原生服务/APK 实机验证、公网压力或攻击验证，也不代表所有业务流程都完成端到端测试。
