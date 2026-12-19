import type { ActionItem } from '@omne-harness/shell-contract'
import { defineRenderPoint, type RenderPoint } from '@omne-harness/shell-contract'
import { DESK_HOST, MAX_TRAY_TITLE } from '../../shared/desk-points.ts'

export { MAX_TRAY_TITLE }

export const WIDGET_POINT = `${DESK_HOST}.widget`
export const TRAY_TITLE_POINT = `${DESK_HOST}.tray-title`

export type Edge = 'left' | 'right'

/** What the host gives the drawing of one widget. */
export type WidgetSubject = Readonly<{ name: string; tucked: boolean }>

/** One item on the widget point: what the host reads without drawing, and the drawing. */
export type WidgetItem = Readonly<{
  title: string
  width: number
  height: number
  edge: Edge
  render: (given: Readonly<{ scope: string | undefined; subject: WidgetSubject }>) => unknown
}>

export const WIDGET_EXAMPLE = [
  '{ "point": "desk.widget", "key": "clock.face", "module": "face.js", "export": "face" }',
  'export const face = ({ React }) => ({',
  "  title: '番茄钟', width: 220, height: 150, edge: 'right',",
  "  render: () => React.createElement('div', null, '25:00'),",
  '})',
].join('\n')

const base = defineRenderPoint<WidgetSubject>({
  name: WIDGET_POINT,
  key: 'the name of the widget, beginning with the name of the plugin and a dot',
  title: '桌面小组件',
  summary: 'A small window on the desktop that a plugin puts; the application draws its title bar.',
  subject: 'name, the name of the widget; tucked, whether it is folded to a tab at an edge',
  example: WIDGET_EXAMPLE,
})

/** The widget point: keyed by the widget name; one item gives its title, size, edge and drawing. */
export const widgetPoint: RenderPoint<WidgetSubject> = {
  ...base,
  contract: {
    ...base.contract,
    item: {
      kind: 'pure',
      fields: {
        title: 'string',
        width: 'number',
        height: 'number',
        edge: 'string',
        render: 'function',
      },
      shape: {
        kind: 'object',
        says: 'one widget: what it is called, how big it opens, where it sits, and how it is drawn',
        fields: {
          title: { shape: { kind: 'text' } },
          width: { shape: { kind: 'number' } },
          height: { shape: { kind: 'number' } },
          edge: { shape: { kind: 'text' }, says: 'which edge of the screen it sits by' },
          render: {
            shape: { kind: 'function', takes: [], gives: { kind: 'json' } },
            says: 'draws it; given the scope of the tenant',
          },
        },
      },
    },
  },
  declare: shell => shell.declare(widgetPoint.contract),
}

/** One item on the tray title point: it follows one short sentence and stops when asked. */
export type TrayTitleItem = Readonly<{ watch: (tell: (text: string) => void) => () => void }>

const tray = defineRenderPoint<never>({
  name: TRAY_TITLE_POINT,
  key: 'none',
  title: '菜单栏的标题',
  summary: 'The one short sentence the menu bar item of the application shows.',
  example: [
    '{ "point": "desk.tray-title", "key": "", "module": "tray.js", "export": "tray" }',
    "export const tray = () => ({ watch: tell => { tell('专注'); return () => {} } })",
  ].join('\n'),
})

export const trayTitlePoint = {
  ...tray,
  contract: {
    ...tray.contract,
    arity: 'one' as const,
    item: {
      kind: 'effect' as const,
      fields: { watch: 'function' as const },
      shape: {
        kind: 'object',
        says: 'one sentence the menu bar follows',
        fields: {
          watch: {
            shape: { kind: 'function', takes: [], gives: { kind: 'json' } },
            says: 'watch(tell) tells the text as it changes; answers how to stop',
          },
        },
      },
    },
    gives: 'the scope of the tenant',
    onError: 'a watch that throws or tells no text leaves the title empty',
  },
  declare: (shell: Parameters<typeof tray.declare>[0]) => shell.declare(trayTitlePoint.contract),
}

export const LIMITS = { minWidth: 160, minHeight: 120, maxWidth: 480, maxHeight: 640 } as const

/** The window size of an item, held to the limits; an item outside them is not refused, it is held in. */
export function sizeOf(
  item: Pick<WidgetItem, 'width' | 'height'>,
): Readonly<{ width: number; height: number }> {
  const hold = (value: number, low: number, high: number) =>
    Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : low
  return {
    width: hold(item.width, LIMITS.minWidth, LIMITS.maxWidth),
    height: hold(item.height, LIMITS.minHeight, LIMITS.maxHeight),
  }
}

export const edgeOf = (item: Pick<WidgetItem, 'edge'>): Edge =>
  item.edge === 'left' ? 'left' : 'right'

/** The one action of the widget host: summon every widget from any application; its key is the system's. */
export const SUMMON = {
  id: 'desk.summon',
  title: '唤出桌面小组件',
  group: 'desk',
  kind: 'control',
  order: 10,
  keys: [{ chord: 'Ctrl+Alt+Space', layer: 'system' }],
  available: () => true,
} as const satisfies Omit<ActionItem, 'run'>
