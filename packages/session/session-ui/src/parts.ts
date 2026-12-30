import {
  definePart,
  type FigureDoing,
  type FloatCorner,
  type FloatNote,
  type FloatProps,
} from '@omne-harness/shell-contract'
import type { ReactNode } from 'react'
import type { SayAnswer, SayTarget } from './model/say.ts'

/** What the drawing of a message is given: who spoke, whether it is still being written, and its content drawn. */
export type MessageDrawing = Readonly<{ role: string; live: boolean; content: ReactNode }>

/** What the drawing of a bubble is given: whose words, whether they are still being written, and the words drawn. */
export type BubbleDrawing = Readonly<{ role: string; live: boolean; content: ReactNode }>

/** What the drawing of the page's backdrop is given: whether no session is open. */
export type BackdropDrawing = Readonly<{ empty: boolean }>

export type CompanionSession = Readonly<{ session: string; name: string }>

export type CompanionPort = Readonly<{
  sessions: readonly CompanionSession[] | null
  current: string | null
  say: (to: SayTarget, words: string) => Promise<SayAnswer>
  show: () => void
}>

export type CompanionFigureDrawing = Readonly<{
  doing: FigureDoing
  unfolded: boolean
  dragging: boolean
}>

export type CompanionDrawing = CompanionPort &
  Readonly<{
    doing: FigureDoing
    grip: FloatProps['grip']
    corner: FloatCorner
    dragging: boolean
    note: FloatNote
  }>

export const sessionCompanion = definePart<CompanionDrawing>({
  name: 'session.companion',
  label: '随身入口',
  summary: '浮在整个应用之上、能拖到任何地方的一处，在哪一页都能对 Agent 说一句话',
  depths: ['tokens', 'style', 'render'],
  when: '登录之后',
})

export const sessionCompanionFigure = definePart<CompanionFigureDrawing>({
  name: 'session.companion.figure',
  label: '随身入口的形象',
  summary: '随身入口长什么样，按它开说话笺，按住它拖；自带的是几粒墨点，换上的画法不画成形',
  within: 'session.companion',
  depths: ['tokens', 'style', 'render'],
  when: '登录之后',
  framed: true,
})

export const sessionList = definePart({
  name: 'session.list',
  label: '会话列表',
  summary: '侧栏里的会话',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
})

export const sessionListNew = definePart({
  name: 'session.list.new',
  label: '新建会话',
  summary: '开一段新的会话',
  within: 'session.list',
  depths: ['tokens', 'style'],
})

/** A row of the list as a drawing gets it: the name the row shows, and whether it is the session that is open. */
export type ListItemDrawing = Readonly<{ title: string; selected: boolean }>

export const sessionListItem = definePart<ListItemDrawing>({
  name: 'session.list.item',
  label: '会话的一行',
  summary: '列表里的一段会话',
  within: 'session.list',
  depths: ['tokens', 'style', 'render'],
  when: '有会话时',
})

export const sessionArchived = definePart({
  name: 'session.archived',
  label: '已归档',
  summary: '收起来的归档会话',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
})

export const sessionArchivedItem = definePart({
  name: 'session.archived.item',
  label: '归档的一行',
  summary: '一段已归档的会话',
  within: 'session.archived',
  depths: ['tokens', 'style'],
  when: '展开已归档且有归档时',
})

/** The header as a drawing gets it: the title it shows. */
export type HeaderDrawing = Readonly<{ title: string }>

export const sessionHeader = definePart<HeaderDrawing>({
  name: 'session.header',
  label: '对话头',
  summary: '对话页顶上的一栏',
  depths: ['tokens', 'style', 'render'],
  when: '打开一段会话时',
})

export const sessionHeaderTitle = definePart({
  name: 'session.header.title',
  label: '会话标题',
  summary: '这段会话的名字',
  within: 'session.header',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const sessionHeaderModel = definePart({
  name: 'session.header.model',
  label: '模型选择',
  summary: '选择会话的模型与推理强度',
  within: 'session.header',
  depths: ['tokens', 'style'],
  when: '对话头够宽且有模型可选时',
})

export const sessionHeaderPermission = definePart({
  name: 'session.header.permission',
  label: '权限处理',
  summary: '选动作要不要先问你',
  within: 'session.header',
  depths: ['tokens', 'style'],
  when: '对话头够宽时',
})

export const sessionHeaderMore = definePart({
  name: 'session.header.more',
  label: '更多',
  summary: '对话头上的「⋯」菜单',
  within: 'session.header',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const sessionTranscript = definePart({
  name: 'session.transcript',
  label: '转写区',
  summary: '对话往下滚的地方',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const sessionTranscriptUserMessage = definePart<MessageDrawing>({
  name: 'session.transcript.user-message',
  label: '你的消息',
  summary: '你说的一条话',
  within: 'session.transcript',
  depths: ['tokens', 'style', 'render'],
  when: '有消息时',
})

export const sessionTranscriptAgentMessage = definePart<MessageDrawing>({
  name: 'session.transcript.agent-message',
  label: 'Agent 的回复',
  summary: 'Agent 说的一条话',
  within: 'session.transcript',
  depths: ['tokens', 'style', 'render'],
  when: '有回复时',
})

export const sessionTranscriptCall = definePart({
  name: 'session.transcript.call',
  label: '通话转写',
  summary: '一通通话里两边说的话，按句一行，带它在通话里的时刻',
  within: 'session.transcript',
  depths: ['tokens', 'style'],
  when: '会话里打过通话时',
})

export const sessionTranscriptBubble = definePart<BubbleDrawing>({
  name: 'session.transcript.bubble',
  label: '气泡',
  summary: '一条消息里连着的一段话',
  within: 'session.transcript',
  depths: ['tokens', 'style', 'render'],
  when: '有消息时',
})

export const sessionBackdrop = definePart<BackdropDrawing>({
  name: 'session.backdrop',
  label: '对话页的背景',
  summary: '垫在对话页一切之下的一层，自带的什么都不画',
  depths: ['render'],
  when: '有画法放在它上面时',
})

export const sessionTranscriptToolCall = definePart({
  name: 'session.transcript.tool-call',
  label: '工具调用行',
  summary: '一次工具调用的过程行',
  within: 'session.transcript',
  depths: ['tokens', 'style'],
  when: '有工具调用时',
})

export const sessionTranscriptReasoning = definePart({
  name: 'session.transcript.reasoning',
  label: '推理行',
  summary: 'Agent 想的过程',
  within: 'session.transcript',
  depths: ['tokens', 'style'],
  when: '有推理内容时',
})

export const sessionTranscriptFailure = definePart({
  name: 'session.transcript.failure',
  label: '失败的通知',
  summary: '一轮失败了，可以重试',
  within: 'session.transcript',
  depths: ['tokens', 'style'],
  when: '一轮失败时',
})

export const sessionQueue = definePart({
  name: 'session.queue',
  label: '排队的话',
  summary: '说了还没被处理的话',
  depths: ['tokens', 'style'],
  when: '有排队的输入时',
})

/** The composer as a drawing gets it: whether a turn runs, and whether nothing is written yet. */
export type ComposerDrawing = Readonly<{ running: boolean; empty: boolean }>

export const sessionCallBar = definePart({
  name: 'session.call-bar',
  label: '通话条',
  summary: '和输入框同一张纸的上沿：通话的状态与时长、输入来源、专注、静音与挂断',
  depths: ['tokens', 'style'],
  when: '这个会话在通话，或上一通没接通、断了时',
})

export const sessionCallStage = definePart({
  name: 'session.call-stage',
  label: '通话的舞台',
  summary:
    '专注时对话页头部以下整页换成的舞台：形与它在听在说、交出了几件事、当前这一句，旁边是等你决定的卡',
  depths: ['tokens', 'style'],
  when: '接通之后点了「专注」，或这台设备上次选了专注时',
})

export const sessionComposer = definePart<ComposerDrawing>({
  name: 'session.composer',
  label: '输入区',
  summary: '底部写消息的地方',
  depths: ['tokens', 'style', 'render'],
  when: '打开一段会话时',
})

export const sessionComposerInput = definePart({
  name: 'session.composer.input',
  label: '输入框',
  summary: '写消息的框',
  within: 'session.composer',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const sessionComposerSend = definePart({
  name: 'session.composer.send',
  label: '发送按钮',
  summary: '发出这条消息；一轮在跑时是停止',
  within: 'session.composer',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const sessionComposerWorkspace = definePart({
  name: 'session.composer.workspace',
  label: '挂着的工作区',
  summary: '这段会话在哪个工作区里做，在这里换',
  within: 'session.composer',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const sessionWorkspacePicker = definePart({
  name: 'session.workspace-picker',
  label: '工作区选择器',
  summary: '找一个工作区，让这段会话换过去，或让新会话从它开始',
  depths: ['tokens', 'style'],
  when: '换工作区，或选新会话的工作区时',
})

export const sessionSide = definePart({
  name: 'session.side',
  label: '侧边区',
  summary: '对话旁边的面板',
  depths: ['tokens', 'style'],
  when: '打开一段会话且有内容时',
})

export const sessionSideBackgroundCall = definePart({
  name: 'session.side.background-call',
  label: '后台调用',
  summary: '一项在后台跑的调用',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '后台有调用时',
})

export const sessionSearch = definePart({
  name: 'session.search',
  label: '搜索页',
  summary: '在以前的会话里找',
  within: 'shell.workspace.page',
  depths: ['tokens', 'style'],
})

export const sessionSearchHit = definePart({
  name: 'session.search.hit',
  label: '搜到的一条',
  summary: '搜到的一段记录',
  within: 'session.search',
  depths: ['tokens', 'style'],
  when: '搜到东西时',
})
export const sessionPaperItem = definePart({
  name: 'session.paper.item',
  label: '纸上的会话',
  summary: '摆在画布上的一段会话',
  within: 'canvas.paper',
  depths: ['tokens', 'style'],
  when: '会话摆在纸上时',
})

export const sessionPaperPick = definePart({
  name: 'session.paper.pick',
  label: '挑一段会话',
  summary: '画布的查找里能挑的会话',
  within: 'canvas.view',
  depths: ['tokens', 'style'],
  when: '在画布上查找时',
})

export const sessionParts = [
  sessionCompanion,
  sessionCompanionFigure,
  sessionList,
  sessionListNew,
  sessionListItem,
  sessionArchived,
  sessionArchivedItem,
  sessionHeader,
  sessionHeaderTitle,
  sessionHeaderModel,
  sessionHeaderPermission,
  sessionHeaderMore,
  sessionTranscript,
  sessionTranscriptUserMessage,
  sessionTranscriptAgentMessage,
  sessionTranscriptBubble,
  sessionTranscriptCall,
  sessionBackdrop,
  sessionTranscriptToolCall,
  sessionTranscriptReasoning,
  sessionTranscriptFailure,
  sessionQueue,
  sessionCallBar,
  sessionCallStage,
  sessionComposer,
  sessionComposerInput,
  sessionComposerSend,
  sessionComposerWorkspace,
  sessionWorkspacePicker,
  sessionSide,
  sessionSideBackgroundCall,
  sessionSearch,
  sessionSearchHit,
] as const
