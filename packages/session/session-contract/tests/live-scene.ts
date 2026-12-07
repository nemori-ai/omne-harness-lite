import type { Message } from '@omne-harness/message'
import type {
  ConsumptionId,
  InputId,
  SessionEntriesInterpretation,
} from '@omne-harness/session-contract'
import {
  assistantMessage,
  evidence,
  operationId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { digestOf } from '../src/operations.ts'
import type { LiveFrameFact } from '../src/live-fold.ts'
import { open, participation } from './scene.ts'

export const LIVE_CALL = 'call-live'
export const liveProducer = (call = LIVE_CALL) => ({ kind: 'model', call }) as const

export const atOf = (frame: LiveFrameFact): string =>
  frame.kind === 'gap'
    ? `gap-${frame.from}-${frame.to}`
    : frame.kind === 'ended'
      ? 'ended'
      : `seq-${frame.seq}`

const liveReminder = (call: string, at: string): Message =>
  ({
    id: `msg_${digestOf(['heard', call, at]).slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${digestOf(['heard', call, at]).slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text: `Live call ${call}: heard ${at}.`,
      },
    ],
  }) as unknown as Message

/** What the adapter hears of one frame: the frame typed, and the producer's words beside it. */
export function heardFrame(frame: LiveFrameFact, said: unknown = { ...frame }) {
  const at = atOf(frame)
  return {
    kind: 'live-heard',
    producer: liveProducer(frame.call),
    at,
    said,
    frame,
    reminder: liveReminder(frame.call, at),
    source: evidence(`live/${frame.call}/${at}`),
  } satisfies SessionEntriesInterpretation
}

/** A session whose active Run opened live calls: each is registered for the purpose given. */
export async function openedLive(
  purpose: 'live' | 'main' = 'live',
  calls: readonly string[] = [LIVE_CALL],
) {
  const s = await open()
  const { run, advance } = await s.active()
  const execution = run.execution.execution
  const consumptions: ConsumptionId[] = []
  for (const [at, call] of calls.entries()) {
    const consumption = (
      at === 0 ? 'live-consumption' : `live-consumption-${call}`
    ) as ConsumptionId
    consumptions.push(consumption)
    const binding = {
      producer: liveProducer(call),
      action: `loop-call-${at + 1}`,
      consumer: {
        owner: 'agent',
        work: `${execution}/s${at + 1}`,
        position: `I${at + 3}`,
        purpose: 'main',
      },
      request: evidence(`request-${call}`),
      initiatingAttempt: advance.attempt,
    }
    succeeded(
      await s.project(
        {
          ...s.base,
          run: run.run,
          execution,
          revision: String(at + 1),
          sequence: String(at + 1),
          source: evidence(call),
          consequences: [
            {
              kind: 'call-registration',
              consumption,
              registration: { kind: 'associated', binding, purpose },
            },
            {
              kind: 'waiting',
              waiting: [{ kind: 'producer', binding, position: binding.consumer.position }],
            },
          ],
        },
        operationId(call),
      ),
      'registration',
    )
  }
  return { s, run: run.run, execution, consumption: consumptions[0]!, consumptions }
}
export type OpenedLive = Awaited<ReturnType<typeof openedLive>>

/** A step of the active Run takes these inputs: Session delivers them in the same commit. */
export async function deliverLive(c: OpenedLive, name: string, inputs: readonly InputId[]) {
  const { run } = await c.s.read()
  const written = run.kind === 'active' ? BigInt(run.execution.revision ?? '0') + 1n : 1n
  return c.s.commit({
    kind: 'recordMessage',
    input: {
      ...c.s.base,
      operation: operationId(`deliver-${name}`),
      participation: {
        ...participation(c.execution, 'delivered'),
        operation: `agent-deliver-${name}`,
        written: String(written),
      },
      value: {
        inputs,
        source: evidence(`agent/step/${name}`),
        admission: evidence(`agent/step/${name}`),
      },
    },
  })
}

/** The model view of the session, as Session materializes it. */
export async function modelRows(c: OpenedLive) {
  const view = succeeded(
    await c.s.port.history.readModelView({
      ...c.s.access,
      basis: null,
      after: null,
      pageBytes: 1_000_000,
    }),
    'view',
  )
  return view.kind === 'page' ? view.rows : []
}

/** The model of the active Run answers: the inputs delivered so far are behind a reply now. */
export async function replyLive(c: OpenedLive, name: string) {
  const { run } = await c.s.read()
  const written = run.kind === 'active' ? BigInt(run.execution.revision ?? '0') + 1n : 1n
  return c.s.commit({
    kind: 'recordMessage',
    input: {
      ...c.s.base,
      operation: operationId(`message-${name}`),
      participation: {
        ...participation(c.execution, 'message'),
        operation: `agent-message-${name}`,
        written: String(written),
      },
      value: {
        message: assistantMessage(name),
        source: evidence(`agent/source/${name}`),
        admission: evidence(`agent/admission/${name}`),
        consumption: null,
      },
    },
  })
}
