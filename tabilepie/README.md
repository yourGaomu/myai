# MyAI Tablet

MyAI 的独立横屏客户端。应用标识为 `com.myai.tablet`，可以和手机端同时安装。使用同一套 Agent / Relay 协议，配对信息、会话缓存、外观和动效保存在平板端。应用不依赖同仓库中的其他前端，也不会接收手机端的热更新。

## 连接

1. 在电脑启动 MyAI Agent，获取配对码。
2. 打开平板客户端，核对底部中继地址。如果电脑使用自建中继，点「修改中继」填写相同地址。
3. 输入 8 位无歧义字母数字配对码，或切换到「使用自定义码」，点「配对并连接」。连接成功后会同步会话和可用模型。

APK 内含应用代码和静态资源。聊天、工具执行及知识查询需要可用的中继和电脑端 Agent。Web 预览和 Android 安装包的配对数据相互独立。

## 工作区

- 横屏空间充足时，会话列表、聊天和会话详情可同时显示。顶栏两侧的按钮可以收起或展开侧栏。宽度不足时左右栏交替显示，进一步缩小后使用抽屉和浮层。
- 聊天支持切换模型与路由组、添加文件与图片、查看工具调用和 Jev 的判断记录、回复澄清问题、审批工具操作。点回复下方的用量摘要可以查看输入、输出和缓存命中情况。
- 输入框下方的「规划」用于发起手动规划。对话内计划卡、计划页和右栏使用相同的进度规则，已跳过的步骤也计入已处理数。查看子代理任务不会切换主会话。
- 文件、变更、知识库与记忆、会话管理及设置使用独立页面。远端知识库跟随中继返回的可见目录，检索与读取受会话范围和服务端授权约束。
- 设置页按内容区的实际宽度选择单列或双列。模型、路由组、技能、MCP、子代理和权限配置都通过现有 Agent 协议生效。

## 本地开发

以下命令在 `tabilepie` 目录执行。开发时使用 Node.js 和 npm，Android 构建还需要 JDK 17、Android SDK、NDK 及正确的 `ANDROID_HOME`。

```powershell
npm ci
npm run typecheck
npm test
npm run web -- --localhost --port 8082
```

如需不依赖开发服务器的 Web 预览，可使用下列命令导出并在本机提供静态资源。`dist/web` 只包含客户端，不包含测试中继或配对信息。

```powershell
npx expo export --platform web --output-dir dist/web
python -m http.server 8082 --bind localhost --directory dist/web
```

## Android ARM64 本地测试包

```powershell
npx expo prebuild --platform android --no-install
$env:NODE_ENV = 'production'
Push-Location android
try {
    .\gradlew.bat :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=4 --console=plain
    if ($LASTEXITCODE -ne 0) { throw 'Gradle 构建失败' }
} finally {
    Pop-Location
}
New-Item -ItemType Directory -Path dist -Force | Out-Null
Copy-Item -LiteralPath android/app/build/outputs/apk/release/app-release.apk -Destination dist/MyAI-Tablet-1.0.0-arm64.apk
```

本地生成的 Release APK 使用 Expo 原生模板的调试签名，适合安装测试。正式发布需单独配置平板端签名。原生目录由 Expo 生成，图标、横屏及前台服务配置分别维护在 `app.json` 和 `plugins/` 中。`dist/` 和 `android/` 均为本地构建产物。
