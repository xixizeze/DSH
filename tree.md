# 工程目录与阅读顺序

仓库源码在 `src/`。写的是 TypeScript，构建后 DSH 运行 `dist/` 里的 JavaScript。`.ts` 是普通代码，`.tsx` 可以在函数里写类似 HTML 的 React 界面，`.mjs` 是直接由 Node.js 执行的 JavaScript 模块。

## 五个优先看的源码

| 顺序 | 文件 | 阅读时找什么 |
| --- | --- | --- |
| 1 | [src/client/VoiceConversation.tsx](src/client/VoiceConversation.tsx) | 从「开启连续对话」和「开始录音」两个入口，看按钮、状态、设置和字幕怎样连接 |
| 2 | [src/client/continuous-voice.ts](src/client/continuous-voice.ts) | 看麦克风帧怎样送到人声检测、何时打断播报、何时重新聆听 |
| 3 | [src/client/voice-activity.ts](src/client/voice-activity.ts) | 看开口、停顿、预录音和长句分段怎样控制 |
| 4 | [src/host/voice-routes.ts](src/host/voice-routes.ts) | 看 `transcribe` 怎样返回转写，`turn` 怎样调用模型与语音合成 |
| 5 | [src/host/speech-worker.ts](src/host/speech-worker.ts) | 看人声检测、识别和合成的参数，调整本机语音模型和音色时重点看这里 |

想先了解手动录音，从面板的 `finish` 进入，再看 [voice-audio.ts](src/client/voice-audio.ts) 和 [voice-turn-api.ts](src/client/voice-turn-api.ts)。人格和记忆在 [agent-workspace.ts](src/host/agent-workspace.ts)。聊天自动调用工具先读 [voice-routes.ts](src/host/voice-routes.ts) 和 [native-work.ts](src/host/native-work.ts)。

研究 0.21.0 陪伴模式，先对照 [共享设置](src/shared/companion.ts) 和 [陪伴面板](src/client/Companion.tsx)，再看 [宿主管理](src/host/companion.ts)、[活动处理](src/host/activity.ts) 和 [Windows 窗口助手](windows/Glance.cs)。桌宠休闲和快捷方式整理使用各自的入口，详见[开发手册](docs/development.md)。

## 文件树

~~~text
dsh_plg/
├── .gitattributes
├── .gitignore
├── LICENSE
├── README.md
├── tree.md
├── package.json
├── package-lock.json
├── tsconfig.json
├── cordis.patch.yml
├── icon.svg
├── locale/
│   ├── en.json
│   └── zh.json
├── assets/
│   ├── xiaolan/
│   │   ├── manifest.json
│   │   └── sprites/
│   ├── silero_vad.onnx
│   └── SILERO-VAD-LICENSE
├── docs/
│   ├── agent-workspace.md
│   ├── agent-workspace-plan.md
│   ├── dsh-agent-integration.md
│   ├── streaming.md
│   ├── team.md
│   └── development.md
├── windows/
│   ├── Glance.cs
│   ├── PetHost.cs
│   ├── PetWindow.cs
│   ├── PetChat.cs
│   ├── PetLeisure.cs
│   ├── PetArt.cs
│   ├── CatArt.cs
│   ├── PenguinArt.cs
│   └── DeepSeekArt.cs
├── scripts/
│   ├── build.mjs
│   ├── build-glance.mjs
│   ├── build-pet.mjs
│   ├── GlanceFixtures.cs
│   ├── PetFixtures.cs
│   ├── companion-smoke.mjs
│   ├── scene-smoke.mjs
│   ├── continuous-smoke.mjs
│   ├── markdown-smoke.mjs
│   ├── package-smoke.mjs
│   ├── pet-smoke.mjs
│   ├── shared-chat-smoke.mjs
│   ├── streaming-smoke.mjs
│   ├── team-smoke.mjs
│   ├── tidy-smoke.mjs
│   ├── workspace-smoke.mjs
│   ├── workspace-ui-smoke.mjs
│   ├── work-smoke.mjs
│   ├── setup-models.mjs
│   └── smoke.mjs
└── src/
    ├── client/
    │   ├── index.ts
    │   ├── VoicePetPanel.tsx
    │   ├── AccelerationSettings.tsx
    │   ├── AgentSettings.tsx
    │   ├── Companion.tsx
    │   ├── companion-styles.ts
    │   ├── DesktopTidy.tsx
    │   ├── DesktopPet.tsx
    │   ├── desktop-pet-styles.ts
    │   ├── PetArt.tsx
    │   ├── TeamBar.tsx
    │   ├── TeamEditor.tsx
    │   ├── PlanEditor.tsx
    │   ├── WorkspacePanel.tsx
    │   ├── VoiceConversation.tsx
    │   ├── DshPrompt.tsx
    │   ├── WorkBar.tsx
    │   ├── SpeechSettings.tsx
    │   ├── SettingsDrawer.tsx
    │   ├── Markdown.tsx
    │   ├── markdown-render.ts
    │   ├── syntax.ts
    │   ├── streaming-api.ts
    │   ├── audio-check.ts
    │   ├── continuous-voice.ts
    │   ├── microphone-worklet.js
    │   ├── panel-api.ts
    │   ├── styles.ts
    │   ├── voice-activity.ts
    │   ├── voice-audio.ts
    │   └── voice-turn-api.ts
    ├── host/
    │   ├── index.ts
    │   ├── agent.ts
    │   ├── agent-workspace.ts
    │   ├── activity.ts
    │   ├── companion.ts
    │   ├── work-scene.ts
    │   ├── desktop-pet.ts
    │   ├── desktop-tidy.ts
    │   ├── team.ts
    │   ├── team-intent.ts
    │   ├── team-jobs.ts
    │   ├── team-planner.ts
    │   ├── knowledge-worker.ts
    │   ├── node-runtime.ts
    │   ├── retrieval.ts
    │   ├── reveal-route.ts
    │   ├── workspace-routes.ts
    │   ├── deepseek-speech.ts
    │   ├── http.ts
    │   ├── listen-routes.ts
    │   ├── model-files.json
    │   ├── speech-cuda.ts
    │   ├── streaming-asr-routes.ts
    │   ├── streaming-device.ts
    │   ├── streaming-output.ts
    │   ├── speech-process.ts
    │   ├── speech-worker.ts
    │   ├── dsh-interactions.ts
    │   ├── native-work.ts
    │   ├── work-files.ts
    │   ├── voice-routes.ts
    │   └── wave.ts
    └── shared/
        ├── companion.ts
        ├── desktop-pet.ts
        ├── desktop-tidy.ts
        ├── local-path.ts
        ├── team.ts
        ├── workspace.ts
        └── contract.ts
~~~

## 每个文件做什么

| 文件 | 用途 | 什么时候改 |
| --- | --- | --- |
| [.gitattributes](.gitattributes) | 为 Git 规定文本文件的换行方式 | 仓库需要不同的换行约定时 |
| [.gitignore](.gitignore) | 让 Git 忽略依赖、构建产物、归档与环境变量文件 | 新的工具开始生成临时文件时 |
| [LICENSE](LICENSE) | MIT 许可证，说明合作者可以修改和再分发 | 更换许可证时 |
| [README.md](README.md) | 项目简介和最快的本地检查步骤 | 启动或交付方式变化时 |
| [tree.md](tree.md) | 逐文件说明与建议阅读顺序，就是本页 | 新增、删除或移动文件时 |
| [package.json](package.json) | npm 工程清单。包含包名、版本、脚本、依赖和 DSH 包入口 | 改版本、依赖、脚本或 DSH 装配方式时 |
| [package-lock.json](package-lock.json) | npm 自动记录实际安装的依赖版本，供别人用 `npm ci` 复现 | 通过 npm 更新依赖时随之提交 |
| [tsconfig.json](tsconfig.json) | 定义 TypeScript 检查规则和可用 API | 构建目标或语言规则变化时 |
| [cordis.patch.yml](cordis.patch.yml) | DSH 装配清单，把插件 Host 插入对应 profile 的插件树 | 插件 ID 或宿主装配方式变化时 |
| [icon.svg](icon.svg) | 插件管理器里的图标，深色和浅色主题共用 | 更换图标时 |
| [locale/zh.json](locale/zh.json) | 中文标题和描述，插件管理器与设置页显示 | 改中文文案时 |
| [locale/en.json](locale/en.json) | 英文标题和描述，其他语言回退到这里 | 改英文文案时 |
| [assets/silero_vad.onnx](assets/silero_vad.onnx) | 包内的人声检测模型，用于连续模式 | 升级 Silero 模型版本时 |
| [assets/SILERO-VAD-LICENSE](assets/SILERO-VAD-LICENSE) | 模型自带的 MIT 许可 | 更换模型来源时 |
| [docs/dsh-agent-integration.md](docs/dsh-agent-integration.md) | 从 QQ 机器人借鉴 DSH 原生会话、工具调用与审批的接入方案 | 开发桌宠工作模式时 |
| [docs/development.md](docs/development.md) | 本地开发、真实 DSH 安装联调、故障定位及下一阶段说明 | 联调方式或研发阶段变化时 |
| [scripts/build.mjs](scripts/build.mjs) | 打包 Host 和客户端。前端包在运行时使用 DSH 提供的 React | 源码入口、产物路径或 DSH 客户端加载方式变化时 |
| [build-glance.mjs](scripts/build-glance.mjs) 和 [GlanceFixtures.cs](scripts/GlanceFixtures.cs) | 编译 Windows 窗口助手，用虚构窗口与合成图像检验采样和文字识别 | 改 Windows API、OCR 语言、隐私过滤或编译引用时 |
| [scene-smoke.mjs](scripts/scene-smoke.mjs) | 验证工作意图、临时目标和读屏追问 | 改跨窗口上下文或预览授权时 |
| [companion-smoke.mjs](scripts/companion-smoke.mjs) | 离线验证陪伴模式 | 改采样、提示、活动记录、读屏或主代理隔离时 |
| [tidy-smoke.mjs](scripts/tidy-smoke.mjs) | 注入模拟桌面，在临时目录测试整理与撤销 | 改移动前检查、确认机制或撤销记录时 |
| [build-pet.mjs](scripts/build-pet.mjs)、[PetFixtures.cs](scripts/PetFixtures.cs) 和 [pet-smoke.mjs](scripts/pet-smoke.mjs) | 编译桌宠、离屏绘制、模拟进程通信 | 改桌宠动作、空闲模式或设置持久化时 |
| [shared-chat-smoke.mjs](scripts/shared-chat-smoke.mjs) | 模拟主代理、多挂件和原生工作会话 | 改双向聊天、历史同步和隔离时 |
| [scripts/setup-models.mjs](scripts/setup-models.mjs) | 下载、校验和解包本机模型 | 更新模型下载流程时 |
| [scripts/work-smoke.mjs](scripts/work-smoke.mjs) | 用模拟宿主和真实临时目录检查会话隔离、恢复、工具边界及草稿拦截 | 修改工作模式后 |
| [scripts/smoke.mjs](scripts/smoke.mjs) | 快速检查 Host 状态路由和卸载、客户端包注册、侧栏点击与面板渲染 | 修改经过这些边界的行为时 |
| [src/client/index.ts](src/client/index.ts) | DSH 客户端入口，注册侧栏控制和主面板 | 增加面板入口或更改侧栏行为时 |
| [src/client/VoicePetPanel.tsx](src/client/VoicePetPanel.tsx) | React 面板，渲染按钮、状态和错误，发出 Host 检查请求 | 改用户能看到和点击的内容时 |
| [src/client/VoiceConversation.tsx](src/client/VoiceConversation.tsx) | 管理模型与思考等级选择、两种语音模式、设置、字幕与播报状态 | 改语音对话流程和交互时 |
| [Companion.tsx](src/client/Companion.tsx) 和 [companion-styles.ts](src/client/companion-styles.ts) | 管理陪伴设置、活动概览、读屏预览与解读 | 改陪伴面板或权限说明时 |
| [DesktopTidy.tsx](src/client/DesktopTidy.tsx) | 手动预览整理或撤销，逐项勾选并确认 | 改快捷方式清单、选择或确认交互时 |
| [DesktopPet.tsx](src/client/DesktopPet.tsx) 和 [desktop-pet-styles.ts](src/client/desktop-pet-styles.ts) | 三只桌宠的设置、预览、空闲选项与提醒 | 改桌宠面板时 |
| [src/client/AccelerationSettings.tsx](src/client/AccelerationSettings.tsx) | 显示设备、安装状态和上次 ASR/TTS 使用的后端 | 修改本机加速设置时 |
| [src/client/AgentSettings.tsx](src/client/AgentSettings.tsx) | 编辑、保存或恢复人格提示词 | 改人格设置表单时 |
| [src/client/Markdown.tsx](src/client/Markdown.tsx) | 聊天气泡的 Markdown 渲染组件，外链新标签页打开 | 修改消息渲染时 |
| [src/client/syntax.ts](src/client/syntax.ts) | 轻量语法高亮 tokenizer（js/py/sh/json/sql/css/html/yaml/diff） | 增加语言支持时 |
| [src/shared/local-path.ts](src/shared/local-path.ts) | 本地路径展开与允许根目录判断 | 调整路径识别/权限时 |
| [src/host/reveal-route.ts](src/host/reveal-route.ts) | 资源管理器定位路由（校验根目录后 explorer /select） | 修改路径权限时 |
| [src/client/markdown-render.ts](src/client/markdown-render.ts) | 自带 Markdown 解析器：白名单标签、链接放行、流式容错 | 调整 Markdown 语法支持时 |
| [src/client/SettingsDrawer.tsx](src/client/SettingsDrawer.tsx) | 设置抽屉：纵向分类放置语音、模型、智能体、记忆、知识库、上下文、存储和设备检查 | 调整设置分类或布局时 |
| [src/client/DshPrompt.tsx](src/client/DshPrompt.tsx) | 展示 DSH 审批和提问卡片，提交一次性答案 | 改授权界面时 |
| [src/client/WorkBar.tsx](src/client/WorkBar.tsx) | 切换默认工作区与项目目录，查看已有项目记录 | 改聊天中的项目设置时 |
| [src/client/SpeechSettings.tsx](src/client/SpeechSettings.tsx) | 本机或云端引擎选择、音色和密钥表单 | 改语音设置项或密钥操作时 |
| [src/client/panel-api.ts](src/client/panel-api.ts) | 发起面板 JSON 请求并整理人可读的错误 | 改面板的请求错误提示时 |
| [src/client/styles.ts](src/client/styles.ts) | 面板的色彩、录音控件、气泡和窄窗口布局 | 调整面板视觉与布局时 |
| [src/client/audio-check.ts](src/client/audio-check.ts) | 请求和释放麦克风，使用 Web Audio 播放本机测试音 | 处理权限、音频设备、采集或输出时 |
| [src/client/continuous-voice.ts](src/client/continuous-voice.ts) | 连接麦克风、人声判定、分段转写和播放，管理打断及资源释放 | 调整连续模式和打断流程时 |
| [src/client/microphone-worklet.js](src/client/microphone-worklet.js) | 在浏览器音频线程采样并输出固定大小的 PCM 帧 | 调整实时采样格式时 |
| [src/client/voice-activity.ts](src/client/voice-activity.ts) | 计算开口、停顿、预录音和长句分段 | 调整结束判定或分段行为时 |
| [src/client/voice-turn-api.ts](src/client/voice-turn-api.ts) | 调用转写、模型回复和取消接口，并合并分段文字 | 修改识别请求、合并规则或取消交互时 |
| [src/client/voice-audio.ts](src/client/voice-audio.ts) | 录制音频、生成 PCM 和播放 WAV | 改录音格式、重采样或播放实现时 |
| [src/host/index.ts](src/host/index.ts) | DSH Host 入口，装配和清理本地 HTTP 路由 | 接会话、模型或其他 Host 功能时 |
| [work-scene.ts](src/host/work-scene.ts) | 工作目标、最近活动、读屏口令和追问识别 | 改临时场景或读屏授权时 |
| [companion.ts](src/host/companion.ts) 和 [activity.ts](src/host/activity.ts) | 陪伴采样与活动处理、读屏和对话衔接 | 改采样间隔、活动分类、记录与分享范围时 |
| [windows/Glance.cs](windows/Glance.cs) | 查询合规的窗口应用名，单次读取前台窗口文字 | 改窗口筛选、空闲判断或 OCR 时 |
| [desktop-tidy.ts](src/host/desktop-tidy.ts) | 预览、核验一次性确认、移动快捷方式、记录撤销信息 | 改分组、路径校验与撤销时 |
| [desktop-pet.ts](src/host/desktop-pet.ts) 和 [PetWindow.cs](windows/PetWindow.cs) | 桌宠进程管理、设置和窗口行为 | 改桌宠状态、命令与通知时 |
| [windows/PetLeisure.cs](windows/PetLeisure.cs) | 本机空闲判断、打盹和接星星动画 | 改自动休闲条件、轮次和绘制时 |
| [team.ts](src/host/team.ts) 和 [team-jobs.ts](src/host/team-jobs.ts) | 语音交接、任务摘要和并行执行 | 调整派工与进度查询时 |
| [TeamBar.tsx](src/client/TeamBar.tsx) 和 [TeamEditor.tsx](src/client/TeamEditor.tsx) | 团队任务、语义开关和子代理设置 | 调整团队面板时 |
| [team-intent.ts](src/host/team-intent.ts) | 团队语义判断、成员校验和超时处理 | 调整切换提示词和输入范围时 |
| [src/host/agent.ts](src/host/agent.ts) | 保存人格和聊天记录，在缺少原生服务时提供简单对话和时钟工具 | 改对话上下文、人格存储或 Agent 工具时 |
| [src/host/deepseek-speech.ts](src/host/deepseek-speech.ts) | DeepSeek ASR/TTS HTTP 接入和 DSH 凭据引用 | 改云端语音接口、超时或错误信息时 |
| [src/host/http.ts](src/host/http.ts) | 限制路由请求来源和大小，统一读取请求与发送 JSON | 修改路由请求规则时 |
| [src/host/listen-routes.ts](src/host/listen-routes.ts) | 提供采样脚本和本机检测接口，维护连续会话的使用权和退出 | 修改连续模式的本机服务时 |
| [src/host/wave.ts](src/host/wave.ts) | 将 PCM 封装成 WAV，供上传或播报 | 改容器格式时 |
| [src/host/model-files.json](src/host/model-files.json) | 记录 ASR/TTS 的版本目录、校验值和所需文件 | 更换语音模型时 |
| [src/host/speech-cuda.ts](src/host/speech-cuda.ts) | 检测 NVIDIA GPU、查找 CUDA 库并下载验证独立推理环境 | 更新加速支持或浮点模型时 |
| [src/host/streaming-device.ts](src/host/streaming-device.ts) | 用自带音频测试 Zipformer，按显卡保存测速结果 | 调整流式 CPU / CUDA 选择策略时 |
| [src/host/speech-process.ts](src/host/speech-process.ts) | 启动、复用和取消语音子进程，CUDA 失败时回退 CPU | 改推理隔离、超时或取消行为时 |
| [src/host/speech-worker.ts](src/host/speech-worker.ts) | 用 sherpa-onnx 运行人声检测、本机识别和合成 | 改 ASR/TTS 引擎、参数或音色时 |
| [src/host/dsh-interactions.ts](src/host/dsh-interactions.ts) | 匹配请求编号、校验回答，处理拒绝、超时与取消 | 改交互协议时 |
| [src/host/native-work.ts](src/host/native-work.ts) | **原生聊天入口**，管理 DSH 预设、会话、文档工具和执行进度 | 调整原生 Agent 时 |
| [src/host/work-files.ts](src/host/work-files.ts) | 校验所选 Windows 工作目录 | 改目录选择条件时 |
| [src/host/voice-routes.ts](src/host/voice-routes.ts) | 提供模型列表、思考等级、转写、整轮文本、取消、TTS 和 Agent 接口 | 改模型选择、错误处理或对话顺序时 |
| [src/shared/contract.ts](src/shared/contract.ts) | Host 和客户端共享的常量与接口类型 | 修改双方都要使用的路由或数据字段时 |
| [companion.ts](src/shared/companion.ts)、[desktop-pet.ts](src/shared/desktop-pet.ts) 和 [desktop-tidy.ts](src/shared/desktop-tidy.ts) | 陪伴、独立桌宠与快捷方式整理的接口类型和选项 | 修改状态、选项和请求响应时 |

## 自动生成的内容

| 路径 | 来源与用途 |
| --- | --- |
| `.git/` | `git init` 创建。Git 在这里管理本地提交、分支和索引，通过 Git 命令使用 |
| `node_modules/` | npm 根据锁文件安装的开发依赖 |
| DSH 的 `dsh-voice-pet/agent.json` | 桌宠首次保存人格后写入，位于用户的 DSH 数据目录 |
| DSH 本机模型目录 | `npm run setup:models` 安装识别和合成模型，并记录标准 Node.js 路径，目录位于 DSH 数据区 |
| `dist/host.js` | `npm run build` 生成的 Host 插件入口，DSH 的 Node 环境加载它 |
| `dist/client.js` | `npm run build` 生成的客户端入口，DSH 的客户端模块加载器加载它 |
| `dist/microphone.js` | `npm run build` 生成的实时麦克风 AudioWorklet 脚本 |
| `dist/speech-worker.js` | `npm run build` 生成的本机语音推理子进程入口 |
| `dist/glance.exe` | 窗口助手，单次调用结束后退出 |
| `dist/desktop-pet.exe` | Windows WPF 桌宠，按角色启动独立进程 |
| `dsh-voice-pet-0.22.0.tgz` | `npm pack` 生成的安装归档，改版本后文件名也会变化 |
