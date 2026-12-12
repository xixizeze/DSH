# 让桌宠通过 DSH 原生 Agent 执行电脑任务

## 0.12.0 当前实现

本机 QQ 插件 0.5.5 按应用、私聊或群聊、对端 ID 找会话，保存原生会话 UUID。DSH 持久化事件，QQ 负责路由、恢复与压缩。未发现 QQ 独立的长期画像库。该插件未固定思考等级，本机 deepseek-account/deepseek-flash 的默认值是 high，桌宠可在设置里覆盖。

桌宠在 work-sessions.json 按人格和工作区保存 UUID、预设和绑定。没有绑定时使用数据目录下的 workdir。新对话更新人格的 conversationKey，各工作区下次使用时换新 UUID。历史事件仍由 DSH 保存。工作区各自恢复工具上下文，同一人格共享桌宠聊天、记忆与知识库，新会话可用最近四轮截取内容理解指代。切换工作区不会隔离同一人格的资料。不同人格使用同一个默认文件目录。

通过 agents.create 或 resume 挂载 agentPresets，使用 followup 和 whenIdle。工具说明和参数由 DSH 提供，桌宠额外注册 pet_read_document，按 12000 字符分段返回。桌宠附加人格、画像、记忆和知识库摘录。用户说“压缩上下文”时同时尝试 DSH compaction，服务缺失或历史不足时显示对应结果。设置页的工作集是桌宠本地估算值。

原生工具遵循宿主策略。approval/request 和 user-questions/request 按活动会话匹配，其他会话继续走宿主处理。请求限时两分钟，允许一次、拒绝或取消，不自动批准。任务上限十分钟。插件不会撤销已发生的副作用。原生工具能读取的文件内容可能传给模型，请在可信环境使用连续语音。

## 历史设计（0.10 至 0.11）

本方案基于本机桌宠 0.9.1 工作区、已安装的 @tencent-connect/dsh-qqbot 0.5.5 和 DSH 内置 dsh-agent 0.2.2-rc.5。下文保留设计阶段的对照和后续规划。0.10.0 已实现只读工作模式，具体行为以 [开发手册](development.md) 为准。首版使用 Agent 作用域内的专用工具，未开放通用工具预设、写入、执行命令和审批。

## 先验证一个可观察的任务

在「工作」模式选择测试目录，输入“读一下这个工程的 README 和 package.json，告诉我如何运行测试”。预期界面出现真实读取记录，回答引用两个文件中的信息。重启 DSH，追问“刚才第二个文件里定义了哪些测试脚本”，应能接续同一原生会话。切到另一个桌宠人格，不能看到前一个人格的任务历史。首轮验收不需要 QQ 账号，也不要求命令执行权限。

## QQ 插件提供的参考

源码位于桌面配置目录下的 `node_modules/@tencent-connect/dsh-qqbot/lib/`。以下行号对应本机安装包。

| 可以借鉴的行为 | 入口 | 桌宠如何对应 |
|---|---|---|
| 接收用户消息并等待 Agent 空闲 | `transport/inbound.js:26–54` | 文字提交或最终 ASR 结果生成一条用户消息 |
| 复用、恢复、创建及并发去重 | `session/session-manager.js:355–512` | 按人格与工作会话找到唯一的 DSH sessionId |
| 挂载预设并追加专用提示 | `session/session-manager.js:103–119,369–385` | 每个工作会话绑定工具预设，按所属 Agent 注入人格和资料 |
| 监听流式输出及持久事件 | `gateway/bootstrap.js:93–114`、`transport/outbound.js:40–90` | 实时字幕、工具卡片和最终播报分开处理 |
| 单次授权、拒绝与取消 | `features/approval-channel.js:66–117` | 只处理桌宠拥有的请求，其他请求继续交给宿主 |
| 历史压缩 | `session/session-manager.js:575–614` | 空闲时调用该 Agent 作用域内的 compaction 服务 |
| 群消息缓冲 | `features/history-store.js` | 群聊上下文临时缓存，桌宠无需移植 |

QQ 插件把私聊用户或群映射到会话 ID，映射保存在 model-prefs.json。实际消息和工具过程由 DSH 会话保存。未在 QQ 插件中发现独立的用户画像提炼或向量记忆实现。只看插件代码无法断定某个预设还加载了哪些记忆服务。

## 推荐的边界

保留「聊天」模式现有的 llm.stream、流式 TTS 和时钟工具。新增明确的「工作」模式，每次提交只走一个后端。模式由用户选择，模型回复、知识库内容和麦克风噪声都不能自行开启工作模式。

| 数据 | 负责保存的位置 | 如何使用 |
|---|---|---|
| 人格、用户画像、会话纪要、知识库索引 | 现有 AgentWorkspace | 按当前问题检索，受长度预算约束，资料仅供参考 |
| 工作会话列表 | 桌宠本地工作区新增独立索引 | 保存 profileId、conversationId、sessionId、cwd、presetId、标题、更新时间 |
| 完整工作轮次、工具调用、结果、压缩历史 | DSH 原生会话 | 用事件重建界面。不要再次把同一段历史拼进模型输入 |
| 工作成果摘要 | 用户选择保存到桌宠记忆 | 只收录确认后的结论，按 sessionId 与 turn 标识去重，排除凭据、原始终端输出和失败草稿 |

同一人格可以有多个工作会话。新建会话生成新 UUID，保留旧映射方便切回。切换目录或工具权限预设时新开会话。现有“清空对话”只管理聊天历史，工作会话应提供单独的归档和删除语义。删除桌宠索引不能代替删除 DSH 持久记录。

## 接入顺序

1. 在 `src/host/index.ts` 中增加对 agents、agentPresets、sessionPersistence 的能力探测和事件订阅。检查当前构建能否从宿主解析 @deepseek-ai/dsh-llm 的 createUserMessage。桌宠现有 esbuild 配置没有引入这项依赖，先在隔离的 DSH 配置中验证模块解析。服务不全时明确禁用工作入口，普通聊天继续可用。
2. 新增 `src/host/dsh-session-manager.ts`。按 profileId 和 conversationId 合并并发打开请求，使用每会话独立的任务队列。已有映射先 agents.get，再 agents.resume。新会话使用 agents.create，成功后原子保存映射。恢复异常时通过 sessionPersistence.stat 区分缺失与读写异常，保留可恢复的记录，避免静默丢失上下文。
3. 用 agentPresets.resolve 和 mount 挂载经过核对的工具预设。指定 meta.cwd 并核对恢复会话的目录和预设。cwd 只决定起始目录，文件边界必须由工具权限策略实际限制。无法确认预设权限时禁用工作功能，避免默认工具扩大权限。
4. 新增 `src/host/dsh-agent-bridge.ts`。在提交前建立会话归属和事件订阅。用 system-prompt/assemble 为本插件拥有的 Agent 追加人格、语音偏好和有限的检索资料。将 `agent-workspace.ts` 中检索逻辑从 context() 拆出，避免工作模式触发普通聊天的历史压缩或重复注入。
5. 在 `src/host/voice-routes.ts` 最终提交处按模式分流。工作模式在前端和后端同时禁止 draft，不能复用聊天草稿。以客户端 turnId 去重，断线先查询任务状态。若尚不确定上一次写操作是否完成，不自动重试。
6. 扩展 `src/shared/contract.ts` 和 `src/client/VoiceConversation.tsx`。分别展示工作目录、预设、运行状态、工具摘要、审批和结果。结束等待使用 turn/end 与错误事件，whenIdle 用于串行调度，空闲本身不表示成功。

以下是调用顺序示意，省略宿主类型、错误处理和权限校验。不要将示例直接替换到现有的 agent.reply。

~~~ts
const preset = await agentPresets.resolve(selectedPresetId)
const setup = async (agentCtx) => { await agentPresets.mount(agentCtx, preset.id) }
const handle = await agents.create({
  sessionId, meta: { cwd, agentPreset: preset.id }, setup,
  agentOptions: { provider, model },
})
// 已有会话优先复用活跃实例，恢复时采用原会话的预设。
const agent = handle.agent
// 先登记所属会话与本次请求，再发送最终消息。
agent.followup(createUserMessage({
  content: [{ type: 'text', text: confirmedInput }],
  source: { kind: 'user' },
}))
await agent.whenIdle()
~~~

仅释放自己创建或恢复并持有的 handle。关闭面板、停止播报和取消任务是三个独立动作。插件卸载时解除订阅，取消未完成的交互请求，并释放拥有的资源。

## 语音场景的关键差异

- `agent/assistant-stream` 仅更新临时文字。按 Agent、轮次、生成尝试过滤，重试时替换旧的临时文本。用 `session/event` 的 assistant/message、tool/call、tool/result、turn/end 对账。工具中间说明不要先播成完成结论，首版只在确认最终结果后播报一次。
- 工作模式初版禁用连续语音自动执行。手动录音沿用现有转写后确认发送。后续支持连续听写时，停顿合并完成前不得提交工具任务。说“停一下”默认停止播放，明确取消任务时才调用 agent.cancel({ kind: 'user' })。取消不会撤销已经完成的文件修改。
- 开始只允许通过实际权限策略限制的只读工具。扩大到写入和命令前，验证 DSH 的权限预设确实会对目标动作触发审批。approval/request 只覆盖宿主送审的动作。审批卡片绑定会话、请求 ID、具体动作和目标，超时、失联或拒绝都不能授权。首版不接受语音“好”作为写入许可。
- QQ 插件改写全局 userQuestions.ask 来路由问题。本机 DSH 内置 dsh-user-questions 已有 user-questions/request 事件，优先验证该事件，避免两个插件互相覆盖。监听全局事件时先检查归属，其他会话交还 next()。所有本地交互接口复用来源校验，不能只凭浏览器传入的 sessionId 操作任意 DSH 会话。

## 交付与验收

| 阶段 | 验收要求 |
|---|---|
| 文字只读原型 | 一个隔离目录、一个预设、一次真实读取，禁止写入及目录外访问。工具结果能与本地文件核对 |
| 持久化与隔离 | 进程重启、双击发送、切换人格、并发 QQ 消息、恢复失败都不会串话、重复执行或覆盖旧会话 |
| 交互和受控写入 | 在临时目录测试同意一次、拒绝、过期、重复点击、断线和取消。确认拒绝后没有文件变化 |
| 语音和记忆 | 草稿零执行、最终输入执行一次、打断播报不重跑任务、只播最终结论、保存摘要后不重复沉淀 |

只读原型已在独立 DSH Web 实例验证真实文件读取、重启后追问及最终语音播放。受控写入和审批仍为后续规划。
