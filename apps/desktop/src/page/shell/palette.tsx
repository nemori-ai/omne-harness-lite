import {
  chordLabel,
  keymapOf,
  RESERVED_CHORDS,
  type ActionItem,
  type ActionLayer,
} from '@omne-harness/shell-contract'
import { blockingOverlay, CommandPalette, type PaletteItem } from '@omne-harness/ui-kit'
import { useSyncExternalStore } from 'react'
import type { Watched } from './state.ts'

export type PaletteMode = 'closed' | 'commands' | 'keys'
export type PaletteSwitch = Watched<PaletteMode> & { set(mode: PaletteMode): void }

export function paletteSwitch(): PaletteSwitch {
  let mode: PaletteMode = 'closed'
  const listeners = new Set<(mode: PaletteMode) => void>()
  return {
    get: () => mode,
    set(next) {
      if (next === mode) return
      mode = next
      for (const listener of Array.from(listeners)) listener(next)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

const GROUP = '帮助'
const always = (): true => true

const SHUT_FRAMES = 30

const another = (): HTMLElement | undefined => {
  const found = blockingOverlay()
  return found?.closest('.omne-palette') == null ? found : undefined
}

/** One layer at a time: a menu or list open elsewhere is shut as by a press outside it; the palette opens a frame after it has gone and given its focus back. */
export function afterOthersShut(then: () => void): void {
  const other = another()
  if (other === undefined) return then()
  const Press = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
  document.body.dispatchEvent(new Press('pointerdown', { bubbles: true, button: 0 }))
  let left = SHUT_FRAMES
  const wait = (): void => {
    if (!other.isConnected) requestAnimationFrame(() => then())
    else if ((left -= 1) > 0) requestAnimationFrame(wait)
  }
  requestAnimationFrame(wait)
}

/** ⌘K for the palette and ⌘/ for the keys of this moment, each again to shut it; ? opens the keys too. */
export function paletteActions(palette: PaletteSwitch): readonly ActionItem[] {
  const flip = (mode: PaletteMode) => (): void => {
    if (palette.get() === mode) palette.set('closed')
    else afterOthersShut(() => palette.set(mode))
  }
  return [
    {
      id: 'shell.palette',
      title: '打开或关上命令面板',
      group: GROUP,
      kind: 'ui',
      order: 40,
      keys: [
        { chord: 'Mod+K', layer: 'global' },
        { chord: 'Mod+K', layer: 'overlay' },
      ],
      available: always,
      run: flip('commands'),
    },
    {
      id: 'shell.shortcuts',
      title: '看此刻能按的键',
      group: GROUP,
      kind: 'ui',
      order: 41,
      keys: [
        { chord: 'Mod+/', layer: 'global' },
        { chord: 'Mod+/', layer: 'overlay' },
        { chord: '?', layer: 'page' },
      ],
      available: always,
      run: flip('keys'),
    },
  ]
}

const LAYERS: readonly (readonly [ActionLayer, string])[] = [
  ['global', '任何地方'],
  ['page', '没有在打字时'],
  ['composer', '光标在输入框里'],
  ['overlay', '浮层开着时'],
]

const labels = (chords: readonly string[], mac: boolean): string =>
  chords.map(chord => chordLabel(chord, mac)).join(' ')

const MOVES = ['Tab', 'Shift+Tab']

/** Keys that belong to the control with the focus: they are in no action and cannot be changed. */
const notCommands = (mac: boolean): readonly (readonly [string, string])[] => [
  [labels(['Shift+Enter'], mac), '输入框里换行'],
  ['↑ ↓', '菜单里选上一项、下一项'],
  [labels(MOVES, mac), '菜单里采用选中的一项；别处移焦点'],
  [labels(['Escape'], mac), '收起菜单，关上最里面的一层'],
  [
    labels(
      RESERVED_CHORDS.filter(chord => !MOVES.includes(chord)),
      mac,
    ),
    '系统与编辑的键，不能绑',
  ],
]

type Changes = Readonly<Record<string, string | null>>

export function commandItems(
  actions: readonly ActionItem[],
  mac: boolean,
  changes: Changes = {},
): readonly PaletteItem[] {
  const keymap = keymapOf(actions, changes, mac)
  return actions.map(action => {
    const can = action.available()
    const key = keymap.find(row => row.action === action.id)
    const hint = key === undefined ? action.slash : chordLabel(key.chord, mac)
    return {
      id: action.id,
      title: action.title,
      group: action.group,
      words: action.slash ?? action.id,
      ...(hint === undefined ? {} : { hint }),
      ...(can === true ? {} : { unavailable: can }),
    }
  })
}

export function keyItems(
  actions: readonly ActionItem[],
  mac: boolean,
  changes: Changes = {},
): readonly PaletteItem[] {
  const title = new Map(actions.map(action => [action.id, action.title]))
  const now = new Set(actions.filter(action => action.available() === true).map(a => a.id))
  const keymap = keymapOf(actions, changes, mac).filter(row => now.has(row.action))
  const everywhere = new Set(keymap.filter(row => row.layer === 'global').map(row => row.action))
  const rowsIn = (layer: ActionLayer) => {
    const here = keymap.filter(
      row => row.layer === layer && (layer !== 'overlay' || !everywhere.has(row.action)),
    )
    return [...new Set(here.map(row => row.action))].map(action => ({
      action,
      chords: here.filter(row => row.action === action).map(row => row.chord),
    }))
  }
  return [
    ...LAYERS.flatMap(([layer, group]) =>
      rowsIn(layer).map(({ action, chords }) => ({
        id: `${layer} ${action}`,
        title: title.get(action) ?? action,
        group,
        hint: labels(chords, mac),
      })),
    ),
    ...notCommands(mac).map(([key, what]) => ({
      id: key,
      title: what,
      group: '不是命令的键',
      hint: key,
    })),
  ]
}

export function ShellPalette({
  palette,
  actions,
  mac,
  changes,
  run,
}: {
  readonly palette: PaletteSwitch
  readonly actions: () => readonly ActionItem[]
  readonly mac: boolean
  readonly changes: () => Changes
  readonly run: (action: ActionItem) => void
}) {
  const mode = useSyncExternalStore(palette.subscribe, palette.get)
  const now = mode === 'closed' ? [] : actions()
  const commands = mode !== 'keys'
  return (
    <CommandPalette
      open={mode !== 'closed'}
      onOpenChange={open => (open ? undefined : palette.set('closed'))}
      label={commands ? '命令面板' : '此刻能按的键'}
      placeholder={commands ? '找一条命令' : '找一个键'}
      empty={commands ? '没有对得上的命令' : '没有对得上的键'}
      items={commands ? commandItems(now, mac, changes()) : keyItems(now, mac, changes())}
      {...(commands
        ? {
            onPick: (id: string) => {
              const action = now.find(item => item.id === id)
              if (action !== undefined) run(action)
            },
          }
        : {})}
    />
  )
}
