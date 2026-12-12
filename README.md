# DSH 语音桌宠

运行在 Windows 上的 DeepSeek Harness 插件。支持免按键的连续语音对话、手动录音、人格提示词和本机时间查询。

仓库在 <https://github.com/xixizeze/DSH>。

## 原生 Agent 工作模式（0.10.0）

1. 在 DSH 侧栏进入「语音桌宠」，选择「工作模式」。首次使用粘贴本机项目目录，例如 `E:\MyDIY\dsh_plg`，点击「创建」。
2. 输入“读取 README.md 和 package.json，说明这个项目怎么运行测试”。也可以录音，转写后确认发送。界面会显示实际工具记录，任务完成后显示答案，按设置播报前 500 个字符。
3. 选择「新建会话」可以为同一个智能体添加不同项目。点击会话下拉框可切回旧任务。点击「返回聊天」回到原有对话。

工具仅支持浏览目录、读取和搜索普通文本，不支持写入和执行命令。文件片段、相关记忆和资料会提交给所选模型，DSH 会保留工作记录。请选择不含敏感信息的目录。工作模式不自动执行连续语音或识别草稿。原有聊天记忆单独保存。

## 聊天模式

在 DSH 侧栏打开「语音桌宠」，选择模型，点击「开始连续会话」。连续模式采用在线 ASR → 流式 LLM → 分段 TTS：边说边显示识别文字，说完后边生成边播报，麦克风持续监听。右侧可设置「说话打断播报」，默认为开启。点击「停止连续会话」释放麦克风。

也可点击「开始录音」，说完后点击「结束并识别」，确认文字后发送。连续模式使用新增的本机中英双语在线 Zipformer，保留模型状态增量识别；手动录音保留 SenseVoice / DeepSeek 云端识别，长录音分段转写。两种模式的回复都支持流式文本和分段音频，可选择本机 Kokoro 或 DeepSeek 云端合成。升级后先运行 `npm run setup:models` 下载新增在线模型，重新构建并安装插件。详见[流式链路说明](docs/streaming.md)。

选用本机 ASR 或 TTS 时，「本机推理加速」会显示可用设备。Windows x64 上的兼容 NVIDIA 显卡可以安装 CUDA 组件和浮点权重，装好后自动使用。发生驱动、库或显存错误时会回退到 CPU。详情见[开发手册](docs/development.md)。

连续识别可在「设置 → 语音设置 → 本机推理加速」点击「测试并选择流式识别设备」。插件用模型自带的样本比较 CPU 与 CUDA，按实测结果为 Zipformer 选择设备。无需打开麦克风。人声检测固定使用 CPU。

在「设置 → 模型与思考等级」可按模型选择。默认跟随 DSH，日常语音可以试「低」或「关闭」以缩短模型等待。连续对话显示「正在聆听」时也可切换，下一次提交生效。

在「设置 → 智能体与人格」编辑并保存人格。桌宠会按上下文预算参考近期对话。要换话题可以点「开启新对话」，已保存的人格仍会使用。

## 多智能体工作区（0.8.0）

在「设置」抽屉中管理智能体、知识库和记忆。支持独立 Agent 与人格、持久化会话、共享知识库挂载、TXT/MD/CSV/JSON/DOCX/PDF 文件上传和自动索引、可编辑长期记忆、手动/自动上下文压缩，以及窗口占用估算。语音中可直接说“压缩上下文”“沉淀记忆”。

首版采用本地词法检索、规则记忆和抽取式摘要，不依赖额外模型请求；原有流式语音和打断机制保留。扫描 PDF 需要先 OCR。详细操作、路径迁移、容量限制与算法边界见 [工作区使用说明](docs/agent-workspace.md)，实现路线见 [技术方案](docs/agent-workspace-plan.md)。

## 开发与安装

在 PowerShell 中执行。需要 Node.js 22 或更新版本、npm、Git、支持 `tarfile` 安全过滤的 Python 3.11 或更新版本，以及用于联调的 DSH 桌面版。

~~~powershell
Set-Location E:\MyDIY\dsh_plg
npm ci
npm run setup:models
npm run check
node scripts/smoke.mjs --speech
node scripts/streaming-smoke.mjs --speech
npm pack
~~~

`npm pack` 生成本地构建的 `dsh-voice-pet-0.10.0.tgz`。本版保留被打断轮次的用户问题，支持暂停后结合原问题继续回答，流式采集与停播时序不变。本机语音模型只需下载一次，单独保存在 DSH 数据目录。手动录音的两项语音引擎都选云端时只需配置 DeepSeek API Key；连续对话可选用本机流式 ASR 或云端整句识别，人声检测始终在本机。

克隆仓库后按上面的命令构建。插件已发布到 npm：<https://www.npmjs.com/package/dsh-voice-pet>。在 DSH 插件管理器里搜「语音桌宠」，或执行 `dsh plugin --profile desktop add dsh-voice-pet`，即可按包名安装。

- 第一次看 TypeScript，按 [tree.md](tree.md) 的顺序读源码。
- 安装插件包、在 DSH 中检查录音和定位错误，按 [开发手册](docs/development.md) 操作。

## 许可证

[MIT](LICENSE)
