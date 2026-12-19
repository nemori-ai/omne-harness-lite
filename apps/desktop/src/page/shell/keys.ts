import { chordLabel, keymapOf, type ActionItem } from '@omne-harness/shell-contract'
import { rememberFocus } from '@omne-harness/ui-kit'
import { bindActionKeys, type ActionKeys } from './dispatch.ts'
import { faceActions, frameActions, regionActions, sizeActions } from './layout-actions.ts'
import { paletteActions } from './palette.tsx'
import type { KeyTarget } from './size.ts'
import type { ShellState } from './state.ts'

const KEYS = { name: 'shell keys' }
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

/** The actions of the shell itself, put on shell.actions for the whole deployment and locked; turning the face only while there is one to turn to. */
export function ownActions(state: ShellState): readonly ActionItem[] {
  return [
    ...regionActions(),
    ...sizeActions(state.size),
    ...frameActions(),
    ...paletteActions(state.palette),
  ]
}

export const turnActions = (state: ShellState): readonly ActionItem[] =>
  faceActions(state.face, state.login.state() === 'signed-in')

/** The key an action has now, as the palette writes it, read each time it is asked: a tooltip shows what was just bound. */
export const keyOfAction = (state: ShellState, action: string) => (): string | undefined => {
  const keymap = keymapOf(state.slots.items('actions'), state.keys.changes(), MAC)
  const row = keymap.find(binding => binding.action === action)
  return row === undefined ? undefined : chordLabel(row.chord, MAC)
}

/** The actions on shell.actions, the shell's own among them; a failure is told, a key that cannot run now does nothing
 *  (the palette says why). */
export function shellKeys(state: ShellState) {
  const tell = (id: string, title: string): void =>
    state.told.show(KEYS, { id, tone: 'attention', title })
  return {
    mac: MAC,
    changes: () => state.keys.changes(),
    actions: (): readonly ActionItem[] => state.slots.items('actions'),
    failed: (action: ActionItem, error: unknown) => {
      state.slots.told('shell.actions', action.id, 'event')(error)
      tell(action.id, `${action.title}没有做成`)
    },
    leave: () => document.getElementById('shell-content')?.focus(),
  } satisfies ActionKeys
}

/** The shell's keys: one dispatcher over the actions, and the focus each region last held. */
export function bindShellKeys(
  target: KeyTarget,
  keys: ActionKeys,
  root: Document = document,
): () => void {
  const unbind = bindActionKeys(target, keys)
  const onFocus = (event: FocusEvent): void => rememberFocus(event.target)
  root.addEventListener('focusin', onFocus)
  return () => {
    unbind()
    root.removeEventListener('focusin', onFocus)
  }
}

/** F6 walks the `data-keyboard-region` regions in page order, Shift+F6 back; a region gives back the focus it held. */
export function bindRegionKeys(target: KeyTarget, root: Document = document): () => void {
  return bindShellKeys(target, { actions: regionActions, mac: false }, root)
}
