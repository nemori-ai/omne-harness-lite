import { MAX_TRAY_TITLE } from '../shared/desk-points.ts'

export type TrayRow = Readonly<{ key: string; title: string; open: boolean }>

/** What the menu bar item shows: the sentence a plugin gives, a row per widget, and the keys not registered. */
export type TrayState = Readonly<{
  title: string
  rows: readonly TrayRow[]
  refused: readonly string[]
}>

export const EMPTY_TRAY: TrayState = { title: '', rows: [], refused: [] }

const MAX_ROWS = 50

export type TrayLine =
  | Readonly<{ kind: 'row'; key: string; label: string; checked: boolean }>
  | Readonly<{ kind: 'refused'; label: string }>
  | Readonly<{ kind: 'separator' }>
  | Readonly<{ kind: 'main'; label: string }>
  | Readonly<{ kind: 'quit'; label: string }>

const glyph = (chord: string): string =>
  chord.replace('Ctrl+', '⌃').replace('Mod+', '⌘').replace('Alt+', '⌥').replace('Shift+', '⇧')

/** The menu of the menu bar item, top to bottom. */
export function trayMenu(state: TrayState): readonly TrayLine[] {
  const rows: TrayLine[] = state.rows.map(row => ({
    kind: 'row',
    key: row.key,
    label: row.title,
    checked: row.open,
  }))
  const refused: TrayLine[] = state.refused.map(chord => ({
    kind: 'refused',
    label: `${glyph(chord)} 被别的应用占着，按了唤不出小组件`,
  }))
  const head = [...rows, ...refused]
  return [
    ...head,
    ...(head.length > 0 ? [{ kind: 'separator' } as const] : []),
    { kind: 'main', label: '打开主窗口' },
    { kind: 'quit', label: '退出 Omne' },
  ]
}

/** What the host page reported, read strictly: a title cut to its limit, rows with a key and a title. */
export function trayReport(body: unknown): Omit<TrayState, 'refused'> | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { title, rows } = body as { title?: unknown; rows?: unknown }
  if (typeof title !== 'string' || !Array.isArray(rows) || rows.length > MAX_ROWS) return undefined
  const read = rows.filter(
    (row): row is TrayRow =>
      typeof row?.key === 'string' &&
      typeof row?.title === 'string' &&
      typeof row?.open === 'boolean',
  )
  if (read.length !== rows.length) return undefined
  return {
    title: Array.from(title).slice(0, MAX_TRAY_TITLE).join(''),
    rows: read.map(({ key, title: name, open }) => ({ key, title: name, open })),
  }
}

/** A round ink dot, `size` pixels square, as BGRA bytes: black with the edge softened; a template image. */
export function inkDot(size: number): Buffer {
  const bytes = Buffer.alloc(size * size * 4)
  const centre = (size - 1) / 2
  const radius = size * 0.34
  for (let y = 0; y < size; y += 1)
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - centre, y - centre)
      const alpha = Math.round(255 * Math.min(Math.max(radius + 0.5 - distance, 0), 1))
      bytes[(y * size + x) * 4 + 3] = alpha
    }
  return bytes
}
