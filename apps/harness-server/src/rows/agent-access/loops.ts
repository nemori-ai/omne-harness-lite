import { nextLoop, pinnedLoop, type LoopEnginePorts } from '@omne-harness/agent'
import type { SessionLoopAt, SessionLoopRead, SessionLoops } from '@omne-harness/agent-access'
import {
  decodeAgentExecutionId,
  type Access,
  type AgentAdoptions,
  type AgentDirectory,
  type AgentExecutionId,
  type AgentInstanceId,
  type LoopAttendance,
  type LoopStandingObservation,
  type LoopStood,
} from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { standingOf, type SessionId, type WorkSnapshot } from '@omne-harness/session-contract'
import type { ToolRequestPorts } from '../../entry/tool-requests.ts'
import { chosenLoop } from '../session-access/loops.ts'
import { finalStandingBody, jsonOf, pinBody, standingFrame, type LoopBody } from './loop-shapes.ts'

export type LoopsPorts = Readonly<{
  readWork: ToolRequestPorts['readWork']
  loops: Pick<LoopEnginePorts<unknown>, 'journal' | 'definitions' | 'graphs'>
  adoptions: AgentAdoptions<unknown>
  instances: Pick<AgentDirectory<unknown>, 'connect'>
  /** The standing a run ended on as Session kept it, as plain data; null when none is kept. */
  ended(at: SessionLoopAt, run: string): Promise<unknown>
  /** Tells of every commit of the session with the kinds of the entries it wrote, until the returned function is called. */
  commits(tenant: TenantId, session: string, heard: (kinds: readonly string[]) => void): () => void
  loopAttendance?(
    at: SessionLoopAt,
    standing: LoopAttendance,
  ): Promise<LoopAttendance | 'unavailable'>
}>

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })
// The commits that change what a read of the loop answers: a run or an attempt begins or ends, an end is annotated, a declaration is adopted.
const BASIS: ReadonlySet<string> = new Set([
  'run.started',
  'run.attempt-started',
  'run.attempt-exited',
  'run.attempt-released',
  'run.terminal',
  'history.annotated',
  'session.declaration-adopted',
])

type Work = Pick<
  WorkSnapshot,
  'run' | 'definition' | 'changes' | 'creation' | 'executions' | 'attendance'
>

const accessOf = ({ principal, tenant }: SessionLoopAt): Access<unknown> => ({ principal, tenant })

const openOf = (work: Work): AgentExecutionId | null => {
  if (work.run.kind !== 'active') return null
  const decoded = decodeAgentExecutionId(work.run.execution.execution)
  return 'ok' in decoded ? decoded.ok : null
}

const ranOf = (work: Work): AgentExecutionId | undefined => {
  const ran = decodeAgentExecutionId(work.executions?.[0]?.execution.execution)
  return 'ok' in ran ? ran.ok : undefined
}

type Reads = ReturnType<typeof readsOf>

function readsOf(ports: LoopsPorts) {
  async function workOf(at: SessionLoopAt): Promise<Work | 'absent' | 'unavailable'> {
    const session = at.session as SessionId
    const work = await ports.readWork({ principal: at.principal, tenant: at.tenant, session })
    if (work === undefined) return 'unavailable'
    if ('ok' in work) return work.ok
    const { kind } = work.failure
    return kind === 'denied' || kind === 'invalid' ? 'absent' : 'unavailable'
  }

  // What the instance shows of where the execution stands; null when it has no live route or shows the standing of no loop.
  async function shownBy(
    at: SessionLoopAt,
    instance: AgentInstanceId,
    execution: AgentExecutionId,
    signal: AbortSignal,
  ) {
    const access = accessOf(at)
    const connected = await ports.instances.connect({ ...access, instance })
    if (!('ok' in connected) || connected.ok.kind !== 'live') return null
    return connected.ok.handle.standing?.({ ...access, execution, signal }) ?? null
  }

  async function standingNow(
    at: SessionLoopAt,
    instance: AgentInstanceId,
    execution: AgentExecutionId,
  ): Promise<LoopStood | null> {
    const leaving = new AbortController()
    try {
      const stream = await shownBy(at, instance, execution, leaving.signal)
      for await (const shown of stream ?? []) return shown.kind === 'standing' ? shown.value : null
      return null
    } finally {
      leaving.abort()
    }
  }

  async function openLoop(
    at: SessionLoopAt,
    execution: AgentExecutionId,
  ): Promise<SessionLoopRead> {
    const pinned = await pinnedLoop(ports.loops, accessOf(at), execution)
    if ('failure' in pinned) return UNAVAILABLE
    const { pin, attendance, graph, instance } = pinned.ok
    const loop = { pin: pinBody(pin), attendance, graph: jsonOf(graph) }
    const stood = await standingNow(at, instance, execution)
    const frame = stood === null ? null : standingFrame(execution, stood)
    if (frame === null) return { kind: 'read', loop: { kind: 'undriven', execution, loop } }
    const { revision, standing } = frame
    return { kind: 'read', loop: { kind: 'driven', execution, loop, revision, standing } }
  }

  async function lastOf(at: SessionLoopAt, work: Work) {
    const last = work.executions?.findLast(({ terminal }) => terminal !== null)
    if (last === undefined) return null
    const standing = finalStandingBody(await ports.ended(at, last.run))
    return standing === null ? null : { execution: last.execution.execution, standing }
  }

  async function idleLoop(at: SessionLoopAt, work: Work): Promise<SessionLoopRead> {
    const chosen = chosenLoop(work as WorkSnapshot)
    const loop =
      chosen.kind === 'none'
        ? null
        : chosen.kind === 'named'
          ? chosen.name
          : { digest: chosen.digest }
    const base = standingOf(work as WorkSnapshot).attendance
    const attendance = (await ports.loopAttendance?.(at, base)) ?? base
    if (attendance === 'unavailable') return UNAVAILABLE
    const of = { definition: work.definition.adopted, loop, execution: ranOf(work), attendance }
    const next = await nextLoop(ports, accessOf(at), of)
    if ('failure' in next) return UNAVAILABLE
    const last = await lastOf(at, work)
    const idle: LoopBody = {
      kind: 'idle',
      next: { pin: pinBody(next.ok.pin), graph: jsonOf(next.ok.graph) },
      ...(last === null ? {} : { last }),
    }
    return { kind: 'read', loop: idle }
  }

  async function read(at: SessionLoopAt): Promise<SessionLoopRead> {
    const work = await workOf(at)
    if (typeof work === 'string') return { kind: work }
    const open = openOf(work)
    return open === null ? idleLoop(at, work) : openLoop(at, open)
  }
  return { workOf, shownBy, read }
}

function watchOf(ports: LoopsPorts, { workOf, shownBy }: Reads): SessionLoops['watch'] {
  return async (at, listener) => {
    const first = await workOf(at)
    if (typeof first === 'string') return first
    let stopped = false
    let open = openOf(first)
    let following: AbortController | null = null
    let unread = false
    let turn: Promise<void> = Promise.resolve()

    const letGo = (): void => {
      following?.abort()
      following = null
    }
    // Follows what the instance the record names shows of the open execution, for as long as it shows a standing or none yet.
    async function follow(execution: AgentExecutionId): Promise<void> {
      const pinned = await pinnedLoop(ports.loops, accessOf(at), execution)
      if (stopped || open !== execution) return
      if ('failure' in pinned) {
        unread = true
        return
      }
      if (unread) listener.changed()
      unread = false
      const mine = new AbortController()
      const stream = await shownBy(at, pinned.ok.instance, execution, mine.signal)
      if (stopped || open !== execution || following !== null || stream === null) return
      following = mine
      const left = (): void => {
        if (following === mine) letGo()
      }
      void passOn(execution, stream, mine.signal).then(lost => {
        left()
        if (lost) listener.changed()
      }, left)
    }
    // Passes each standing on until the instance stops showing one it showed, or ends what it shows: then the basis changed.
    async function passOn(
      execution: AgentExecutionId,
      stream: AsyncIterable<LoopStandingObservation>,
      signal: AbortSignal,
    ): Promise<boolean> {
      let seen = false
      for await (const shown of stream) {
        if (signal.aborted) return false
        const frame = shown.kind === 'standing' ? standingFrame(execution, shown.value) : null
        if (frame === null && (seen || shown.kind === 'ended')) return true
        if (frame === null) continue
        seen = true
        listener.stands(frame)
      }
      return false
    }
    async function look(kinds: readonly string[]): Promise<void> {
      if (stopped) return
      if (kinds.some(kind => BASIS.has(kind))) {
        const work = await workOf(at)
        if (stopped) return
        if (work === 'absent') return close()
        listener.changed()
        const now = typeof work === 'string' ? open : openOf(work)
        if (now !== open) letGo()
        open = now
      }
      if (open !== null && following === null) await follow(open)
    }
    const unsubscribe = ports.commits(at.tenant, at.session, kinds => {
      turn = turn.then(() => look(kinds)).catch(() => undefined)
    })
    const stop = (): void => {
      stopped = true
      unsubscribe()
      letGo()
    }
    function close(): void {
      stop()
      listener.closed()
    }
    turn = turn.then(() => look([])).catch(() => undefined)
    return stop
  }
}

export function createSessionLoops(ports: LoopsPorts): SessionLoops {
  const reads = readsOf(ports)
  return { read: reads.read, watch: watchOf(ports, reads) }
}
