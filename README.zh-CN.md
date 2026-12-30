# chat-demo

[English](README.md) | 简体中文

基于 DeepSeek API 的静态聊天示例。无需应用后端，浏览器直接请求配置的 API 服务。

点击 [在线体验](https://deepseek-ai.github.io/chat-demo/) 即可使用，也可以前往 [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases) 下载压缩包，解压后双击 `index.html` 在本地使用，无需安装或构建。首次使用时，请在设置中填写 API Key。

## 运行

准备 Node.js 22.12+ 和 pnpm：

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm dev
```

打开 http://localhost:8090 。

生成静态产物：

```sh
pnpm build
```

产物位于 `dist/`，可部署到静态服务器，也可直接打开 `dist/index.html`。直接打开时，浏览器和 API 服务需允许 `file://` 页面的存储与跨域请求。

## 功能

- 多会话、自动标题、重命名与删除；编辑提问、重新生成和切换消息分支。
- 流式回答、深度思考、智能搜索、图搜结果缩略图、链接阅读与来源引用；支持停止和符合条件的继续生成。
- 附件上传、粘贴与拖拽，语音输入和回复朗读；移动端录音时输入框首行显示实时频谱。
- Android 应用内可直接拍照并将照片添加为对话附件；首次拍照时需允许相机权限。
- Markdown、代码高亮、KaTeX 公式和 Mermaid 图表。
- 简体中文与英文、浅色与深色主题、移动端布局、位置设置、历史导入导出。

## 数据

API Key 和基础设置保存在本机；Android 版 API 配置和基础设置使用 Android Keystore 加密后保存在应用私有文件中，不在 WebView localStorage 中留存明文。会话及附件原件仅在本次运行期间保存在内存中，不会写入 IndexedDB，也不会生成自动备份；关闭或刷新应用后会清空。旧版本遗留的对话数据会在启动时清理。发送对话、上传附件和使用语音功能时，相应内容会提交给配置的 API 服务。

设置中的历史导入导出使用 ZIP 格式。导入会在确认并校验成功后替换内存中的全部会话和附件；导出包含会话与当前可用的图片原件，不包含 API Key、设置或非图片附件原件。手动导出由浏览器或系统下载处理，不会自动保存。Android 会把由 Android Keystore 加密的 API 配置副本保存在应用私有目录 `deepseek-chat/api后端/`。格式与保留范围见[历史导入导出](src/services/chat/history/README.md)。

## 与官方 App 的区别

[DeepSeek 官方 App 公告](https://www.deepseek.com/en/news/deepseek-app/)介绍了账号登录、跨设备同步对话、深度思考、联网搜索以及上传文件并提取文本等功能。本项目是独立的 API 客户端，移动端参考了公开交互方式，但不提供官方账号登录或云端历史同步；关闭应用后对话不会保留，如需保存请通过设置手动导出。

设置 → 数据管理 → 删除所有对话，会在确认后清空内存中的全部会话、附件原件和未发送的草稿，停止正在生成的回复并回到新对话。API Key 和其他设置保留，已上传到 API 服务的文件不受影响。

## 私有 API 后端

如不希望在手机或浏览器保存 DeepSeek API Key，可部署仓库中的轻量 Node.js 网关（Node.js 22+，无需额外依赖）：

1. 将 `backend/.env.example` 复制为 `backend/.env`，设置 `DEEPSEEK_API_KEY` 和高强度随机 `APP_PASSWORD`。不要提交 `.env`。
2. 在服务器运行 `pnpm backend:start`，并通过 HTTPS 将网关公开；`GET /health` 可用于健康检查。部署平台也可以直接设置同名环境变量。
3. 在应用「设置 → 数据管理」填写网关根地址（例如 `https://chat-api.example.com`），保存后输入 `APP_PASSWORD`。网关密码保存在应用本地配置中；Android 会额外在 Keystore 加密后备份。DeepSeek API Key 只由后端读取。更换地址会清除已保存的 API Key。
4. `APP_ORIGINS` 可配置逗号分隔的网页来源；Android WebView 的 `https://localhost` 已默认允许。网关仅转发应用使用的 API 路径，不保存聊天记录；会话仅保留在手机浏览器的内存中。

运行 `pnpm backend:test` 可执行网关鉴权和转发测试。

## Android APK

推送代码后，GitHub Actions 会自动构建 Android Debug APK。打开仓库的 Actions → Build Android APK，下载 `deepseek-chat-android` 工件中的 `app-debug.apk`，安装到 Android 手机上即可。此 APK 用于个人安装和测试，不是 Play Store 发布版。应用会定期检查本仓库的 GitHub Release；发现新 APK 后提示通过国内镜像或 GitHub 官方地址下载。Android 仍要求用户确认安装。

创建与 `package.json` 版本一致的 `v*` 标签会触发签名 Release APK 构建并上传到 GitHub Release，也可在 Actions 中手动运行 Publish Android APK 并选择现有标签。首次使用前，仓库管理员需创建并安全保管签名 keystore，配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` 四个 Actions secrets；配置后 Debug 与 Release 包会使用同一密钥。必须长期使用同一签名密钥，否则 Android 不允许覆盖安装升级。此前安装的临时签名 Debug APK 需在首次切换时先导出对话、卸载旧版并安装 Release APK。

本机开发需安装 Java 21、Android SDK 和 Node.js 22+：

```sh
pnpm install
pnpm exec cap add android
pnpm android:build
```

上面的本机构建命令适用于 Windows；macOS/Linux 在同步后运行 `cd android && ./gradlew assembleDebug`。

APK 输出于 `android/app/build/outputs/apk/debug/app-debug.apk`。聊天记录仅保留在内存中，关闭应用后清空；Android 端会把 API 配置副本保存在应用私有目录 `deepseek-chat/api后端/`。卸载应用会清除本机配置。

## 开发

| 命令          | 用途                |
| ------------- | ------------------- |
| `pnpm dev`    | 启动开发服务器      |
| `pnpm build`  | 构建到 `dist/`      |
| `pnpm type`   | TypeScript 类型检查 |
| `pnpm lint`   | oxlint 检查         |
| `pnpm format` | oxfmt 格式化        |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

聊天默认使用 `deepseek-flash`，通过 Anthropic 兼容的 Messages / Files API 通信；语音使用 ASR / TTS 接口。请求使用搜索、链接阅读、标题和 `latest_reminder` 等扩展，接入服务需支持相应能力。附件实际支持的格式以服务端校验为准。

```text
src/
  app/                 应用布局、主题与全局样式
  components/          聊天、设置、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、本地存储与历史导入导出
    markdown/          Markdown 解析、代码高亮与图表
    speech/            录音与朗读
  utils/               通用工具
```

## 许可证

[MIT](LICENSE)。构建会将许可证复制到 `dist/LICENSE`，分发时请一并保留；第三方依赖遵循各自的许可证。
