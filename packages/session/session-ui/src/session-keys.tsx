import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import {
  actionAt,
  chordLabel,
  chordOf,
  keymapOf,
  type KeyPress,
} from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import { CallControls, type CallSaid } from './model/call-controls.ts'
import type { ComposerDraftStore } from './model/composer-drafts.ts'
import { ComposerHandles, composerOf, type SendWay } from './model/composer-handles.ts'
import { createModelChoiceAsk, PermissionChoiceAskContext } from './model/model-choice-ask.ts'
import { attachDirectory } from './model/pointing-ports.ts'
import type { PlacePicking } from './view/place-picker.tsx'
import { PointingDesk } from './model/pointing-desk.ts'
import { sessionActions, type SessionActionDeps } from './model/session-actions.ts'
import type { SessionWorkspaces } from './model/session-workspaces.ts'
import { CallControlContext, type CallControlSlot } from './view/block-slot.ts'
import { ComposerKeysContext, type ComposerKeys } from './view/composer.tsx'
import { MAC } from './view/mac.ts'

const WAYS: Readonly<Record<string, SendWay>> = {
  'session.send': 'send',
  'session.send-first': 'first',
  'session.send-after': 'after',
}

/** Puts the session module's actions, and gives what the conversation page needs for keys and buttons to reach them. */
export function sessionKeys(
  shell: ShellService,
  workspaces: SessionWorkspaces,
  client: ClientOf<SessionProtocol>,
  pages: SessionActionDeps['pages'],
  {
    choice: places,
    picking,
  }: Readonly<{ choice: SessionActionDeps['places']; picking: PlacePicking }>,
  drafts: ComposerDraftStore,
) {
  const permission = createModelChoiceAsk()
  const handles = new ComposerHandles()
  const scope = (): string | undefined => shell.scope.get()
  const driver = () => {
    const now = scope()
    return now === undefined ? undefined : workspaces.peek(now)
  }
  const attach = attachDirectory(picking.changes, picking.store)
  const pointing = new PointingDesk(
    handles,
    driver,
    async (session, directory) => {
      const tenant = scope()
      return tenant !== undefined && attach({ tenant, session }, directory)
    },
    scope,
    drafts,
  )
  const controls = new CallControls(client)
  const actions = sessionActions({
    scope,
    driver,
    composer: handles,
    pointing,
    calls: controls,
    show: page => shell.navigate(page),
    pages,
    permission,
    places,
  })
  const keymap = () => keymapOf(shell.items('actions'), shell.keyChanges(), MAC)
  const composer: ComposerKeys = {
    handles,
    wayOf: (press: KeyPress) => {
      const chord = chordOf(press, MAC)
      if (chord === null) return null
      const id = actionAt(keymap(), 'composer', chord)
      return id === undefined ? null : (WAYS[id] ?? null)
    },
    keyOf: (action: string) => {
      const row = keymap().find(each => each.action === action)
      return row === undefined ? null : chordLabel(row.chord, MAC)
    },
  }
  // A control pressed on a call's own line acts on that call; why it did not take is said under that line.
  const onCall =
    (act: 'background' | 'stop') =>
    async (call: string): Promise<CallSaid> => {
      const state = driver()?.getState().session
      const now = scope()
      if (state?.kind !== 'open' || now === undefined)
        return { text: '没有打开的会话', failed: true }
      return controls[act](now, state.session, call)
    }
  const calls: CallControlSlot = { background: onCall('background'), stop: onCall('stop') }
  const around = (page: ReactNode): ReactNode => (
    <ComposerKeysContext.Provider value={composer}>
      <CallControlContext.Provider value={calls}>
        <PermissionChoiceAskContext.Provider value={permission}>
          {page}
        </PermissionChoiceAskContext.Provider>
      </CallControlContext.Provider>
    </ComposerKeysContext.Provider>
  )
  for (const action of actions) shell.contribute('actions', action)
  return { around, composer: composerOf(handles), pointing }
}
