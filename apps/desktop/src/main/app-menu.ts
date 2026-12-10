import type { LendView, PersonAct } from './device-observe.ts'

export const PAGE_BACK = 'page-back'

type Role =
  | 'about'
  | 'services'
  | 'hide'
  | 'hideOthers'
  | 'unhide'
  | 'quit'
  | 'close'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'pasteAndMatchStyle'
  | 'delete'
  | 'selectAll'
  | 'reload'
  | 'forceReload'
  | 'toggleDevTools'
  | 'togglefullscreen'
  | 'window'
  | 'minimize'
  | 'zoom'
  | 'front'

/** A line of the menu as Electron's template takes it; written here so the menu is tested without Electron. */
export type MenuLine = Readonly<{
  type?: 'separator'
  role?: Role
  id?: string
  label?: string
  enabled?: boolean
  click?: () => void
  submenu?: MenuLine[]
}>

export type AppMenuInput = Readonly<{
  platform: NodeJS.Platform
  release: boolean
  appName: string
  pageBack: () => void
  /** The windows lent to be watched now, and what the person does to one: neither goes through any page. */
  observing?: readonly LendView[]
  observe?: (lend: string, act: PersonAct) => void
}>

const SEPARATOR: MenuLine = { type: 'separator' }

/** The group of what is lent to be watched: there only while something is. */
function observingMenu(input: AppMenuInput): MenuLine[] {
  const lent = input.observing ?? []
  const act = input.observe ?? (() => undefined)
  if (lent.length === 0) return []
  const lines = lent.map(({ lend, app, title, look }) => ({
    label: title === '' || title === app ? app : `${app} · ${title}`,
    submenu: [
      look === 'watching'
        ? { id: `observe:${lend}:pause`, label: '先别看', click: () => act(lend, 'pause') }
        : { id: `observe:${lend}:resume`, label: '接着看', click: () => act(lend, 'resume') },
      { id: `observe:${lend}:take-back`, label: '不看了', click: () => act(lend, 'take-back') },
    ],
  }))
  const all: MenuLine[] =
    lent.length < 2
      ? []
      : [
          SEPARATOR,
          {
            id: 'observe:all:take-back',
            label: '全都不看了',
            click: () => lent.forEach(({ lend }) => act(lend, 'take-back')),
          },
        ]
  return [{ label: '观测', submenu: [...lines, ...all] }]
}

/** The application menu, every label in the words of the rest of the application; tools for developers only outside the release. */
export function appMenuTemplate(input: AppMenuInput): MenuLine[] {
  const mac = input.platform === 'darwin'
  const app: MenuLine[] = mac
    ? [
        {
          label: input.appName,
          submenu: [
            { role: 'about', label: `关于 ${input.appName}` },
            SEPARATOR,
            { role: 'services', label: '服务' },
            SEPARATOR,
            { role: 'hide', label: `隐藏 ${input.appName}` },
            { role: 'hideOthers', label: '隐藏其他' },
            { role: 'unhide', label: '全部显示' },
            SEPARATOR,
            { role: 'quit', label: `退出 ${input.appName}` },
          ],
        },
      ]
    : []
  return [
    ...app,
    {
      label: '文件',
      submenu: [mac ? { role: 'close', label: '关闭窗口' } : { role: 'quit', label: '退出' }],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        SEPARATOR,
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '拷贝' },
        { role: 'paste', label: '粘贴' },
        ...(mac ? [{ role: 'pasteAndMatchStyle', label: '粘贴并匹配样式' } as const] : []),
        { role: 'delete', label: '删除' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新载入' },
        ...(input.release
          ? []
          : [
              { role: 'forceReload', label: '强制重新载入' } as const,
              { role: 'toggleDevTools', label: '开发者工具' } as const,
            ]),
        { id: PAGE_BACK, label: '回到上一版界面', enabled: false, click: input.pageBack },
        SEPARATOR,
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    ...observingMenu(input),
    {
      label: '窗口',
      role: 'window',
      submenu: [
        { role: 'minimize', label: '最小化' },
        ...(mac
          ? [
              { role: 'zoom', label: '缩放' } as const,
              SEPARATOR,
              { role: 'front', label: '前置全部窗口' } as const,
            ]
          : [{ role: 'close', label: '关闭' } as const]),
      ],
    },
  ]
}
