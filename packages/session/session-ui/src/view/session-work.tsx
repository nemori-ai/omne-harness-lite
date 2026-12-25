import { Disclosure } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { refused } from '../model/notices.ts'
import type { SessionWorkStore } from '../model/session-work.ts'
import type { InLine } from '../model/waiting-words.ts'
import { sessionQueue } from '../parts.ts'
import { REREAD_EVERY_MS, usePaced } from './paced.ts'
import { TakenBackNote, WaitingWords, type LineOf } from './waiting-list.tsx'

const because = (outcome: string): string =>
  outcome === 'unavailable' ? '连不上服务。' : refused(outcome, '').text

function useSessionWork(store: SessionWorkStore, tenant: string, session: string, at: unknown) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const work = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const paced = usePaced(at, REREAD_EVERY_MS)
  useEffect(() => {
    void store.refresh(tenant, session)
  }, [store, tenant, session, paced])
  return work
}

const heading = (count: number, more: boolean, moved: boolean): string =>
  `${more ? '至少' : ''}还有 ${count} 句话排着没处理${moved ? '，会在新的工作区里做' : ''}`

const SHOWN = 2

type WorkProps = LineOf &
  Readonly<{
    /** The log position last seen; each new one reads again. */
    revision: string | null
  }>

/** What the log says of the input accepted at a position: its words while it waits in line, and that the session was put in another workspace since. */
export type QueueReads = Readonly<{
  inLine: InLine
  movedSince: (position: string) => boolean
}>

/** The words a person sent while a run was underway that no run took yet: the first ones written out, the rest behind a fold. */
export function SessionWork({ revision, movedSince, ...line }: WorkProps & QueueReads) {
  const { pending, note } = useSessionWork(line.store, line.tenant, line.session, revision)
  const items =
    pending.kind === 'read'
      ? pending.items.filter(
          input => input.role === 'user' && line.inLine(input.position) !== undefined,
        )
      : []
  const nothing = pending.kind === 'unread' || (pending.kind === 'read' && items.length === 0)
  if (nothing && note === null) return null
  return (
    <section className="omne-session-work" aria-label="排着的话" {...sessionQueue.props}>
      {nothing ? null : pending.kind === 'unreadable' ? (
        <p className="omne-session-work-line">还排着哪些话现在读不到：{because(pending.outcome)}</p>
      ) : (
        <>
          <p className="omne-session-work-line">
            {heading(
              items.length,
              pending.kind === 'read' && pending.more,
              items.some(input => movedSince(input.position)),
            )}
          </p>
          <WaitingWords items={items.slice(0, SHOWN)} line={line} />
          {items.length <= SHOWN ? null : (
            <Disclosure label={`另外 ${items.length - SHOWN} 句`} triggerClassName="text-xs">
              <WaitingWords items={items.slice(SHOWN)} line={line} />
            </Disclosure>
          )}
        </>
      )}
      <TakenBackNote line={line} />
    </section>
  )
}

/** The same inputs as a bare list, for a place that says how many there are itself: a failed run's notice. */
export function QueuedInputs({ revision, ...line }: WorkProps) {
  const { pending } = useSessionWork(line.store, line.tenant, line.session, revision)
  switch (pending.kind) {
    case 'unread':
      return null
    case 'unreadable':
      return <p className="omne-waiting-note">是哪几条现在读不到：{because(pending.outcome)}</p>
    case 'read':
      return (
        <>
          <WaitingWords items={pending.items} line={line} />
          <TakenBackNote line={line} />
        </>
      )
  }
}
