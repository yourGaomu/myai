# Knowledge MCP 接入

## 接入方式

MyAI 可以把独立 Knowledge 服务作为只读知识源接入，不再把新文档导入 MyAI 自己的知识库存储。开启远端接入后，MyAI 跳过本地知识库存储初始化，原有本地数据库和文件保持原样，不做自动迁移或删除。

```text
手机知识库面板 ── Relay ── Agent ── Knowledge MCP
聊天检索工具 ────────────────────────┘
会话选择的库 ∩ Knowledge Token 授权范围 ∩ 固定白名单（如有配置）
```

手机端保留原来的知识库入口，但远端模式只读：用户可以查看授权库、选择当前会话使用的库、浏览已发布文档、按标题筛选和分页、执行检索并查看来源片段。上传、删除、索引配置和分类编辑只适用于本地知识库模式，不会写入 Knowledge 服务。

Agent 通过 MCP 的 `list_knowledge_bases`、`list_knowledge_documents`、`search_knowledge`、`read_source` 和 `read_chunk_context` 与 Knowledge 通信。原始 MCP 工具仅由主机调用，不会直接暴露给模型；聊天使用 MyAI 的 `knowledge_search` 工具。会话未选择知识库时，搜索不会发到 Knowledge。

`read_chunk_context` 可用时，手机引用详情展示匹配片段和相邻片段；只有 `read_source` 可用时则展示引用正文。Knowledge 返回 `source_changed` 时，旧版本引用要求重新检索；同版本修订时展示最新正文。来源撤下、失去授权和 MCP 工具错误均通过 Relay 显示为明确错误，不返回原始后端错误正文。

## 配置

生产 Compose 已向 Agent 容器传入以下变量：

```dotenv
# Knowledge MCP 的完整 HTTP MCP 地址，例如服务实际提供的 /mcp 端点。
KNOWLEDGE_MCP_URL=
# Agent 专用的只读个人 Token；不要配置在手机端。
KNOWLEDGE_MCP_TOKEN=
# token：跟随 Token 授权；也可用逗号分隔的 UUID 固定范围；留空不授权。
KNOWLEDGE_MCP_ALLOWED_KB_IDS=
# 可选；用于生成 Knowledge 控制台文档链接的空间 UUID。
KNOWLEDGE_MCP_SPACE_ID=
```

设置 `KNOWLEDGE_MCP_URL` 时，如果 `mcp.servers` 中没有同名服务，MyAI 自动注册只读、非必需的 `myai-knowledge` HTTP MCP；Authorization 使用 `Bearer ${KNOWLEDGE_MCP_TOKEN}`。显式同名 YAML 声明优先，包括 `disabled: true`。若 URL 为空则不启用远端接入，MyAI 继续使用已有本地知识库初始化流程。

`KNOWLEDGE_MCP_ALLOWED_KB_IDS=token` 启用「跟随 Token 授权」。Token 必须开通 `list_knowledge_bases`。以后在 Knowledge 新建库并授权给该 Token，手机刷新知识库页面就能看到，无需改 Agent 配置或重启。新库需要用户加入当前会话才会用于检索。保存会话选库时，Agent 会根据最新目录校验；搜索、文档目录和来源读取只接受会话已选的库，并由 Knowledge 逐次复核 Token 权限。已从 Token 撤销的库会在刷新后消失，即使旧会话里仍然选着也无法重新读取其内容。

如需固定 Agent 可访问的范围，可以填写逗号分隔的 UUID 白名单；留空仍表示不允许任何库。`token` 必须单独填写，不能与 UUID 混用。连接到同一 Agent 的配对客户端共用这枚 Token，请按这些客户端应有的权限授予知识库和只读工具。`KNOWLEDGE_MCP_SPACE_ID` 可选，未设置时仍可查看 MCP 返回的来源片段。

首次在 Compose 切换模式时需重建 Agent 容器以读取新的环境变量，单纯 `restart` 不会注入新值。启用 `token` 模式后，仅修改 Knowledge 中的库授权不需要重建或重启。缺少凭据、服务暂时不可用或首次未批准信任时，知识库请求会明确失败，普通聊天仍可使用。

## HTTP MCP 信任

首次连接前需在运行 Agent 的同一 OS 用户、同一工作区和配置下检查并批准 HTTP MCP 声明：

```sh
myai trust mcp list
myai trust mcp approve --id <完整 SHA256>
```

批准前 Agent 不会连接服务或读取 Authorization 环境变量。审核 `list` 中的 URL 和请求头声明；使用 HTTPS。端点或声明变化后需重新审批。容器部署按[部署安全迁移说明](DEPLOYMENT_SECURITY_MIGRATION.md)使用同一 Agent 用户配置卷执行命令。审批后重启 Agent 以加载服务。

## 验证状态

MyAI 侧的隔离 MCP 测试覆盖库白名单和会话隔离、目录分页、搜索结果版本/修订字段、来源上下文和权限错误。真实生产 Token 未提供时，不执行生产鉴权调用；Knowledge MCP 服务端能力与 MyAI 侧接入也应分别记录部署状态。生产能力是否已开放以 Knowledge 服务端实际部署和 Token 工具白名单为准。
