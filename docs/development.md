# 开发手册

## 当前版本

`0.7.0` 增加 Windows x64 的 NVIDIA CUDA 自动推理，支持模型思考等级选择、连续语音对话和手动录音，本机与 DeepSeek 云端的识别、合成可独立切换。`0.7.1` 补齐插件管理器的展示信息（标题、描述、图标）和发布元数据。兼容目标为 Windows 桌面版 DSH `0.2.2-rc.5`（程序文件版本 `0.2.2.0`）。基线标签 `v0.1.0` 保留了只有 Host、麦克风和测试音检查的版本。

## 0.8.1 交互修复

- **连续对话可用云端识别**：选择「云端 · DeepSeek」后仍能开启连续对话；停顿后把整句 PCM 一次性提交，首字等待比本机流式长，但不再被禁用。本机流式识别仍提供增量字幕。
- **断句更稳**：Silero VAD 的静音判定由 160 ms 放宽到 300 ms，前端再按「断句等待」（灵敏/标准/稳健 ≈ 0.5/0.8/1.2 秒）要求连续静音才提交。停顿后 1.2 秒内重新开口会合并进同一轮，不再把一句话切成两段。
- **上下文进度改为工作集**：进度条显示「摘要 + 未归档对话」的估算占用，压缩后立即下降；本轮请求输入单独显示在下方。
- **上下文紧张不再直接失败**：预算不足时先自动压缩，再用最小上下文回答；只有人格或单轮输入真的超过窗口时才报明确错误。
- **口头维护命令更宽松**：「压缩/精简/缩短上下文」「沉淀/整理/保存记忆」允许“请、帮我、麻烦”等前后缀，回复会报告压缩前后的占用数字；带“不要/别/先不”的否定说法不会触发。

## 0.8.11 文字输入与语音开关

- **语音识别可关闭**：「语音识别」新增「关闭（只用文字输入）」；关闭后连续对话和录音按钮禁用，只剩文字发送。
- **语音合成可关闭**：「语音合成」新增「关闭（只显示文字）」；关闭后服务端不做 TTS，回复只以文字流式显示，不再产生音频事件。
- **文字输入框**：对话区新增输入框，直接打字发送，完全绕过 ASR；回复的显示、会话记录、记忆沉淀与语音模式一致。TTS 开启时文字消息的回复同样会播报。

## 0.8.10 会话记忆与用户画像分离

- **会话记忆**：每次沉淀把新对话写成 50–200 字的概括，不再另存短摘要；列表直接展示全文，可编辑、忘却、转存知识库。
- **用户画像**：一份长期维护的固定档案，沉淀时把新特征与已有条目比较，重复或近似的自动跳过（本地近似判定 + 提示词约束）；在记忆页单独成块显示，可手动增删。
- **画像进入上下文**：每轮对话把画像（受预算限制）注入系统提示，让桌宠理解用户，但不逐条复述。
- **迁移**：旧版「模型提炼」记忆会在启动时转成画像条目并从记忆列表移除。

## 0.8.9 会话纪要

- **沉淀的主体改成会话纪要**：模型读入这一段的用户话语与桌宠回答，写出一份 80–200 字的纪要（谈了什么、结论、待办），摘要取话题列表。下次对话检索到它，桌宠就能提到之前聊过什么。
- **个人事实成为附带类别**：模型仍然会顺带提炼用户明确说过的长期个人信息，标为「模型提炼」；规则抽取的明确自述仍标为「用户自述」。
- **记忆类型**：会话纪要（digest）、模型提炼（fact）、用户自述（explicit）、话题观察（observation），面板分别标注。

## 0.8.8 重新抽取入口

- 记忆页新增「重新抽取全部对话」：只把游标重置为 0，已沉淀的记忆保留，同名条目会被去重。用于某次抽取结果为空、或想换模型重新整理历史时。

## 0.8.7 抽取健壮性

- **模型输出不可解析时不再静默丢结果**：模型没有返回 JSON 数组时，自动对同一批对话用规则兜底；模型明确返回 [] 时尊重它的判断。
- **提高抽取成功率**：沉淀请求的输出上限从 700 提升到 1200 tokens，提示词要求只输出 JSON 数组。
- **保留空的运行记录**：清理已删除记忆的引用时，「最近一次新增」在没有条目后隐藏，但「最近一次运行」仍保留时间与空结果，便于判断是“跑过但没找到”还是“没跑过”。

## 0.8.6 沉淀回执修正

- **删除记忆后不再显示幽灵条目**：忘却、归档或过期删除记忆时，同步从「最近一次新增」里移除对应 id；启动时也会清理旧数据里指向已删除记忆的引用。
- **回执直接带摘要**：「最近一次新增 N 条（时间）」后面直接列出前三条摘要，不必再到列表里找。

## 0.8.5 增量沉淀

- **只抽取没处理过的对话**：每个 Agent 保存一个游标 `digestThrough`，沉淀只读取游标之后的对话；完成后游标推进，同一段对话不会被反复送给模型。
- **没有新对话就不调用模型**：定时器只在「有待处理对话且间隔已到」时触发；手动按钮显示待沉淀轮数，没有积压时按钮直接禁用并提示“没有新的对话需要沉淀”。
- **积压分批处理**：每批最多 120 轮或 6000 字符，一次运行最多 5 批，每批完成后立即落盘；运行期间新说的话留给下一轮，不会让单次请求无限变长。
- **修复多 Agent 误用**：此前自动沉淀遍历所有 Agent 却总是抽取“当前 Agent”，现在按各自的游标处理各自的对话。

## 0.8.4 模型沉淀与可配置间隔

- **模型沉淀**：点「立即沉淀记忆（模型）」或说「沉淀记忆」时，用当前对话模型从最近 40 轮用户话语中抽取长期记忆（JSON 数组，含摘要）。请求在后台执行，不占用也不打断正在进行的语音轮次；完成后记忆面板显示新增条目。
- **自动沉淀间隔可配置**：在「智能体与人格」里选择关闭 / 10 分钟 / 30 分钟 / 1 小时 / 3 小时。到点且空闲时在后台执行一次模型沉淀；没有可用模型时退回原来的规则抽取。
- **记忆类型**：新增「模型沉淀」类型；摘要优先使用模型给出的短句，缺失时本地截断。规则抽取（请记住 / 我是…）仍保留，作为即时保存与兜底。

## 0.8.3 记忆沉淀

- **手动沉淀的结果不再被覆盖**：只有真正新增条目时才记录“最近一次新增”，自动沉淀的空批次不会把它冲掉。
- **区分“本次”和“最近”**：点击「立即沉淀记忆」时，本次有新增就列出条目；本次没有则显示“最近一次新增 N 条（时间）”及摘要，并提示可用“请记住：…”直接保存。
- **补充自述句式**：规则新增“我喜欢/我不喜欢/我住在/我来自/我打算/我计划/我想要/我需要/我在学/我工作”等，更多日常自述能被识别。

## 0.8.2 显示与记忆

- **云端识别的字幕**：整句识别完成后，服务端在回复流里先发一个 `transcript` 事件，界面立即显示“你说”的内容，不必等整段播报结束。
- **记忆摘要与沉淀回执**：每条记忆按本地规则生成一行摘要（不调用模型），记忆列表以摘要为主行、原文在下方可编辑；「立即沉淀记忆」会报告本次新增的条数与摘要，并给这些条目打上「本次新增」标记，同时显示最近一次沉淀的时间与数量。

从 DSH 侧栏打开「语音桌宠」，确认模型并点击「开启连续对话」。授权麦克风后可以直接开口。本机检测到说话结束就提交当前这一轮，播报后继续聆听。人声检测使用 160 毫秒的静音判定窗口。开启「说话打断播报」时，桌宠可在播报中检测新一轮人声并停止当前声音。播放器申请系统回声抑制，实际表现取决于麦克风、扬声器和摆放。关闭打断后，桌宠会在播报结束再接收新的语音。

「开始录音」和「结束并发送」用于手动控制。两个模式均已移除了 15 秒自动提交。连续对话开启期间，麦克风持续启用，点击「关闭连续对话」即可释放。

## 模型思考等级

在「语音设置 → 思考等级」选择。DeepSeek 提供「关闭」「低」「高」和「最高」。默认「跟随 DSH」，菜单会显示 DSH 提供的默认等级。选择保存在当前 DSH 界面中，按服务商和模型分别记忆。连续对话的聆听阶段可以切换，下一次提交使用新设置。

`voice-routes.ts` 调用 DSH 的 `llm.resolveModelInfo` 获取所选模型的等级，接收显式等级时再次确认该模型支持。`voice-turn-api.ts` 将显式选择带入整轮请求，`agent.ts` 将其传给 `ctx.llm.stream`。同一轮调用本机时间工具后，模型的第二次请求也使用同一等级。切换等级只影响模型生成，端到端等待还包含识别、网络和语音合成。

## Agent 闭环

右侧「人格提示词」可设置一份人格。保存时清空当前对话，下一轮使用新提示词。留空保存可恢复默认人格。点击「开启新对话」只清空最近对话。

- 人格保存在 DSH 数据目录下的 `dsh-voice-pet/agent.json`。最近 6 轮转写和回复只保存在当前 Host 内存，退出 DSH 后清空。
- `src/host/agent.ts` 组装人格、近期对话和本轮转写，再经 `ctx.llm.stream` 发给当前模型。模型需要当前日期或时间时，可调用一次 `get_local_time`。插件读取本机系统时间，将结果交回模型组织回复，面板会标注已查询本机时间。
- 切换本机或云端语音引擎可继续同一段对话。对话模型会收到人格、相关轮次文本以及需要使用的工具结果。云端 ASR 和 TTS 各自处理本轮录音与待播报文本。

可以先保存「你叫小墨，每次称呼我为队长」，再说「我喜欢天文」，下一轮问「我刚才说喜欢什么」。问「现在几点」可验证工具调用。在界面开启新对话后，检查旧话题是否清空。

## 一轮对话经过哪些代码

1. `VoiceConversation.tsx` 管理模式、按钮、设置和会话文字。手动模式由 `voice-audio.ts` 收集 PCM，连续模式由 `continuous-voice.ts` 管理麦克风、识别队列和播报打断。
2. `microphone-worklet.js` 连续生成 96 毫秒的 16 kHz 单声道 PCM 帧。`listen-routes.ts` 在本机 Host 调用独立语音子进程的 Silero VAD，并只回传人声判定。麦克风的预采样帧用于保留开头。
3. `voice-activity.ts` 收到本机人声检测的首个结束判定时立即提交本轮。每累计约 24 秒切出一段识别，边界保留 288 毫秒重叠。`voice-turn-api.ts` 按顺序收集转写，提交整轮文本。持续讲话时，可在后台先识别长句片段。
4. `voice-routes.ts` 处理转写、整轮提交和取消。Agent 经 `ctx.llm.stream` 调用模型，TTS 合成完整的回答后返回 WAV，再由 `voice-audio.ts` 播放。如果合成失败，仍显示模型答复。取消一个仍在生成的轮次会停止等待该回答。

VAD 始终在本机运行。本机 ASR 时录音只在电脑内传递。选择云端 ASR 时，识别用的语音片段会提交给 DeepSeek。选择云端 TTS 时，待播报的文字会提交给 DeepSeek。对话模型接收完整转写和上下文。录音缓冲和会话字幕存于内存，停止连续对话或卸载面板时释放录音设备。插件卸载时退出语音子进程。

## 本地模型和自动检查

~~~powershell
Set-Location E:\MyDIY\dsh_plg
npm ci
npm run setup:models
npm run check
npm run smoke -- --speech
~~~

| 命令 | 用途 |
| --- | --- |
| `npm ci` | 按锁文件安装开发依赖和 sherpa-onnx 原生运行时 |
| `npm run setup:models` | 下载约 310 MB 的两个官方模型归档，逐个验证 SHA-256 后解包到 `%USERPROFILE%\.dsh\dsh-voice-pet\models`。执行需要 Python 和 curl，模型安装后可重复运行 |
| `npm run typecheck` | 检查 TypeScript |
| `npm run build` | 生成 `dist/host.js`、`dist/client.js`、`dist/microphone.js` 和 `dist/speech-worker.js` |
| `npm run smoke` | 检查本机路由、静音检测、分段转写、思考等级、轮次取消、语音协议、人格、时间工具和客户端加载，运行前先构建 |
| `npm run smoke -- --speech` | 用中文样本验证 CPU 上的 VAD、ASR、模型接口和 Kokoro WAV，模型回答使用固定测试替身 |
| `npm run smoke -- --gpu` | GPU 组件安装后，验证真实 ASR 和 TTS 走 CUDA |
| `npm run check` | 依次执行类型检查、构建和基础冒烟 |
| `npm pack` | 自动重建并生成本地安装包 |

本机 ASR 使用 SenseVoice int8 离线接口，播报可从已安装的 Kokoro 中文音色中选择。 [SenseVoice 模型发布](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) · [Kokoro 模型文档](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/kokoro.html)

Silero VAD 模型随插件包分发，路径为 `assets/silero_vad.onnx`，文件 SHA-256 为 `9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6`。MIT 许可随包提供。 [sherpa-onnx Silero VAD](https://k2-fsa.github.io/sherpa/onnx/vad/silero-vad.html)

模型目录可用 `DSH_VOICE_PET_MODELS` 覆盖，安装命令与 DSH Host 需采用相同值。SenseVoice 和 Kokoro 单独安装，npm 插件归档中包含代码、VAD 模型和依赖声明。安装脚本在模型目录记录标准 Node.js 的路径，DSH 用它启动语音子进程，避免 Electron 的原生音频缓冲区限制。Node.js 移动位置后重新运行安装脚本即可刷新路径。

## 本机 GPU 加速

装好基础本机语音模型后，在语音设置选择本机 SenseVoice 或 Kokoro。页面会检测 Windows x64 上的 NVIDIA CUDA 显卡，检查 CUDA 12 与 cuDNN 9 库，再显示「安装 GPU 加速组件」。该按钮下载约 1.6 GB 的 ONNX Runtime CUDA 推理库和两个浮点模型，按 SHA-256 校验后保存到模型目录的 `runtimes/`。可在下载期间继续使用 CPU。

插件先检查 CUDA Toolkit 和进程路径，再查找已登记或可发现的 Conda 环境中的 Torch 库。可选环境变量 `DSH_VOICE_PET_CUDA_PATH` 用分号指定优先检查的 CUDA 或 cuDNN DLL 目录。每段识别和每次合成使用独立的语音子进程，GPU 模式优先使用显存较大的兼容 NVIDIA 显卡。系统路径由启动语音子进程时临时设置。

安装后，配置符合条件的本机模型会自动尝试 GPU。面板独立显示上次 ASR 和 TTS 实际使用的设备。初始化、推理失败或超时时在 CPU 上重试当次请求，并在当前插件进程中继续使用 CPU 处理该阶段。也可给 DSH Host 设置 `DSH_VOICE_PET_DEVICE=cpu` 强制走 CPU。当前加速后端为 Windows x64 NVIDIA CUDA，其他设备走 CPU。ONNX Runtime 可能按算子能力在 GPU 与 CPU 间分配同一张计算图。 [ONNX Runtime CUDA](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html)

CPU 路径使用已有 INT8 模型。CUDA 路径使用同版本的浮点权重，避免量化算子大量回落到 CPU 以及数据传输拖慢推理。显存和短句延迟随设备变化，首次调用还要加载权重。 [SenseVoice 浮点模型](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) · [Kokoro 浮点模型](https://huggingface.co/csukuangfj/kokoro-multi-lang-v1_1)

## 切换为 DeepSeek 云端语音

打开语音桌宠右侧的「语音设置」。识别、合成可分别选择「云端 · DeepSeek」。选择云端合成后可以切换 Stella 和 Tide。切换结果保存在当前 DSH 界面中。

插件会读取 DSH 模型设置中的 DeepSeek API Key。有桌宠专用密钥时优先使用它，可在语音设置中配置或移除。密钥交给 DSH 的本机凭据存储管理，浏览器只读配置状态；DeepSeek Account 的聊天登录依旧用于所选的对话模型。云端服务按 API 用量计费。 [DeepSeek ASR](https://api-docs.deepseek.com/api/asr/) · [DeepSeek TTS](https://api-docs.deepseek.com/guides/tts/)

接口由 `deepseek-speech.ts` 调用。ASR 使用 16 kHz WAV 的 multipart 文件上传；TTS 请求 24 kHz PCM，和本机合成一样封装为 WAV，再给前端播放。云端配置或请求失败时，面板会提示错误。本地和云端两条路径都保留显式选择。

## 验证状态

0.7.0 在 GTX 1650（4 GB）上自动发现 Conda `yolo2` 的 CUDA/cuDNN 库，在独立 DSH Web 实例验证了真实模型的语音对话和 CUDA 状态显示。热机测试中，同一份语音样本的 SenseVoice 推理约由 0.28 秒降至 0.07 秒，同一句 Kokoro 合成约由 5.7 秒降至 0.25 秒。CPU 使用 INT8 权重，GPU 使用浮点权重。独立测试目录用不兼容的 CUDA DLL 触发故障，ASR 和 TTS 都在 CPU 完成了同一请求。

0.6.1 在独立 DSH Web 实例用模拟麦克风测得，中文语音样本结束后约 0.45 秒发起 ASR 请求。模型回复正常播报，播报后恢复聆听。

0.6.0 在独立 DSH Web 实例使用真实 DeepSeek 模型验证了连续对话在聆听时从「低」切到「关闭」，手动录音也使用所选等级。验证了切换模型时分别读取偏好，以及刷新页面后恢复选择。

0.5.0 在独立 DSH Web 实例用模拟麦克风验证了 30 秒连续发言分段识别并只提交一轮、播报中说话打断、播报结束后自动续听、停止后释放麦克风，以及超过 15 秒的手动录音。也用真实 DeepSeek ASR、对话模型和 TTS 验证了两轮免按键对话，并测试了关闭打断时对播报期间的输入处理。实际扬声器到麦克风的回声抑制需要在使用设备上验证。

Agent 版另外在独立 DSH Web profile 用真实 DeepSeek 模型验证了自定义称呼、追问前文、本机时间工具和 WAV 输出。自动检查覆盖了保存人格、清空对话及重启后读回人格。测试语音来自合成样本。

在 Windows DSH 桌面版中确认了识别、合成和音色选择。通过真实的 DeepSeek ASR、DSH 中的对话模型与 DeepSeek TTS 跑通了中文样本，测试用浏览器的模拟麦克风和静音输出完成采播。另用本机语音冒烟测试验证了 SenseVoice 与 Kokoro 路径。

## 安装到 DSH 桌面版

首次使用应先打开过 DSH 初始化桌面 profile。安装或升级前从 DSH 的「应用 → 退出」完全关闭程序。

~~~powershell
Set-Location E:\MyDIY\dsh_plg
npm run setup:models
npm run check
npm pack
$dshCli = 'F:\DeepseekHarnessWindows\resources\runtime\cli\bin\dsh.cmd'
$pluginPackage = (Resolve-Path -LiteralPath '.\dsh-voice-pet-0.8.11.tgz').Path
& $dshCli plugin --profile desktop add $pluginPackage
~~~

上面的 `dsh.cmd` 路径按开发机填写。插件已发布到 npm（<https://www.npmjs.com/package/dsh-voice-pet>），也可以跳过打包，直接执行 `& $dshCli plugin --profile desktop add dsh-voice-pet`。装好后重新打开 DSH。确认「语音桌宠」出现，模型列表可用，开启连续模式，说两轮，中间等桌宠一次说完、另一次尝试在播报时接话，再核对转写、回答和播报。也可用底部三个设备检查按钮排查 Host、麦克风和扬声器。 [DSH 打包与安装插件](https://deepseek-harness.github.io/deepseek-harness/develop/basic/publish) · [桌面 CLI 及 profile 管理](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md)

想回到基线时，完全退出 DSH，再用相同命令安装 `dsh-voice-pet-0.1.0.tgz`。Git 中可用 `git show v0.1.0` 查看基线。

## 调试顺序

| 现象 | 先看哪里 |
| --- | --- |
| 侧栏找不到插件 | 确认已安装到 `desktop` profile 并重启。核对 `package.json`、`cordis.patch.yml` 和 `src/client/index.ts` |
| 模型列表为空 | 先确认 DSH 内已配置并能使用模型。切换服务商后点「刷新」，检查 `/voice-pet/v1/models` |
| 提示本机模型未就绪 | 执行 `npm run setup:models` 后点「刷新」，检查 `src/host/model-files.json` 和模型目录 |
| 录音权限失败或采不到声音 | 使用面板「检查麦克风」，再检查 Windows 输入设备，关注 `src/client/voice-audio.ts` 和 `src/client/continuous-voice.ts` |
| 外放声被误判为用户开口 | 关闭连续对话，在设置里取消「说话打断播报」，然后重新开启 |
| 转写正确，但模型没回复 | 看 DSH 模型是否可用，以及 `src/host/voice-routes.ts` 的模型调用与取消 |
| 云端语音提示无权限或请求过多 | 打开语音设置查看密钥来源，核实是 DeepSeek API Key 并检查所选服务的额度。云端接口实现见 `src/host/deepseek-speech.ts` |
| 已有文字回答，但没有声音 | 试「播放测试音」。设备正常时，关注 `speech-worker.ts` 的本机合成和 `voice-audio.ts` 的播放 |

后续设计可参照相邻项目目录中的 [DSH 纯软件语音桌宠技术实现路线](../../工程文档/06-DSH纯软件语音桌宠技术实现路线.md)。
