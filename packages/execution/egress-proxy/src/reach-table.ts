import type { DestinationKey, ReachAnswer } from '@omne-harness/execution-environment-contract'

export type HolderId = string
export type ConnectionId = string
type Open = Extract<ReachAnswer, { kind: 'open' }>
type Shut = Extract<ReachAnswer, { kind: 'shut' }>

/** What the proxy knows of the destinations of one sandbox, for the call that holds it. Null: only what a call left runs. */
export type ReachTable = Readonly<{
  holder: HolderId | null
  known: ReadonlyMap<DestinationKey, Open | Shut | Readonly<{ kind: 'asking' }>>
  held: ReadonlyMap<ConnectionId, DestinationKey>
}>

export type ReachEvent =
  | Readonly<{ kind: 'held-by'; holder: HolderId | null }>
  | Readonly<{ kind: 'connect'; connection: ConnectionId; to: DestinationKey }>
  | Readonly<{ kind: 'answered'; for: HolderId; to: DestinationKey; answer: ReachAnswer }>
  | Readonly<{ kind: 'waited-out' | 'hung-up'; connection: ConnectionId }>

export type ReachEffect =
  | Readonly<{ kind: 'ask'; for: HolderId; to: DestinationKey }>
  | Readonly<{ kind: 'let-go'; for: HolderId; to: DestinationKey }>
  | Readonly<{ kind: 'pass'; connection: ConnectionId; by: Open }>
  | Readonly<{ kind: 'refuse'; connection: ConnectionId; by: Shut }>

const shut = (why: string): Shut => ({ kind: 'shut', why })
export const NOBODY_ANSWERS = shut(
  'the call that started this is over, and nothing new opens after it',
)
export const NO_ANSWER = shut('whether this may be reached could not be told')
export const STILL_ASKING = shut('still being decided: run it again shortly')

export function reachTableOf(
  holder: HolderId | null,
  brought: readonly (readonly [DestinationKey, Open])[],
): ReachTable {
  return { holder, known: new Map(brought), held: new Map() }
}

const waitingFor = ({ held }: ReachTable, to: DestinationKey) =>
  [...held].filter(([, wanted]) => wanted === to).map(([connection]) => connection)

/** The one place that opens a destination. Pure: whoever keeps the table carries out what it answers, in order. */
export function reachStep(
  table: ReachTable,
  event: ReachEvent,
): readonly [ReachTable, readonly ReachEffect[]] {
  switch (event.kind) {
    case 'connect':
      return connected(table, event.connection, event.to)
    case 'answered':
      return answered(table, event)
    case 'held-by':
      return handedOver(table, event.holder)
    case 'waited-out':
    case 'hung-up': {
      const { connection } = event
      if (!table.held.has(connection)) return [table, []]
      const held = new Map(table.held)
      held.delete(connection)
      const isRefused = event.kind === 'waited-out'
      return [
        { ...table, held },
        isRefused ? [{ kind: 'refuse', connection, by: STILL_ASKING }] : [],
      ]
    }
    default: {
      const exhaustive: never = event
      return exhaustive
    }
  }
}

function connected(
  table: ReachTable,
  connection: ConnectionId,
  to: DestinationKey,
): readonly [ReachTable, readonly ReachEffect[]] {
  const by = table.known.get(to)
  if (by?.kind === 'open') return [table, [{ kind: 'pass', connection, by }]]
  if (by?.kind === 'shut') return [table, [{ kind: 'refuse', connection, by }]]
  if (table.holder === null) return [table, [{ kind: 'refuse', connection, by: NOBODY_ANSWERS }]]
  const held = new Map(table.held).set(connection, to)
  if (by?.kind === 'asking') return [{ ...table, held }, []]
  const known = new Map(table.known).set(to, { kind: 'asking' })
  return [{ ...table, known, held }, [{ kind: 'ask', for: table.holder, to }]]
}

/** An answer counts only while its question is out, and only for the call it was asked for. */
function answered(
  table: ReachTable,
  { for: asked, to, answer }: Extract<ReachEvent, { kind: 'answered' }>,
): readonly [ReachTable, readonly ReachEffect[]] {
  if (asked !== table.holder || table.known.get(to)?.kind !== 'asking') return [table, []]
  const waiting = waitingFor(table, to)
  const known = new Map(table.known)
  const held = new Map(table.held)
  for (const connection of waiting) held.delete(connection)
  if (answer.kind === 'unavailable') known.delete(to)
  else known.set(to, answer)
  return [
    { ...table, known, held },
    waiting.map(connection =>
      answer.kind === 'open'
        ? { kind: 'pass', connection, by: answer }
        : { kind: 'refuse', connection, by: answer.kind === 'shut' ? answer : NO_ANSWER },
    ),
  ]
}

/** What the last call was told stays open to what it left behind; the next call starts from nothing. */
function handedOver(
  table: ReachTable,
  holder: HolderId | null,
): readonly [ReachTable, readonly ReachEffect[]] {
  if (holder === table.holder) return [table, []]
  const asking = [...table.known].filter(([, { kind }]) => kind === 'asking').map(([to]) => to)
  const known = holder === null ? new Map(table.known) : new Map()
  for (const to of asking) known.delete(to)
  return [
    { holder, known, held: new Map() },
    [
      ...[...table.held.keys()].map(
        connection => ({ kind: 'refuse', connection, by: NOBODY_ANSWERS }) as const,
      ),
      ...asking.map(to => ({ kind: 'let-go', for: table.holder ?? '', to }) as const),
    ],
  ]
}
