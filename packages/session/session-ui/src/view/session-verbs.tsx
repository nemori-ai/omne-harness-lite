import { DropdownMenuItem } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import type { ArchiveStore } from '../model/archive.ts'
import type { SessionDenials } from '../model/session-denials.ts'
import type { SessionOwnSettings } from '../model/session-own-settings.ts'
import type { SessionPins } from '../model/session-pins.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import { useReloadList } from './archive.tsx'
import { Denials } from './session-denials.tsx'
import { OwnSettings } from './session-own-settings.tsx'

export type SessionVerbStores = Readonly<{ pins: SessionPins; archive: ArchiveStore }>

/** What a menu of a session gives its verbs; `pinned` is null where the list holds no place for the session. */
export type SessionVerbsAt = Readonly<{
  pinned: boolean | null
  rename: (() => void) | undefined
  say: (text: string) => void
}>

/** What a person does to a session, the same in the menu of its row and in the `⋯` of its heading. Each asks
 *  nothing and sends at once: every one of them can be taken back. */
export function SessionVerbs({
  stores,
  tenant,
  session,
  reload,
  pinned,
  rename,
  say,
}: SessionVerbsAt & {
  readonly stores: SessionVerbStores
  readonly tenant: string
  readonly session: string
  readonly reload: () => void
}) {
  const sent = (answer: Promise<string | null>): void =>
    void answer.then(text => {
      if (text !== null) say(text)
      reload()
    })
  return (
    <>
      {pinned === null ? null : (
        <DropdownMenuItem onSelect={() => sent(stores.pins.pin(tenant, session, !pinned))}>
          {pinned ? '取消置顶' : '置顶'}
        </DropdownMenuItem>
      )}
      {rename === undefined ? null : <DropdownMenuItem onSelect={rename}>改标题</DropdownMenuItem>}
      <DropdownMenuItem onSelect={() => sent(stores.archive.archive(tenant, session))}>
        归档
      </DropdownMenuItem>
    </>
  )
}

export function HeadingVerbs({
  workspaces,
  settings,
  denials,
  others,
  ...given
}: Omit<Parameters<typeof SessionVerbs>[0], 'reload'> & {
  readonly workspaces: SessionWorkspaces
  readonly settings: SessionOwnSettings
  readonly denials: SessionDenials
  /** What other modules put here. */
  readonly others?: ReactNode
}) {
  return (
    <>
      <OwnSettings store={settings} tenant={given.tenant} session={given.session} say={given.say} />
      <Denials store={denials} tenant={given.tenant} session={given.session} say={given.say} />
      {others}
      <SessionVerbs {...given} reload={useReloadList(workspaces, given.tenant)} />
    </>
  )
}
