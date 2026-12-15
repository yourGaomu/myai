# Mika 的 Skill 生成与学习机制：实现说明

> 本文根据 `D:\Go_All\myai\the_baseLIne\Mika\Mika` 当前源码整理，重点描述数据如何从任务/示范进入 Skill 草稿，如何落盘、审核、试用，以及运行时如何发现和读取。行号用于快速定位，后续源码变更后可能移动。

## 1. 先说结论：两条生成路径

Mika 的 Skill 生成不是单一入口，而是两套流程：

| 路径 | 输入是什么 | 谁发起 | 谁审核 | 生成后的状态 |
|---|---|---|---|---|
| 成功任务自动学习 | Mika 自己刚办成的任务及其运行事件 | 自动，在任务结束后 | 代码做资格与文档校验；不逐份等待用户确认 | 自动收下，进入 `trial` 试用 |
| 教 Mika（人工示范） | 用户在手机上的一段操作示范 | 用户显式开始 | 用户在总结页看过草稿后点“收下” | 收下后进入 `trial` 试用 |

还有两类相邻但不同的机制：

- **`skill_save`**：用户在对话里明确要求 Mika 保存/编写 Skill，属于指令式保存，不是从成功任务自动学习。
- **Skill 导入**：用户把外部 `SKILL.md`、目录或仓库导入 Mika，保存机制和来源元数据不同。
- **App 知识学习**：Mika 也会从任务学习 App 使用事实，但它不是个人 Skill，生命周期和内容格式各自独立。

## 2. 代码结构与组件职责

| 组件 | 职责 |
|---|---|
| `app/task/TaskLaunchOps.kt` | 在结果通知之后启动后台学习流程 |
| `app/task/RunTeardown.kt` | 组装学习依赖：模型、Skill 仓库、知识目录、结果记录器等 |
| `app/task/RunLearning.kt` | 总协调器：记录已用 Skill 的结果、执行学习门槛、触发草稿生成 |
| `core/agent/LearnGate.kt` | 统一判断运行是否算“办成” |
| `core/learn/skills/SkillDrafter.kt` | 成功任务转 Skill：资格判断、动作摘要、模型输入、文档校验和更新识别 |
| `core/learn/skills/SkillRedactor.kt` | 对任务具体值、数字和金额等做脱敏 |
| `core/learn/skills/PersonalSkills.kt` | Skill 的领域模型、状态、仓库接口及辅助逻辑 |
| `app/skills/PersonalSkillFiles.kt` | 将 pending 草稿和个人 Skill 保存到本机文件目录 |
| `core/learn/skills/SkillOutcomes.kt` | 记录 Skill 试用/正式使用结果，执行转正与停用判定 |
| `core/learn/knowledge/GuideCatalog.kt` | 将个人 Skill 加入可检索目录，并向试用 Skill 加提示 |
| `core/general/LookupTools.kt` | 提供 `skill_search` 和 `skill_read` 工具 |
| `app/teach/TeachRuntime.kt` | 管理人工示范状态、采集事件、生成草稿、审核与恢复 |
| `app/teach/TeachFiles.kt` | 本机保存/清理示范轨迹 |
| `core/learn/teach/Teach.kt` | 示范轨迹归约、脱敏、路线整理、Skill 文档生成 |
| `core/learn/teach/TeachRoute.kt` | 将人的“回桌面、找图标、打开 App”等操作折叠成 Mika 的入口步骤 |

完整产品说明还见仓库 `docs/dev/architecture.md` 中“个人技能自学”和“教 Mika”两节，以及 `docs/dev/teach-mika.md`。

## 3. 路径 A：从成功任务自动生成 Skill

### 3.1 调用时机：先交付，再学习

任务收尾由 `TaskLaunchOps` 编排：先准备并发送任务结果，再启动 `RunLearning.launchAfter`。判定结局、记忆提取、技能结果记录和技能草稿生成都在后台进程作用域里做。用户看到任务结果不需要等待整个 Skill 学习流程完成；学习某一步出错也不会改写任务结局。

在 `RunTeardown.learnAfter` 中，Mika 组装 `RunLearning`：个人技能仓库、GuideCatalog、`SkillDrafter(k.model)`、App 知识 drafter 等。成功任务的 Skill 草稿调用当前主模型；App 知识提取则优先使用轻模型。学习调用前会让出前台运行机会，避免后台学习和正在进行的任务争用前台资源。

**调用链：**

```text
TaskLaunchOps 收尾
  ├─ 持久化并发送结果
  ├─ 判定任务结局
  └─ RunLearning.launchAfter
       └─ RunTeardown.learnAfter
            └─ RunLearning.learn
                 ├─ 读取本次运行事件
                 ├─ 记录已跟随 Skill 的运行结果
                 └─ 达成门槛后调用 SkillDrafter
                      ├─ 生成脱敏动作摘要
                      ├─ 调用模型
                      ├─ 校验/匹配更新目标
                      └─ putPending → approve → trial
```

关键位置：`app/task/TaskLaunchOps.kt:314-343`、`app/task/RunTeardown.kt:133-167`、`app/task/RunLearning.kt:102-140`。

### 3.2 第一层门槛：什么运行可以学习

Mika 不是任务一结束就生成技能。`RunLearning.learn` 和 `Eligibility.check` 共同限制来源与结局：

1. **来自 UI 对话运行。**自动个人 Skill 学习只接受 `RunOrigin.Ui`。非 UI 来源不走这条个人 Skill 起草路径。
2. **任务必须成功交出结果。**任务状态需要是 `TaskState.Succeeded`，并且结局判定为 `RunOutcome.Done`。
3. **“成功”要足够确定。**`LearnGate.done` 要求没有尚未确认的项目，也不能处于 doubtful 状态。最终核查如果跑过，必须通过；没有跑最终核查本身不会阻挡学习。
4. **操作数量达到门槛。**至少有 5 个有效动作工具调用。读屏、查 Skill、收尾等不算操作步数；错误动作不计入。
5. **不能是回放记录的重复学习。**本次运行如果命中过已记录的 Replay 路线，就不再把同一条路线复制成 Skill。
6. **不能依赖人工接管完成。**跳过接管、用户自己办完、用户拒绝确认，意味着 Mika 没有完整执行这条路线，不能据此学习。
7. **不能重复学习正在验证的个人 Skill。**若已跟随某一份个人 Skill 办成，本次只更新那份 Skill 的使用结果，不另起一份重复技能。
8. **用户刚刚明确保存过 Skill 时不重复起草。**成功调用 `skill_save` 的运行会跳过自动生成。
9. **学习开关必须允许。**`MemorySwitches.learnSkills` 默认 `true`；访客/评测等运行上下文可按次关闭。这不是一个给普通用户配置的单独 Skill 开关。

门槛主要由 `RunLearning.kt:135-139`、`RunLearning.kt:163-183`、`SkillDrafter.kt:38-67` 和 `LearnGate.kt:5-21` 实现。

### 3.3 送给模型的输入：运行事件先做摘要

`SkillDrafter` 不把完整事件日志或屏幕全文直接交给模型。它组合如下材料：

- 用户目标；
- Mika 给用户的最终回答；
- 回答来源（在哪一步、哪个位置核对到）；
- 操作动作清单；
- 当前已有的个人 Skill 名称、显示名和描述，包括待确认草稿，以便模型识别是否应该更新已有技能。

动作清单由 `ActionDigest` 从 `RunEvent` 重建：

- 读取模型动作参数，并结合读屏结果中的 `ref → 元素名字` 关系，描述点击对象；
- 记录当时所在 App 或网站主机名；网址查询参数不保存；
- `type_text` 的实际输入不保存，只标成“输入内容”；
- 命令、文件路径、分享文件和上传文件等可能带个人信息的目标不写入摘要；
- 只纳入定义为有效动作的工具，不把读屏、目录查找或 Skill 查询当成做事步骤；
- 摘要最多 60 行。

相关实现：`SkillDrafter.kt:72-140`（动作压缩）、`SkillDrafter.kt:182-240`（模型输入、同类 Skill 列表）、`SkillDrafter.kt:257-268`（请求正文）。

### 3.4 脱敏与文档内容安全检查

Mika 的脱敏是“模型请求前一次 + 模型回复后再检查/处理”的组合：

1. 从目标中提取引号内的内容、两位以上的数字串和金额作为这次任务的具体值。
2. 从本次 `type_text` 工具参数提取输入文本；这些字也视为具体值。
3. 送出请求前，把上述具体值替换成 `<参数>`，并对请求中两位以上的数字和金额再次扫描；内置 App/技能名自带的数字可按目录保留。
4. 模型返回后，重新对照具体值执行替换，并先用敏感内容过滤器扫描，以便发现模型意外写回密码、卡号等内容。
5. 通过后对最终文档数字和金额再做一次清理。

`SkillRedactor` 用统一规范化形式处理分隔数字和中文数字，较长文本先替换；代码注释也明确说明中文人名不依赖通用实体识别，主要依靠引号/输入文本的比对和最终过滤。因此这是多道防护，不应理解成任意文本都能识别所有隐私实体。

脱敏实现见 `SkillRedactor.kt:6-10`、`SkillRedactor.kt:29-80`；模型输入处理见 `SkillDrafter.kt:187-209`。

### 3.5 起草提示词与自动校验

模型通过一次无工具的独立调用生成 Markdown Skill，不会在这个调用中执行手机操作。默认结构必须包含五个小节：

1. 入口
2. 步骤
3. 容易出错的地方
4. 怎样算办成
5. 什么时候停下交给用户

程序校验内容包括：

- front matter 中 `name` 合法；
- `description` 非空；
- 五个规定章节齐全；
- 文档不超过 4000 字符；
- 反引号中的工具名必须存在于当前工具表；
- 若 Skill 要运行脚本，必须给出脚本路径，且路径对应可运行脚本；
- 自学习输出不得命中敏感内容过滤器。

校验不通过或模型调用失败时，这次 Skill 草稿会被丢弃，不打断任务，不要求用户处理坏草稿。

校验代码见 `SkillDrafter.kt:280-309`；最终资格、更新匹配及建立 pending 实体见 `SkillDrafter.kt:203-231`。

### 3.6 与旧技能合并：模型建议，代码定案

起草前，模型能看到已经收下的个人 Skill 和 pending 草稿的简短索引。若认为这次是既有技能的同类改进，可以在 front matter 写 `updates: <名字>`。这个字段只是模型的建议，程序会再核对：

- 如果名字对应 pending 草稿，就替换那份待审核草稿；
- 如果名字对应已有的 Mika 格式个人 Skill，就把新草稿标为更新它，收下时覆盖目标 Skill；
- 如果名字不对应个人技能（如内置 Skill、错误名称、导入的外部标准 Skill），不能覆盖它，按新 Skill 处理；
- 新 Skill 不能和既有个人 Skill、pending 草稿或内置 Skill 重名；
- 对已收下技能的更新会保存原文指纹。用户收下时若目标内容期间已变化，`approve` 会拒绝旧更新，避免覆盖新内容。

来源字段 `learned_from` 由代码写入本次运行编号，不信任模型自己填写的运行来源。更新识别代码见 `SkillDrafter.kt:205-231`；收下时的指纹检查见 `PersonalSkillFiles.kt:93-105`。

### 3.7 持久化：自动学习的“pending”只是内部中间态

草稿生成成功后，`RunLearning.draft` 顺序调用：

```text
skills.putPending(id, draft.skill)
skills.approve(id)
```

所以 `pending` 并不意味着必须让用户点确认。自动学习是先按统一存储接口写入 pending，再立即 approve 成为 `trial`；示范路径则写入 pending 后停下来等用户确认。

文件仓库的根目录是 `skills/`，其下至少有：

```text
skills/
  pending/<draft-id>/   # 等用户收下的草稿
  personal/<name>/      # 已收下的个人 Skill
  archive/              # 被覆盖、删除或变更的历史版本
  changes.jsonl         # 本地变更记录
```

每份 Mika 格式的技能包含 `SKILL.md` 和 `meta.json`。`approve` 会把状态设成 `trial`、处理技能更新目标、迁移附件并删除 pending 目录；覆盖已有内容前先归档。代码说明目录与格式见 `PersonalSkillFiles.kt:26-37`，方法实现见 `PersonalSkillFiles.kt:87-114`。

自动学习的新技能通常会出现在这一轮的结果卡片技能提示中，可以点“看看”；提示是用户可见的学习反馈，不是授权确认。`SkillNote` 的说明见 `SkillOutcomes.kt:15-21`。

## 4. 路径 B：“教 Mika”人工示范

### 4.1 入口与状态机

“教 Mika”通过对话输入栏“＋”、空闲胶囊等入口进入。用户先写明目标，再点击开始；预填文字只帮助填写，不会自动启动。

`TeachRuntime.start` 会检查：目标非空、长度与敏感内容规则合格、当前没有冲突任务、无障碍服务已连接，并且屏幕上可显示提供暂停/结束按钮的教学浮层。浮层建不起来就不开始。教学处于采集或暂停阶段时阻止启动新任务；只有 `Recording` 阶段收事件。

核心状态包括 `Ready`、`Recording`、`Paused`、`Drafting`、`Reviewing`、`Interrupted` 和 `Saved`。点击结束后立刻切换到 `Drafting` 并异步整理，无需用户再点一次“生成”。

实现见 `Teach.kt:19-31`、`TeachRuntime.kt:128-195`；产品入口与运行限制见 `docs/dev/teach-mika.md:7-24`。

进程重启后，如果会话原本在 `Recording` 或 `Paused`，恢复逻辑会改成 `Interrupted`，不在用户没有再次操作的情况下继续采集；用户可以明确点“继续”并重新建立可见控制浮层，或者结束/放弃。若进程在整理阶段中断且草稿尚未落盘，则恢复到 `Drafting` 后重试；若 pending 草稿已存在，则恢复它进入总结页。实现见 `TeachRuntime.kt:88-103` 与 `TeachRecovery.kt:3-17`。

### 4.2 无障碍事件如何变成本机轨迹

采集链路：

```text
ScreenAccessibility.onAccessibilityEvent
  → TeachEvents.capture
  → TeachRuntime.wantsEvents / offer
  → TeachTrace.reduce
  → TeachFiles.save(session.json)
```

监听的类型包括点击、长按、文字变化、滚动和窗口切换。仅在用户主屏操作，排除 Mika 自己的界面、非主屏事件、被应用访问策略拒绝的应用。密码控件不保留文本、节点名称、窗口或 view id。

轨迹 reducer 将事件转成简化 `TeachStep`，而不是保存可重放的坐标宏：

- 连续滚动可在相同窗口内合并；
- 同一输入框短时间内连续文本变化合并；
- 短时间重复点击/长按去重；
- 快速重复窗口事件合并；
- 一次轨迹最多保留 24 步，过长时标记截断；
- 连续文字内容只用于敏感检测与判断字段，持久化步骤写“输入了文字”，不写实际输入；
- 没有可靠界面节点的动作标记为信息不足，不推断坐标。

轨迹存成 `filesDir/teach/session.json`，内容是已经归约后的步骤，不留屏幕截图、录像、屏幕全文或原始 Accessibility 节点。读回时还会对旧版本中标记敏感的步骤再次清除节点标签和窗口。用户放弃、拒绝或完成收下后会删除轨迹。

事件采集入口见 `ScreenAccessibility.kt:88-113`、`TeachEvents.kt:7-45`；过滤/合并见 `Teach.kt:88-215`；本地轨迹文件见 `TeachFiles.kt:10-47`。

### 4.3 先用确定性规则折叠，再让模型写知识型技能

示范总结先执行 `TeachRoute.fold`，根据 Launcher、App 和浏览器识别结果确定性整理路线：

- “回桌面、找图标、点开 App”归为 Mika 的“启动 App”；
- 从某 App 切到另一个 App 变成“改用 App”，再次进入已用 App 变成“回到 App”；
- 单纯窗口切换不当成实际动作；
- 找不到 Launcher 时采用 fail-open，尽量保留步骤，不因为识别不全而静默删掉；
- 轨迹没有走到的入口不会被写成“不存在”。

然后 `TeachDraft` 把目标、折叠路线、涉及 App 和用户补充说明，交给 `teach_skill` 角色提示词。配置了模型时优先轻模型，没有则回退主模型。若没有模型、调用失败、模型文档校验不通过或内容不合格，就使用本机规则 `assemble` 生成结构化技能。

本机/模型稿都套用公共的 `SkillDrafter.validate`，并补足示范场景的专用安全说明：尚未试跑成功；示范没走到的入口不代表入口不存在；如果当前界面与入口或前置条件不符就停止套用；付款、发送、下单等动作停下来交给用户。

**模型输入的隐私边界：**示范目标会先经过 `teachGoalAccepted` 的长度和敏感内容检查，再以规范化后的普通文本放进请求；代码没有像成功任务的 `SkillRedactor` 那样把目标中的所有数字/引用值替换成 `<参数>`。操作步骤会过滤敏感节点、不给模型输入原文或坐标，但 App 标签、窗口/按钮标签和用户写的非敏感目标仍可能作为摘要发给配置的模型。没有模型时才完全在本机规则整理。用户应避免在目标里写密码、验证码、个人账号等具体敏感信息。

示范稿带 `source: demonstrated` 和 `learned_from: teach:<session-id>`；它不是坐标脚本，也不能宣称已验证成功。折叠算法见 `TeachRoute.kt:14-83`；模型请求与正文构造见 `Teach.kt:315-390`；模型失败回退、校验和 pending 技能创建见 `Teach.kt:400-455`；模型选择见 `TeachRuntime.kt:393-412`。

### 4.4 防止丢弃后出现孤儿草稿

`TeachSummary.run` 在整理前、模型返回后、写盘前分别确认这仍是当前示范。实际写入时 `TeachRuntime.commitDraft` 又在锁内检查会话 id 和阶段，再调用 `TeachPublish.toPending`。如果用户已丢弃或开始新示范，迟到的模型结果不能落盘。

pending 写成功后，运行时把 `draftId` 存回教学会话。若进程在草稿写入和会话写盘之间退出，`TeachPending.find` 可通过 `learned_from = teach:<id>` 找回已有 pending 草稿，避免重复生成。整理失败或没有可用步骤时，可以在失败页重试对当前轨迹进行整理。

相关实现：`TeachSummary.kt:6-61`、`TeachRuntime.kt:263-329`、`TeachPending.kt:5-13`。

### 4.5 用户审核动作与轨迹清理

总结页显示 Skill 正文预览、名称/说明、折叠掉的人工步骤；如使用本机规则成文，会显示相应提示。用户可以：

- **收下**：调用 `approve`，Skill 才进入个人目录并开始试用；
- **再示范一次**：放弃当前草稿/轨迹，并用原目标重新开始一段示范；
- **放弃**：不启用 Skill，并清理示范会话/轨迹。

示范 Skill 收下后仍带“demonstrated, not trial-run”提示，并在加载内容开头要求 Mika 先确认当前界面符合示范中的入口/条件。轨迹会在审核结束后清除，避免把示范步骤长期留下。

**源码与功能文档有一处差异：**`docs/dev/teach-mika.md:30` 写有“结束示范后可以改关键步骤、删掉误触”；核心层确实有 `TeachTrace.annotate/remove` 纯函数，但当前 `app/teach` 页面和运行时没有调用它们。当前总结页实际是预览正文，并提供收下、再示范、放弃；未见逐步编辑/删除控件。实现维护时应以页面与调用链为准，或补齐 UI 接线后再更新文档。

交互页见 `app/teach/ui/TeachScreen.kt:300-367`；接受流程见 `TeachRuntime.kt:212-260`；示范来源和试用提示见 `Teach.kt:273-299`；未接入 UI 的纯函数见 `Teach.kt:136-159`。

## 5. Skill 状态、试用结果和自动治理

### 5.1 状态语义

| 状态 | 含义 | 会不会被运行时 Skill 目录纳入 |
|---|---|---|
| `pending` | 已生成但尚未收下的草稿 | 否 |
| `trial` | 已收下、尚未积累成功验证的 Skill | 是，附带验证提示 |
| `active` | 通过试用，正式使用 | 是 |
| `suspended` | 被自动停用 | 否（不再作为在用技能） |

`PersonalSkillFiles.approve` 把草稿设成 `trial`。示范流程要求人工收下；成功任务流程会马上自动收下，因此创建后通常用户看到的直接就是试用技能。

### 5.2 结果如何记到正确的 Skill

任务结局处理时，`SkillFollow.followed` 结合 `RunEvent.SkillUsed` 与这次实际操作的 App/网站范围，判定 Mika 是否真正按某一 Skill 做事。只是搜索或读取某项 Skill 不等于跟随它。

- 只有明确跟随一份个人 Skill，才把任务结果记给它；跟随多份时无法确定归因，不乱记。
- `LearnGate` 通过时记为 `verified`；只办成部分、没办成或核查退回按规则记为失败/退回；无法判定的运行按 `unreviewed`，不把不确定结果当作 Skill 失败。
- `trial` Skill 一旦通过成功门槛，转成 `active`。
- 单次普通失败不会直接停用；最近 3 次可判定结果里有至少 2 次不是验证成功，或跟随它后被核查退回，则停用。
- 最近 5 个结果保存在 Skill 结果字段中，`unreviewed` 不计入停用门槛。

实现见 `RunLearning.kt:106-113`、`RunLearning.kt:143-159`、`SkillOutcomes.kt:23-79`。

## 6. 下一次任务如何使用个人 Skill

`GuideCatalog` 合并内置目录、个人 Skill 和插件 Skill。个人 Skill 只有 `active` 或 `trial` 状态会进入个人目录；pending 草稿不会被模型使用。加载时会读取 front matter 和正文：

- `trial` 项目的描述带“需检查结果”的提示；模型读正文时正文开头也会加未验证说明；
- `source: demonstrated` 的试用 Skill 还会加“界面不匹配就停下”的约束；
- 目录使用 `name`、`display`、别名、`apps`、`sites`、`domains` 和描述用于搜索/路由；
- 个人 Mika Skill 载入时会把旧工具名改写成当前工具名，避免技能文本继续引用已不存在的工具。

模型可以通过只读工具：

1. `skill_search(query)` 查找内置、个人或插件 Skill；
2. `skill_read(name, file_path?)` 读取正文或附件。

运行时提供的是可检索目录与按需读取能力，而不是把所有个人 Skill 全文无差别塞进每个任务上下文。`GuideCatalog.kt:60-83`、`GuideCatalog.kt:303-340`、`LookupTools.kt:54-101`。

已收下的导入 Skill 也可能带脚本附件，脚本执行走沙箱同步机制；Mika 自己学习生成的技能核心是 Markdown 操作知识。它们同属个人 Skill 范畴，但更新、附件、来源处理不同。

## 7. 与其它学习/保存路径的边界

### 用户明确要求保存

成功任务资格检查会跳过本轮成功调用 `skill_save` 的运行，以免重复生成。用户明确要求写入的 Skill 走保存工具自己的确认、校验和仓库接口；它不是“模型从运行轨迹推断出一个可复用技能”。

### 外部 Skill 导入

外部导入按标准 `SKILL.md` 目录原样保存，并可能含 `scripts/`、`references/` 等附件。导入的 Skill 加入试用也会进入 `trial`，但来源记录、内容校验以及更新流程与自学习 Skill 不同。

### App 知识学习

`RunLearning` 同时可能调用 `AppKnowledgeDrafter`。它从任务成功、受挫或失败等不同类型的 App 操作中提取事实补充，最终进入 App 知识存储；不是 Skill 文档，不使用个人 Skill 的五章节模板。不要把“自动学习 App 知识”计作自动生成了个人 Skill。

## 8. 关键实现特点与边界

1. **学习与任务交付解耦。**通知先交付，学习后台执行，异常被隔离。
2. **自动路径对用户免确认，但有门槛和机器校验。**因此“自动生成”不等于所有任务都生成，也不等于用户审核过文档。
3. **示范路径保留用户确认。**示范能表达界面策略和操作原因，适合 Mika 平时难以自行完成或探索的流程。
4. **示范不是宏录制。**内容是入口、界面线索、策略和停止条件；无坐标重放，不会自动再试跑付款、发送或下单。
5. **草稿与可用技能分离。**pending 不参与目录加载；进入 trial 才会被发现和读取。
6. **试用是运行反馈环。**通过任务结果将试用升级；失败需要有足够证据才停用。
7. **更新有并发保护。**自动学习识别同类 Skill，但真正覆盖已有 Skill 时校验基线指纹；示范整理结果也要确认会话仍有效。
8. **脱敏不是绝对隐私识别器。**代码过滤密码、常见敏感文本、输入原文、数字与金额，并过滤模型输出；但内容安全仍依赖敏感规则、规范化与用户对示范文本的审阅。

## 9. 建议优先阅读的源码顺序

如果要继续维护这项功能，建议按数据流阅读：

1. `app/src/main/java/com/wangzan101/mika/task/TaskLaunchOps.kt`：任务结束后的调用时序。
2. `app/src/main/java/com/wangzan101/mika/task/RunTeardown.kt`：学习依赖与后台执行。
3. `app/src/main/java/com/wangzan101/mika/task/RunLearning.kt`：运行结果门槛与两类学习分发。
4. `core/src/main/kotlin/com/wangzan101/mika/core/learn/skills/SkillDrafter.kt`：成功任务 Skill 的资格、摘要、提示、验证和更新逻辑。
5. `core/src/main/kotlin/com/wangzan101/mika/core/learn/skills/SkillRedactor.kt`：发送模型前后的值处理。
6. `app/src/main/java/com/wangzan101/mika/skills/PersonalSkillFiles.kt` 与 `core/.../PersonalSkills.kt`：草稿、个人目录、试用状态与历史归档。
7. `core/.../SkillOutcomes.kt`：运行反馈和停用规则。
8. `ScreenAccessibility.kt` → `TeachEvents.kt` → `TeachRuntime.kt` → `core/.../teach/Teach.kt`：示范采集到草稿。
9. `TeachRoute.kt`、`TeachSummary.kt`、`TeachFiles.kt`：路线整理、并发/恢复和轨迹持久化。
10. `GuideCatalog.kt` 与 `LookupTools.kt`：Skill 如何进入后续任务并被检索读取。

---

**本说明是源码阅读文档，不代表已执行构建或测试。**