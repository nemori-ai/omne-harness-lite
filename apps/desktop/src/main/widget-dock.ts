export type Edge = 'left' | 'right'

/** How one widget is on this device: free, docked and open, docked and tucked to a tab, or closed by a person. */
export type Look = 'free' | 'open' | 'tucked' | 'hidden'

/** `held`: summoned by the shortcut and not let go yet; `entered`: the cursor came into it since then. */
export type Dock = Readonly<{ look: Look; held: boolean; entered: boolean }>

export type DockEvent =
  | Readonly<{ kind: 'drop'; edge: Edge | null }>
  | Readonly<{ kind: 'rest' }>
  | Readonly<{ kind: 'entered' }>
  | Readonly<{ kind: 'left' }>
  | Readonly<{ kind: 'summon' }>
  | Readonly<{ kind: 'release'; inside: boolean }>
  | Readonly<{ kind: 'close' }>
  | Readonly<{ kind: 'reopen'; docked: boolean }>

export const FREE: Dock = { look: 'free', held: false, entered: false }
export const OPEN: Dock = { look: 'open', held: false, entered: false }

const as = (look: Look, held = false): Dock => ({ look, held, entered: false })

/**
 * The next look of a widget. The cells the spec writes as unreachable answer the look unchanged: a tab has no
 * title bar to lift or close it by, and a closed widget has no window for the cursor to rest on or leave.
 */
export function stepDock(dock: Dock, event: DockEvent): Dock {
  const { look } = dock
  switch (event.kind) {
    case 'drop':
      if (look === 'free' || look === 'open') return as(event.edge === null ? 'free' : 'open')
      return dock
    case 'rest':
      return look === 'tucked' ? as('open') : dock
    case 'entered':
      return dock.held && !dock.entered ? { ...dock, entered: true } : dock
    case 'left':
      if (look !== 'open') return dock
      if (!dock.held) return as('tucked')
      return dock.entered ? as('tucked') : dock
    case 'summon':
      if (look === 'hidden') return dock
      return as(look === 'free' ? 'free' : 'open', true)
    case 'release':
      if (look === 'free') return as('free')
      if (look === 'open') return as(event.inside ? 'open' : 'tucked')
      return dock
    case 'close':
      return look === 'free' || look === 'open' ? as('hidden') : dock
    case 'reopen':
      return look === 'hidden' ? as(event.docked ? 'open' : 'free') : dock
  }
}
