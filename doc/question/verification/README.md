# 2026 年 12 月 15 日离线诊断与修复回归

从 MyAI 仓库根目录执行。Go 使用 `-overlay` 把这些 `.go.txt` 文件作为额外的测试文件编译，业务源码目录没有新增测试文件。使用当前仓库的 Go 模块、Node.js、任一前端已安装的 TypeScript、Python 3 和 Java 17。所有数据来自临时文件、替代服务或合成事件。

**第一部分脚本记录修复前缺陷的复现方法；这些历史诊断不再是当前工作区的验收命令。** 修复后的验证应运行生产包测试、手机和平板测试，以及下面的离线队列和客户端回归。

```powershell
go test '-overlay=doc/question/verification/overlay.json' '-count=1' '-timeout=35s' -run '^TestReview' -v ./core/composition/chat ./core/adapter/chat/pendinginput ./core/application/agentrun/service ./core/application/chat/generation/service ./core/service
node doc/question/verification/clients.cjs
python doc/question/verification/native_queue.py
python doc/question/verification/protocol_names.py
```

| 检查 | 对应 [问题记录](../2026-12-15-agentrun-review.md) | 本次实测 |
| --- | --- | --- |
| `TestReviewReplayAfterBootstrap` | A2 | 两组历史均有 4 条。先加载的组下一轮模型收不到上一轮回答，先回放的对照组可收到。 |
| `TestReviewFinishSplitWrite`、`TestReviewConcurrentFinish` | AR01 | 写入失败后恢复出现 `completed`、`failed` 两个终态。并发结束也出现两条终态，先后次序可能不同。 |
| `TestReviewSharedStoreRecovery` | AR02 历史诊断 | 修复前 B 的全局恢复会把 A 的活跃 Run 标成 `failed`；该脚本保留作缺陷复现，不作为当前验收。 |
| `TestReviewBackgroundMultipleRuns` | AR03 | 三次开始只得到一次后台完成通知。用生产回调模拟阶段顺序，没有调用在线模型。 |
| `TestReviewRequeueAfterRefill` | AR06 | 回退返回队列已满，旧 ID 在等待与已领取集合中均不存在。 |
| `TestReviewPanicRunStatus` | AR07 | 调用方捕获异常，仓库状态 `succeeded`，事件 `completed`。 |
| `TestReviewProgressSnapshot` | AR08 | 运行摘要 0/3，进度事件 2/3。 |
| `clients.cjs` | AR03、AR04、AR05、AR09、AR10 | 客户端脚本已更新为正确行为断言：逐 Run 收尾、自动规划交接、失败快照恢复、按 ID 协调旧运行、标题不充当模型名。 |
| `TestCommandServiceRecoveryOnlyFinalizesOwnedRuns`、`TestListRunningScopesRecoveryToOwner`、`TestPersistentAgentRunOwnerIDIsStablePerJournal` | AR02 修复回归 | 只恢复当前 owner 的 Run；Mongo 查询按 `owner_id` 限定；同 journal 重启使用同一 owner，不同 journal 使用不同 owner。未连接真实 Mongo。 |
| `protocol_names.py` | 协议静态比对 | 两端均有 214 个消息类型。用正则提取非嵌套对象和 Go 结构体共 207 对同名声明，输出字段名不同的四对供人工核对。 |
| `native_queue.py` | A3 | 从两份原生代码各取出真实队列方法及其常量，单独放入 JVM 执行。两端 257 次返回成功，剩 256 条，首条完成消息消失。 |

修复前的常规检查曾运行下列 7 个包。当前全量 Go 测试与 vet 的结果记录在问题清单的修复状态章节。

```powershell
go test '-count=1' '-timeout=120s' ./core/application/agentrun/service ./core/application/chat/generation/service ./core/application/chat/plan/service ./core/composition/chat ./core/adapter/chat/pendinginput ./core/remote/protocol ./core/service
```

## 修复后回归

```powershell
go test '-count=1' '-timeout=180s' ./core ./core/application/agentrun/service ./core/application/chat/generation/service ./core/application/chat/plan/service ./core/composition/chat ./core/adapter/chat/pendinginput ./core/adapter/persistence/mongo/agentrun/mapper ./core/adapter/persistence/mongo/agentrun/repository ./core/remote/agent ./core/remote/protocol ./core/service

Set-Location mobile
npm run typecheck
node --test scripts/*.test.cjs

Set-Location ..\tabilepie
npm run typecheck
npm test
```

`clients.cjs` 和 `native_queue.py` 分别执行手机／平板运行状态恢复及真实 Java 队列方法的离线回归。后者确认队列满时拒绝新帧且保留最早待交付帧。
