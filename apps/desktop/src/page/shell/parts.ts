import { definePart } from '@omne-harness/shell-contract'
import {
  FIGURE_FRAME_PART,
  FIGURE_LABEL_PART,
  FIGURE_NOTE_PART,
  FIGURE_PART,
  FIGURE_TOLD_PART,
} from '../surface/parts.ts'

const GATE = {
  why: 'no-tenant',
  note: 'Nobody is signed in while the gate shows, and a person gives their credential here.',
} as const
const FIGURE = {
  why: 'speaks-as-system',
  note: 'A person reads the figure and its notes to tell whether the system speaks, and whether to hand over words and pictures.',
} as const
const WAY_OUT = {
  why: 'locked',
  note: 'The official drawing is locked: it is on the way to remove a plugin, or it holds a promise of the shell: the one main area, the seat of the figure, a way back to the front face.',
} as const

export const shellApp = definePart({
  name: 'shell.app',
  label: '整个应用',
  summary: '窗口里的一切。换主题、换品牌色，就是给它放令牌。',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
})

export const shellSidebar = definePart({
  name: 'shell.sidebar',
  label: '侧栏',
  summary: '窗口一边放家、导航与账号的一列，缺省在左边',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellSidebarHome = definePart({
  name: 'shell.sidebar.home',
  label: '家',
  summary: 'Agent 的形平时在的地方，点了回对话',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellSidebarNav = definePart({
  name: 'shell.sidebar.nav',
  label: '导航',
  summary: '各个页面的入口',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellSidebarNavRow = definePart({
  name: 'shell.sidebar.nav.row',
  label: '导航的一行',
  summary: '一个页面的入口',
  within: 'shell.sidebar.nav',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellSidebarUtility = definePart({
  name: 'shell.sidebar.utility',
  label: '靠下的导航',
  summary: '不常去的页面的入口',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '有这样的页面时',
})

export const shellSidebarFooter = definePart({
  name: 'shell.sidebar.footer',
  label: '侧栏底栏',
  summary: '账号与外观所在的一行',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellSidebarAppearance = definePart({
  name: 'shell.sidebar.appearance',
  label: '外观钮',
  summary: '换主题与字号',
  within: 'shell.sidebar.footer',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellSidebarFold = definePart({
  name: 'shell.sidebar.fold',
  label: '侧栏折叠钮',
  summary: '把侧栏收成窄条或展开',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '宽窗口时',
})

export const shellSidebarMenu = definePart({
  name: 'shell.sidebar.menu',
  label: '导航开关',
  summary: '窄窗口里打开导航',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '窄窗口时',
})

export const shellWorkspace = definePart({
  name: 'shell.workspace',
  label: '主区',
  summary: '右边放页面的地方',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellWorkspacePage = definePart({
  name: 'shell.workspace.page',
  label: '一页',
  summary: '主区里一个页面的容器',
  within: 'shell.workspace',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '登录之后',
})

export const shellGate = definePart({
  name: 'shell.gate',
  label: '登录门',
  summary: '没登录时屏幕中间的一块',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: GATE,
  when: '没登录时',
})

export const shellFigure = definePart({
  name: FIGURE_PART,
  label: '形',
  summary: 'Agent 的形：在窗口里，也在拿出窗口之后的桌面上',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: FIGURE,
})

export const shellFigureLabel = definePart({
  name: FIGURE_LABEL_PART,
  label: '签',
  summary: '拿着形时写在旁边的一两行：松手会去哪，按着 ⌘ 看的是哪个窗口',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: FIGURE,
  when: '形在桌面上被拿着时',
})

export const shellFigureNote = definePart({
  name: FIGURE_NOTE_PART,
  label: '说话笺',
  summary: '对 Agent 说一句话的笺，只有一块：桌面上单击形、窗口里按随身入口，开的都是它',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: FIGURE,
  when: '说话笺开着时',
})

export const shellPageAsk = definePart({
  name: 'shell.figure.told.ask',
  label: '换界面的确认',
  summary: '官方出了新的一版界面时问人换不换：说明、谁发布的、时间、提交，现在换或空闲时换',
  within: 'shell.figure.told',
  depths: ['tokens', 'style'],
  closed: FIGURE,
  when: '人点开问换界面的那张告知笺时',
})

export const shellFigureTold = definePart({
  name: FIGURE_TOLD_PART,
  label: '告知笺',
  summary: '形在身边说给人听的一句：一个模块的提示，形在家或落定在桌面上时写',
  within: 'shell.sidebar',
  depths: ['tokens', 'style'],
  closed: FIGURE,
  when: '有提示时',
})

export const shellFigureFrame = definePart({
  name: FIGURE_FRAME_PART,
  label: '观测框',
  summary: '按着 ⌘ 拿着形时，圈住手下那个窗口的框',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: FIGURE,
  when: '按着 ⌘ 拿着形经过一个窗口时',
})

export const shellBack = definePart({
  name: 'shell.back',
  label: '反面',
  summary: '应用翻过来的一面的外框，里面是放在反面的那一样',
  within: 'shell.app',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '有反面时',
})

export const shellSidebarTurn = definePart({
  name: 'shell.sidebar.turn',
  label: '翻面的记号',
  summary: '侧栏底栏里「翻到反面」的钮',
  within: 'shell.sidebar.footer',
  depths: ['tokens', 'style'],
  closed: WAY_OUT,
  when: '有反面时',
})

export const shellParts = [
  shellApp,
  shellSidebar,
  shellSidebarHome,
  shellSidebarNav,
  shellSidebarNavRow,
  shellSidebarUtility,
  shellSidebarFooter,
  shellSidebarAppearance,
  shellSidebarTurn,
  shellSidebarFold,
  shellSidebarMenu,
  shellWorkspace,
  shellWorkspacePage,
  shellGate,
  shellFigure,
  shellFigureLabel,
  shellFigureNote,
  shellFigureTold,
  shellPageAsk,
  shellFigureFrame,
  shellBack,
] as const
