/** The operating system's keys as the desk needs them; Electron's `globalShortcut` is behind it. */
export type Shortcuts = Readonly<{
  register(accelerator: string, pressed: () => void): boolean
  unregister(accelerator: string): void
}>

export type Binding = Readonly<{ action: string; chord: string }>

export type KeyLine =
  | Readonly<{ kind: 'pressed'; action: string }>
  | Readonly<{ kind: 'refused'; chord: string }>

const KEYS: Readonly<Record<string, string>> = {
  Ctrl: 'Control',
  Mod: 'CommandOrControl',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
}

/** A chord as the shell writes it (`Ctrl+Alt+Space`), as Electron reads an accelerator (`Control+Alt+Space`). */
export const acceleratorOf = (chord: string): string =>
  chord
    .split('+')
    .map(part => KEYS[part] ?? part)
    .join('+')

const MAX_BINDINGS = 8

export const bindingsOf = (body: unknown): readonly Binding[] | undefined => {
  const bindings = (body as { bindings?: unknown } | null)?.bindings
  if (!Array.isArray(bindings) || bindings.length > MAX_BINDINGS) return undefined
  const read = bindings.filter(
    (each): each is Binding =>
      typeof each?.action === 'string' && typeof each?.chord === 'string' && each.chord !== '',
  )
  return read.length === bindings.length ? read : undefined
}

export type DeskKeys = Readonly<{
  /** Takes off what this registered before, then registers these; a key another app holds is told, not tried again. */
  set(bindings: readonly Binding[]): void
  clear(): void
  refused(): readonly string[]
}>

export function deskKeys(
  shortcuts: Shortcuts,
  warn: (fields: Record<string, unknown>, text: string) => void,
  tell: (line: KeyLine) => void,
): DeskKeys {
  let held: string[] = []
  let refused: string[] = []
  const clear = (): void => {
    for (const accelerator of held) shortcuts.unregister(accelerator)
    held = []
    refused = []
  }
  return {
    set(bindings) {
      clear()
      for (const { action, chord } of bindings) {
        const accelerator = acceleratorOf(chord)
        let taken = false
        try {
          taken = shortcuts.register(accelerator, () => tell({ kind: 'pressed', action }))
        } catch {
          taken = false
        }
        if (taken) held.push(accelerator)
        else {
          warn({ chord }, 'desk widgets: a global key was not registered')
          refused.push(chord)
          tell({ kind: 'refused', chord })
        }
      }
    },
    clear,
    refused: () => refused,
  }
}
