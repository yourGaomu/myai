# Mika 怎样在后台替用户办事，MyAI 可以借鉴什么

2026 年 12 月 15 日。阅读了 [Mika 功能清单](../../the_baseLIne/Mika/Mika/功能清单.md)，核对本地 Mika `7e2a24a35` 的任务调度、Android 执行、沙箱、定时和结果交付源码，并与 MyAI `6474623` 对照。以下是源码分析和产品建议，未运行 Mika 真机，也未接入任何设备或外部服务。

## 先看一次真实使用会涉及的三种工作

假设用户说「把上周的报表整理好，跑一遍校验，有问题再问我」。前台可以继续回答其他问题。同时，后台需要负责三类不同的工作。

| 用户看到的行为 | Mika 的实现 | 结束条件 |
| --- | --- | --- |
| 交办后可以离开聊天，回来能看状态、补充、取消 | 前台派发到子会话，Android 的 `TaskService` 持有任务，`TaskCenter` 排队并分配资源。 | 任务执行结束后还要处理结果送达。离开聊天页面不会直接结束任务。 |
| 校验程序跑几分钟，Agent 仍可做别的事 | 沙箱的 `run_command` 可以立即返回 `jobId`，之后查状态、读输出或停止。 | 后台进程归所属任务管理，任务收尾时会尝试停掉仍在运行的程序。 |
| 需要在某个 Android App 里查信息 | 设备端等待可用的手机操作名额，在独立显示区打开目标应用，读取界面并执行下一步，必要时等用户接管。 | 受设备能力、授权、目标应用行为和资源冲突限制。不能假定进程被杀后仍能接着原画面操作。 |

如果用户还说「以后每周一都做」，另由触发器决定何时创建下一次任务。设置一个循环本身不能解决任务去重、程序回收和结果送达。

## 1. 前台如何把事情交出去

前台的 [DeskTaskPort](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/frontdesk/DeskTaskPort.kt#L9)提供派发、查状态、排队位置、追加指令、回答问题、取消和收尾摘要。具体的[派发逻辑](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/frontdesk/DeskToolExecutor.kt#L94)校验用户原话，对近期仍未结束的相同交办去重。

Android 侧的 [AppDeskTaskPort](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/frontdesk/AppDeskTaskPort.kt#L99)为前台交办建立子会话，记住父会话和项目关联，处理附件，然后跟踪运行状态。处在同一项目的会话可以共享工作区。前台任务卡的标识可用于跟进子会话，具体执行仍有自己的运行 ID。直接在普通任务对话中追加消息则有不同路径。

[TaskLaunchOps](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TaskLaunchOps.kt#L65)区分正在进行的任务和下一件事。用户向活跃任务追加说明时可以通过 [SteerCoordinator](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/SteerCoordinator.kt#L30)投递。任务已收尾、无法接受补充时，有可持久化的 [FollowUpQueue](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/FollowUpQueue.kt#L61)承接。核心协议里的 [RunInput](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/run/RunContracts.kt#L53)还区分插话、回答、确认、交回控制权和取消。

**对 MyAI 的意义**　用户说「只检查，不要改」时，需要清楚知道这句话是否已被当前任务接收。若只是排到任务结束后再执行，就可能错过修改前的决定时机。平板输入框应区分「补充当前任务」「排到下一轮」「新任务」，并给出可见的接收结果。

## 2. 任务如何运行，多个任务怎样避免互相抢资源

[TaskService](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TaskService.kt#L76)由 Android 前台服务承载，接收 UI、定时、渠道和 MCP 等入口发来的操作。[TaskCenter.tryStart](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TaskRegistry.kt#L57)在同一处检查去重、会话占用、工作区占用和总并发数。它先把准备中或排队中的运行写入记录，再把任务加入对应集合。

- **会话与工作区都要检查。** 即使属于不同对话，共享同一项目工作区时也会排队。任务结束后 [onEnded](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TaskRegistry.kt#L146)释放资源，选出满足条件的下一项。无冲突的工作可以先启动，与队首竞争同一资源的后续任务不能插队。
- **任务总数和设备操作名额独立。** [ParallelCapability](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/ParallelCapability.kt#L13)将总任务数设为普通设备 4、低内存设备 2。手机操作在 Android 14 及以上且内存条件满足时默认 2 个名额，可设 1–3。低内存或低于该版本时限制为 1 个。操作手机本身还有 Android 12 的[最低版本条件](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/settings/Prerequisites.kt#L76)。
- **同一个应用还有独占要求。** [PhoneSeats](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/PhoneSeats.kt#L26)分配设备操作名额。[ResourceScheduler](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/ResourceScheduler.kt#L24)另管目标应用、浏览器标签预算、剪贴板和接管队列，可识别循环等待。即使还有空闲显示区，两个任务也不能随意争用同一个应用实例。

[TaskRun.execute](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TaskRun.kt#L772)在每次运行准备模型、工具、记忆、设备、网页、审批和记录，最后调用 [AgentLoop.run](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/agent/AgentLoop.kt#L269)，在 `finally` 中释放资源。[运行来源与用户在场状态](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/run/RunProvenance.kt#L4)和[本次可用能力](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/RunToolStage.kt#L74)影响实际装配。一个需要用户答复的任务可以进入等待状态，用户通过任务卡回答对应问题。

## 3. 调用程序有两条具体路径

### Android App

`phone_launch_app` 的[工具实现](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/cap/phone/AppTools.kt#L91)将请求交给设备屏幕接口。[RunPhoneStage](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/RunPhoneStage.kt#L107)按需申请名额、确认设备助手和无障碍服务可用，延迟创建显示区。[AppOpening](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/cap/phone/a11y/AppOpening.kt#L50)检查目标应用是否被其他任务占用，再交给设备端打开。后续通过界面状态做下一步判断。用户可以继续操作自己的主屏，部分系统和厂商环境仍可能干扰焦点。

这条路径需要 Android 设备上的执行组件。当前 MyAI 平板的 [RelayForegroundService](../../tabilepie/plugins/relay-foreground-service/RelayForegroundService.java#L44)维护连接、心跳和待交付消息，单独运行它不会获得操作第三方 App 的能力。若目标是操作电脑上的图形程序，则需要对应电脑端的应用适配或图形交互执行组件。

### Linux 沙箱程序

[SandboxTools](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/cap/sandbox/SandboxTools.kt#L240)在选择后台运行时创建进程并返回 `jobId`。同一任务可以用 [job_status、job_output 和 job_stop](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/cap/sandbox/SandboxGroup.kt#L193)查询、按字节偏移续读或停止。`nextOffset` 表示下一次从哪里读，`skippedBytes` 提示更早的输出已被淘汰。

[SandboxJobs](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/cap/sandbox/SandboxJobs.kt#L9)对每个任务最多允许 4 个并行后台命令，每个进程保留最近 1 MiB 合并输出。[onTaskEnd](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/cap/sandbox/SandboxCapability.kt#L90)负责停止余下作业。这类作业有任务归属，不能视作跨设备重启后仍然运行的常驻服务。

## 4. 主动定时和中断恢复

[TriggerEngine](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/trigger/Triggers.kt#L426)在派发前认领到期时段。[TriggerRuntime](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TriggerRuntime.kt#L266)先留下交接记录，再交给 Android 服务。根据任务类型，固定提醒直接送达，普通任务到点执行，条件任务先只读检查再决定是否继续。条件检查错误与条件不满足有不同结果。Android 的闹钟和电池管理会影响准时性。

[运行记录](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TaskRegistry.kt#L182)分开保存结果已准备好、已送达。发送前，[ResultDelivery](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/ResultDelivery.kt#L17)准备文字和图片，[Outbox](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/run/Outbox.kt#L43)记录等待、发送中、成功、失败和结果不明。上次发送结果不明时避免自动重复发送。

[重启恢复](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/RunRecovery.kt#L61)和[定时窗口恢复](../../the_baseLIne/Mika/Mika/app/src/main/java/com/wangzan101/mika/task/TriggerRuntime.kt#L214)分别判断任务是否从未开始、是否已有可交付的结果、是否在执行中中断。未开跑的定时任务可以重新派发。已经执行过界面操作、结果不确定的任务会留下中断记录，交由用户核对，不能直接从上次屏幕继续。

## 5. MyAI 已经有哪些基础

| 现有代码 | 已具备能力 | 作为个人 Agent 还缺什么 |
| --- | --- | --- |
| [远程调度](../../core/remote/agent/dispatch.go#L95)、[会话运行控制](../../core/remote/agent/agent.go#L702) | 聊天和计划可以异步处理，业务操作的上下文与部分连接级查询分开。 | 可跨重连定位的任务 ID、独立的任务状态和结果领取路径。不能把网络连接视为任务所有者。 |
| [父会话唤醒](../../core/service/chat.go#L211)、[后台事件](../../core/service/chat_background_events.go#L256) | 运行中新增输入可以进入下一轮，子代理完成可唤醒父会话，回答和审批事件可转发。 | 把「插入当前任务」「新排一件事」「回答某个问题」做成不同交互。已确认排队的普通用户输入需能恢复。 |
| [子代理调度](../../core/adapter/subagent/local/scheduler.go#L60)、[执行租约](../../core/application/subagent/service/task_lease.go#L35)、[重启恢复](../../core/application/subagent/service/task_persistence.go#L166) | 子任务已有排队、执行者归属、取消和恢复逻辑。[父会话消息](../../core/application/subagent/service/parent_completion.go#L179)也有持久记录。 | 将已有经验用于主任务和设备资源调度。主任务不能只靠查询所有 `running` 判定中断。 |
| [AgentRun](../../core/application/agentrun/service/command_service.go#L26)、[计划执行器](../../core/application/chat/plan/service/execution_service.go#L100) | 可以记录单次运行、关联规划与执行、保存步骤和事件。 | 一次用户交办可能包含规划、执行、多个步骤甚至多个后台轮次。需要覆盖全部阶段的任务身份，以及独立的交付状态。 |
| [Shell 工具](../../core/tool/local/shell.go#L122)、[本地执行器](../../core/adapter/execution/local/executor.go#L59)、[MCP 装配](../../core/App.go#L1327) | 可在电脑或指定沙箱中调用程序并取得结果，也可以通过 MCP 对接服务。 | 当前内建 Shell 是一次调用返回一次结果。缺少任务内受管理的作业编号、增量日志、终止和回收协议。现有平板也没有对应 Mika 的 Android App 执行器。 |

## 6. 推荐的落地顺序

建议以电脑上的 MyAI Agent 作为第一版的任务执行端，平板作为任务交办、状态查看和人工确认端。网络断开时仍能由电脑继续运行。只有目标明确为手机或平板上的第三方应用时，再引入获授权的 Android 设备执行组件。

1. **修复可靠性问题。** 先处理[审计复核中的 A2、AR01–AR07](2026-12-15-agentrun-review.md)，尤其是错误终态、队列回退和后台计划结束后仍显示忙碌。否则后台化会放大现有问题。
2. **建立主任务记录。** 用户明确选择后台办理或确认交办后，持久记录目标、来源、会话、工作区、目标设备、执行者、预算和可用能力。受理成功返回稳定 `task_id`。沿用 `turn_id`、`run_id`、`step_id` 和工具调用 ID。前台可以针对任务补充、暂停、取消、查看结果。现有 Jev 仍负责对话和规划判断，是否后台办理应作为独立决定。
3. **增加受管理的程序作业。** 在现有工具执行层下增加创建、状态、增量输出、停止和回收。记录进程所属任务与执行环境。网络恢复后先查询原作业状态，不能仅因没看到回复就再启动一份。任务结束时回收任务内进程，持续运行的服务需要单独定义所有权和停止行为。
4. **让任务能主动开始。** 复用同一套任务入口接受一次性、周期和条件触发。保存时区、下一次时间、唯一触发窗口和检查结果。固定提醒直接通知，条件检查仅收集证据。任务需要人工决定时进入「待你确认」，对超时和取消作出明确处理。执行成功和结果送达分开记录。
5. **按场景增加设备端能力。** 先选一个可稳定验收的应用操作。任务要指定目标设备、目标应用及可执行范围。设备端负责资源互斥和接管，服务端保留计划与交付状态。设备离线或界面状态不明时，显示需要核对的步骤。

### 第一版可以用以下场景验收

| 场景 | 期望结果 |
| --- | --- |
| 平板交办电脑运行一个较长的报表校验，随后切换到另一会话 | 原任务继续，新会话能正常聊天。任务详情显示进度、最新输出、所属设备和停止入口。 |
| 用户说「只生成预览，别覆盖原文件」 | 当前任务明确回执该补充是否生效。若原操作已经完成，告知已发生的结果。 |
| 两个对话同时要求修改同一工作区 | 第二个写任务显示排队原因。另一独立工作区的任务可以继续。 |
| 任务完成时平板断线 | 重连后能取得同一份结果和附件，原任务不会被再次启动。 |
| 每天九点检查数据，仅在有变化时提醒 | 每个时段只认领一次。无变化、抓取失败和有变化三种状态可区分。 |
| 应用需要用户处理登录或作出决定 | 任务等待用户接管，其他无关任务继续。用户交回控制后先核对当前画面。 |
| 执行程序中途主机重启，外部操作结果不明 | 显示中断和已知结果，能查到记录，避免自动重复有副作用的步骤。 |

相关材料还有 [Mika 的架构说明](../../the_baseLIne/Mika/Mika/docs/dev/architecture.md#L128)和[远程任务接口](../../the_baseLIne/Mika/Mika/core/src/main/kotlin/com/wangzan101/mika/core/remote/RemoteTaskService.kt#L41)。上面的建议用于后续评审，当前没有在 MyAI 中增加这些新功能。
