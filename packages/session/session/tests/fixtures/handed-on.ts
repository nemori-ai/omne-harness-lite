import { vi } from 'vitest'
import { fail } from '@omne-harness/operation-result'
import {
  CONTINUITY_HANDOFF_PURPOSE,
  deliveryOf,
  deriveHandoffSessionId,
  forwardOperation,
  lineOf,
  type HandoffBaton,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { creation, evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import type { ContinuityHandoffPort } from '../../src/index.ts'
import { memoryBackend, type BackendFactory } from './backends.ts'
import { turn } from './control-fixture.ts'
import { endRun } from './ended-run.ts'
import { harness, TENANT_A, type Harness } from './harness.ts'

type CreationAnswer = Awaited<ReturnType<ContinuityHandoffPort['create']>>

export const BATON: HandoffBaton = {
  text: '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nledger',
  archive: 'session-1',
  originChain: ['session-0'],
  diagnostic: 'hot-state-saturation(D=0.244,k=14)',
}
const LOST = { kind: 'later', diagnostic: 'the answer was lost' } as const
const INTERVAL = 10_000

/** One step of the drive goes wrong, before it had an effect or after: its answer is lost, or the process is gone from then on. */
export type Mishap = Readonly<{
  at: number
  side: 'before' | 'after'
  what: 'answer-lost' | 'process-gone'
}>

function lifeOf(mishap: Mishap | null) {
  let steps = 0
  let gone = false
  return {
    steps: () => steps,
    isGone: () => gone,
    async step<T>(act: () => Promise<T>, lost: T): Promise<T> {
      if (gone) return lost
      steps += 1
      if (mishap?.at !== steps) return act()
      const { side, what } = mishap
      if (what === 'process-gone' && side === 'before') gone = true
      if (side === 'before') return lost
      await act()
      if (what === 'process-gone') gone = true
      return lost
    },
  }
}
type Life = ReturnType<typeof lifeOf>

/** The port of the assembly over the real intake faces, and what it was asked to do. */
function portOver(h: () => Harness, life: Life) {
  const created: string[] = []
  const rests: boolean[] = []
  const forwarded: string[] = []
  let asked = 0
  const value: ContinuityHandoffPort = {
    create: input =>
      life.step<CreationAnswer>(async () => {
        asked += 1
        rests.push(input.rests)
        const model = { name: `model-${String(asked)}`, basis: evidence('model') }
        const made = await h()
          .faces('intake')
          .management.create({
            ...h().access(String(input.successor)),
            operation: input.operation,
            creation: creation({
              ...input.carried,
              initialModelSelection: model,
              purpose: CONTINUITY_HANDOFF_PURPOSE,
              line: lineOf(input.origin),
              relation: {
                kind: 'handoff',
                origin: input.origin.session,
                basis: input.basis,
                chain: [...input.baton.originChain, input.origin.session] as SessionId[],
              },
            }),
          })
        if ('failure' in made) return { kind: 'later', diagnostic: made.failure.kind }
        h().bindings.controls.bind(TENANT_A, input.successor)
        created.push(String(input.successor))
        return { kind: 'done' }
      }, LOST),
    forward: input =>
      life.step(async () => {
        const accepted = await h()
          .faces('intake')
          .work.accept({
            ...h().access(String(input.successor)),
            operation: forwardOperation(input.successor, input.value.input),
            value: input.value,
          })
        if ('failure' in accepted) return deliveryOf(accepted)
        forwarded.push(String(input.value.input))
        return { kind: 'arrived' }
      }, LOST),
  }
  return { value, created, rests, forwarded }
}

export async function settle(): Promise<void> {
  for (let round = 0; round < 30; round += 1) await turn()
}
export const read = async (h: Harness, session: string): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access(session)), `read ${session}`)
export const handoffsOf = (snapshot: WorkSnapshot) =>
  snapshot.tasks.filter(task => task.kind === 'continuity-handoff')

/** A process that drives handoffs over this storage. */
export async function processOver(backend: BackendFactory, mishap: Mishap | null = null) {
  const life = lifeOf(mishap)
  let current: Harness | null = null
  const port = portOver(() => {
    if (current === null) throw new Error('no harness yet')
    return current
  }, life)
  const h = await harness({ backend, advance: true, continuityHandoff: port.value })
  current = h
  h.view.onCommit((input, next) => {
    const { command } = input
    const unknown = fail({ kind: 'commit-unknown', operation: operationId('lost') } as const)
    if (command.kind === 'receive' && command.input.fact.kind === 'continuity-handoff')
      return life.step(next, unknown as Awaited<ReturnType<typeof next>>)
    return life.isGone() ? Promise.resolve(unknown as Awaited<ReturnType<typeof next>>) : next()
  })
  return { h, port, life }
}
export type Process = Awaited<ReturnType<typeof processOver>>

/** Another process over the storage of one that may be gone, which knows every session of it. */
export async function processAfter(
  { h }: Process,
  sessions: readonly SessionId[],
): Promise<Process> {
  const { backend } = h
  const made = await processOver({
    name: backend.name,
    open: async () => ({ ...backend, dispose: async () => undefined }),
  })
  for (const session of sessions) made.h.bindings.controls.bind(TENANT_A, session)
  return made
}

export type HandedOnBy = 'completed' | 'stopped' | 'archived'

/** `session-1` hands its work on in a Run with three inputs waiting; the Run is still going. */
export async function handedOn(
  backend: BackendFactory = memoryBackend,
  mishap: Mishap | null = null,
) {
  const made = await processOver(backend, mishap)
  const { h } = made
  await h.create()
  await h.accept('first')
  await vi.waitFor(async () => {
    if ((await read(h, 'session-1')).run.kind !== 'active') throw new Error('no Run yet')
  })
  await h.accept('second')
  await h.accept('third')
  const origin = await read(h, 'session-1')
  if (origin.run.kind !== 'active') throw new Error('expected an active Run')
  const operation = operationId('handoff-op')
  const ended = succeeded(
    await h.backend.transactions.commit({
      access: h.access(),
      command: {
        kind: 'endCompaction',
        input: {
          ...h.access(),
          operation,
          participation: {
            execution: origin.run.execution.execution,
            operation: 'agent-processed',
            joint: 'processed',
            written: '2',
            handover: evidence('processed'),
          },
          ended: {
            ending: 'handoff-advised',
            calledFor: 'budget',
            reason: 'sensor',
            baton: BATON,
          },
          completion: evidence('handoff/completion'),
        },
      },
      guards: [],
    }),
    'endCompaction',
  )
  const successor = deriveHandoffSessionId(TENANT_A, origin.session, operation)
  return { ...made, ended, successor }
}

/** The Run that handed the work on ends, as its execution reports it, by a stop, or with its session. */
export async function leave(h: Harness, by: HandedOnBy): Promise<void> {
  if (by === 'archived')
    succeeded(
      await h.faces('intake').work.control({
        ...h.access(),
        operation: operationId('archive'),
        intent: { kind: 'archive' },
      }),
      'archive',
    )
  else await endRun(h, by)
  const { revision } = await read(h, 'session-1')
  h.instance.committed({
    tenant: TENANT_A,
    session: h.access().session,
    revision,
    source: evidence('ended'),
    kinds: ['session.handed-off', 'run.terminal'],
  })
  await settle()
}

/** Goes on until nothing is owed or the process is gone. */
async function goOn({ h, life }: Process): Promise<void> {
  await vi.waitFor(
    async () => {
      if (life.isGone() || handoffsOf(await read(h, 'session-1')).length === 0) return
      h.clock.controls.advance(INTERVAL)
      await settle()
      throw new Error('the handoff is still owed')
    },
    { timeout: 10_000, interval: 1 },
  )
}

/** What a process may be at when it goes wrong: the successor, its three inputs, the end of the task. */
const STEPS = [1, 2, 3, 4, 5] as const
export const mishaps = (whats: readonly Mishap['what'][]): readonly Mishap[] =>
  whats.flatMap(what =>
    STEPS.flatMap(at => (['before', 'after'] as const).map(side => ({ at, side, what }))),
  )

/** The work is handed on whatever went wrong on the way: one successor, each input once and in its order, nothing left behind. */
export async function handsOnOnce(
  backend: BackendFactory,
  by: HandedOnBy,
  mishap: Mishap | null,
  opened: Harness[],
) {
  const first = await handedOn(backend, mishap)
  opened.push(first.h)
  await leave(first.h, by)
  await goOn(first)
  const processes: Process[] = [first]
  if (first.life.isGone()) {
    const second = await processAfter(first, [first.h.access().session, first.successor])
    opened.unshift(second.h)
    processes.push(second)
    succeeded(await second.h.instance.maintain(TENANT_A), 'maintain')
    await settle()
    await goOn(second)
  }
  const { h, successor } = first
  const [origin, next] = [await read(h, 'session-1'), await read(h, String(successor))]
  const all = <T>(of: (made: Process) => readonly T[]) => [...new Set(processes.flatMap(of))]
  return {
    wentWrong: mishap === null || first.life.steps() >= mishap.at,
    tasks: handoffsOf(origin).length,
    left: origin.pending.map(String),
    created: all(({ port }) => port.created),
    rests: all(({ port }) => port.rests),
    waiting: next.pending.map(String),
    chain: next.relation?.kind === 'handoff' ? next.relation.chain : null,
    successor: String(successor),
  }
}
