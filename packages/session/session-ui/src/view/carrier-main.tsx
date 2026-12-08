import {
  CodeSurface,
  IconButton,
  InlineConfirm,
  LoadingIndicator,
  LoadingState,
  NoticeLine,
  RetryIcon,
  StopIcon,
} from '@omne-harness/ui-kit'
import { useCallback, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { stopFace } from '../model/composer.ts'
import type { LoopKind, LoopKindsStore } from '../model/loop-kinds.ts'
import type { CallRecordsStore, RecordAsked } from '../model/call-records.ts'
import { isRecord, type Plain } from '../model/plain.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { PickedStop } from '../model/session-loop.ts'
import type { Open, Run } from '../model/session-machine.ts'
import type { LoopTab } from './background-pane.tsx'
import { OpenHistoryContext } from './open-history.ts'
import { SessionLoopTab } from './session-loop-tab.tsx'

/** What a session's main area is drawn from as Session says it now, read once a session. */
export function useLoopKind(kinds: LoopKindsStore, tenant: string, session: string): LoopKind {
  const subscribe = useCallback(
    (listener: () => void) => kinds.subscribe(tenant, session, listener),
    [kinds, tenant, session],
  )
  return useSyncExternalStore(subscribe, () => kinds.read(tenant, session))
}

/** The stop of the run of a session that has no conversation: it says what stopping does before it stops. */
export function CarrierStop({ run, onStop }: Readonly<{ run: Run; onStop: () => void }>) {
  switch (stopFace(run)) {
    case 'none':
      return null
    case 'stop':
      return (
        <InlineConfirm
          tone="danger"
          aria-label="停止"
          variant="outline"
          size="compact"
          confirmLabel="停止"
          cancelLabel="继续跑"
          consequence="在跑的节点都会停下，已经做出的效果不撤回。"
          onConfirm={onStop}
        >
          <StopIcon aria-hidden="true" />
        </InlineConfirm>
      )
    case 'stopping':
      return (
        <IconButton label="正在停" variant="outline" disabled>
          <LoadingIndicator size="sm" />
        </IconButton>
      )
    case 'confirm-stop':
      return (
        <IconButton label="再确认停止" variant="outline" onClick={onStop}>
          <RetryIcon aria-hidden="true" />
        </IconButton>
      )
  }
}

type Told = Readonly<{ call: number; entry: string; withdrawn: boolean }>

/** The calls a stop of the graph made, from the records the session keeps for people, by the stop's path. */
function useTold(picked: PickedStop | null): readonly Told[] {
  const { entries } = useContext(OpenHistoryContext)
  if (picked === null) return []
  const node = picked.path.join('/')
  return entries.flatMap(entry => {
    const record = isRecord(entry.payload) ? entry.payload['record'] : undefined
    if (entry.kind !== 'run.call-recorded' || !isRecord(record) || record['node'] !== node)
      return []
    const outcome = isRecord(record['outcome']) ? record['outcome'] : {}
    return [
      {
        call: Number(record['call']),
        entry: entry.entryId,
        withdrawn: outcome['kind'] === 'withdrawn',
      },
    ]
  })
}

const shown = (value: Plain): string =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2)
const heardOf = (answer: Plain): Plain =>
  isRecord(answer) && answer['kind'] === 'heard' ? (answer['value'] ?? null) : answer

/** One call of the picked stop, read when it is first looked at: what it was asked, and what the graph heard back. */
function ToldCall({
  records,
  asked,
  withdrawn,
}: Readonly<{ records: CallRecordsStore; asked: RecordAsked; withdrawn: boolean }>) {
  const { tenant, session, entry } = asked
  const subscribe = useCallback(
    (listener: () => void) => records.subscribe({ tenant, session, entry }, listener),
    [records, tenant, session, entry],
  )
  const read = useSyncExternalStore(subscribe, () => records.read({ tenant, session, entry }))
  if (read === 'unread') return <LoadingState label="正在读这一次调用" />
  if (read === 'unreadable')
    return (
      <p className="omne-session-carrier-hint">
        暂时读不出这一次调用。
        <IconButton label="再读" variant="ghost" onClick={() => records.again(asked)}>
          <RetryIcon aria-hidden="true" />
        </IconButton>
      </p>
    )
  return (
    <>
      <CodeSurface name="交给它的" text={shown(read.request)} />
      {withdrawn ? (
        <p className="omne-session-carrier-hint">它交回的：被撤回</p>
      ) : (
        <CodeSurface name="它交回的" text={shown(heardOf(read.answer))} />
      )}
    </>
  )
}

function PickedRecords({
  picked,
  records,
  tenant,
  session,
}: Readonly<{
  picked: PickedStop | null
  records: CallRecordsStore
  tenant: string
  session: string
}>) {
  const told = useTold(picked)
  if (picked === null)
    return <p className="omne-session-carrier-hint">点左边的一站，看它交给它的与它交回的。</p>
  return (
    <>
      <h3 className="omne-session-carrier-title">{picked.title}</h3>
      {told.length === 0 ? (
        <p className="omne-session-carrier-hint">这一站还没有交回的东西。</p>
      ) : (
        told.map(({ call, entry, withdrawn }) => (
          <section key={call} className="omne-session-carrier-call">
            <ToldCall records={records} asked={{ tenant, session, entry }} withdrawn={withdrawn} />
          </section>
        ))
      )}
    </>
  )
}

/** The page of a session that runs a graph handed in: the stop first, the graph and what it sent out, then the picked stop. */
function CarrierMain({
  loop,
  source,
  tenant,
  state,
  driver,
}: Readonly<{
  loop: LoopTab
  source: NonNullable<ReturnType<LoopTab['source']['get']>>
  tenant: string
  state: Open
  driver: SessionDriver
}>) {
  const [picked, setPicked] = useState<PickedStop | null>(null)
  return (
    <div className="omne-session-carrier">
      {state.notice === null ? null : <NoticeLine notice={state.notice} />}
      <div className="omne-session-carrier-head">
        <CarrierStop run={state.run} onStop={() => driver.cancel()} />
      </div>
      <div className="omne-session-carrier-body">
        <SessionLoopTab
          source={source}
          store={loop.children}
          tenant={tenant}
          session={state.session}
          enter={loop.enter}
          ended
          onSelect={setPicked}
        />
        <aside className="omne-session-carrier-stop" aria-label="点中的一站">
          <PickedRecords
            picked={picked}
            records={loop.records}
            tenant={tenant}
            session={state.session}
          />
        </aside>
      </div>
    </div>
  )
}

/** A session that runs a graph handed in when it was created has the graph for its main area; any other, the conversation. */
export function MainArea({
  loop,
  scope,
  state,
  driver,
  conversation,
}: Readonly<{
  loop: LoopTab
  scope: string
  state: Open
  driver: SessionDriver
  conversation: ReactNode
}>) {
  const source = useSyncExternalStore(loop.source.subscribe, loop.source.get)
  const kind = useLoopKind(loop.kinds, scope, state.session)
  if (source === undefined || kind !== 'graph') return conversation
  return <CarrierMain loop={loop} source={source} tenant={scope} state={state} driver={driver} />
}
