# chat-demo

English | [简体中文](README.zh-CN.md)

A static chat demo powered by the DeepSeek API. No application backend is required: the browser connects directly to the configured API service.

You can [try the app online](https://deepseek-ai.github.io/chat-demo/) or download the archive from [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases), extract it, and double-click `index.html` to use it locally without installation or a build. Enter your API key in Settings before your first chat.

## Getting started

Install Node.js 22.12+ and pnpm, then run:

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm dev
```

Open http://localhost:8090.

To build the static site:

```sh
pnpm build
```

The output is written to `dist/`. Deploy it to a static web server or open `dist/index.html` directly. Opening the file directly requires browser support for storage on `file://` pages and an API service that permits their cross-origin requests.

## Features

- Multiple conversations with automatic titles, renaming, and deletion; edit prompts, regenerate replies, and switch between message branches.
- Streaming replies, deep thinking, smart search, image search results with thumbnails, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. A live audio spectrum appears in the first row of the input area while recording on mobile.
- On Android, take a photo in the app and add it directly as a chat attachment; camera permission is requested the first time.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.

## Data and storage

Your API key and basic settings are stored locally. On Android, API profiles and basic settings are stored in the app's private files encrypted with Android Keystore instead of WebView localStorage. Conversations and original attachments are kept only in memory for the current app session: they are not written to IndexedDB or backup files, and closing or refreshing clears them. Legacy chat data from older versions is removed at startup. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

History import and export in Settings use ZIP archives. After confirmation and successful validation, importing replaces all conversations and attachments currently in memory. Exports include conversations and locally available original images, but exclude API keys, settings, and original non-image attachments. Manual exports are downloaded by the browser or system and are not saved automatically. See the [history import/export documentation (Chinese)](src/services/chat/history/README.md) for the archive format and preservation details.

## Official app comparison

The [official DeepSeek app announcement](https://www.deepseek.com/en/news/deepseek-app/) describes account sign-in, cross-device chat history, Deep-Think, web search, and file upload with text extraction. This independent API client follows some of the public mobile interaction patterns, but it does not provide official account sign-in or cloud history sync. Chats are not retained after the app closes unless you export them.

Settings → Data → Delete all chats clears all in-memory conversations, original attachments, and unsent drafts after confirmation. It stops ongoing replies and returns to a new chat. Your API key and settings are preserved; files already uploaded to the API service are not deleted.

## Private API gateway

To keep the DeepSeek API key off the phone and browser, deploy the lightweight Node.js gateway in `backend/` (Node.js 22+, no additional dependencies):

1. Copy `backend/.env.example` to `backend/.env` and set `DEEPSEEK_API_KEY` and a strong random `APP_PASSWORD`. Never commit `.env`.
2. Run `pnpm backend:start` on a server and expose it over HTTPS. `GET /health` is available for health checks. Deployment platforms can set the same environment variables directly.
3. In Settings → Data, enter the gateway root URL (for example, `https://chat-api.example.com`), save it, and enter `APP_PASSWORD`. The gateway password is stored in the app's local configuration; the DeepSeek API key is read only by the backend. Changing the URL clears any previously saved API key.
4. Set `APP_ORIGINS` to a comma-separated list of web origins when needed. `https://localhost` for the Android WebView is allowed by default. The gateway only forwards the API routes used by the app and does not retain chat history; conversations remain only in the phone browser's memory.

Run `pnpm backend:test` to test gateway authentication and proxying.

## Android APK

Pushing code automatically builds an Android Debug APK with GitHub Actions. Open the repository's Actions → Build Android APK workflow and download `app-debug.apk` from the `deepseek-chat-android` artifact. This APK is for personal installation and testing, not Play Store release.

For local development, install Java 21, the Android SDK, and Node.js 22+:

```sh
pnpm install
pnpm exec cap add android
pnpm android:build
```

The local build command above is for Windows. On macOS/Linux, sync the project and run `cd android && ./gradlew assembleDebug`.

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Chat history is kept in memory only and is cleared when the app closes. On Android, API profiles are copied to the app-private `deepseek-chat/api后端/` directory. Uninstalling the app deletes local configuration.

The app periodically checks this repository's GitHub Releases and offers the APK download from a China mirror or GitHub. You can also view the current version and check manually in Settings → Version & updates. Android still requires the user to confirm installation. Pushing a `v*` tag matching `package.json` builds a signed release APK and uploads it to the Release; the workflow can also be run manually for an existing tag. Create and securely retain a signing keystore, then configure the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. After configuration, both Debug and Release APKs use the same key. Keep it unchanged for upgrade compatibility. Existing Debug APKs signed with temporary runner keys require a one-time chat export, uninstall, and Release APK install.

## Development

| Command              | Description                              |
| -------------------- | ---------------------------------------- |
| `pnpm dev`           | Start the development server             |
| `pnpm build`         | Build into `dist/`                       |
| `pnpm type`          | Run TypeScript type checks               |
| `pnpm lint`          | Lint with oxlint                         |
| `pnpm format`        | Run oxfmt                                |
| `pnpm backend:start` | Start the API gateway                    |
| `pnpm backend:test`  | Test gateway authentication and proxying |

[rspack.config.ts](rspack.config.ts) uses `https://api.deepseek.com` by default. Use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses `deepseek-flash` by default through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

```text
src/
  app/                 Application layout, themes, and global styles
  components/          Chat, settings, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage, and history import/export
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
```

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.
