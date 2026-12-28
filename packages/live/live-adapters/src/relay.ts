import type { LoopLiveLine, LoopRelayed } from '@omne-harness/agent-contract'
import type { IntakeContent } from '@omne-harness/live-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { LiveFrameFact, SessionId, WorkPort, WorkSent } from '@omne-harness/session-contract'
import { LIVE_ERRAND, LIVE_HEARD } from './sources.ts'
import { BOTH, MODEL, PEOPLE, systemInput, type SystemWords } from './system-input.ts'

/** The two ends of a call: the front an execution runs in, and the session the call is with. */
export type CallEnds = Readonly<{ tenant: TenantId; front: SessionId; line: SessionId }>
export type LiveLinePorts<P> = Readonly<{
  /** Null: this execution runs in no front. */
  endsOf(at: Readonly<{ principal: P; tenant: TenantId }>): Promise<CallEnds | null | 'unavailable'>
  send: WorkPort['send']
}>

type Heard = Readonly<{ at: string; words: SystemWords }>
type Ended = Extract<LiveFrameFact, { kind: 'ended' }>
type Fields = Readonly<Record<string, unknown>>
const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null ? (value as Fields) : {}

function endedFrame(call: string, end: Fields): Ended {
  const { kind, fault } = end
  const outcome = kind as NonNullable<Ended['outcome']>
  const reason = fields(fault)['cause']
  return typeof reason === 'string'
    ? { call, kind: 'ended', outcome, reason }
    : { call, kind: 'ended', outcome }
}

const HOW: Readonly<Record<string, string>> = {
  completed: 'it ended',
  interrupted: 'it was interrupted',
}

/** One frame of a call as an input of the session: what was said reaches its model folded, by the frame; how it ended, in words. */
function heardOf(call: string, item: Extract<LoopRelayed, { kind: 'heard' }>): Heard | null {
  const { gap, ended, seq: at, at: time, event } = fields(item.said)
  const input = (key: string, frame: LiveFrameFact, text: string, wake = false): Heard => {
    const seen = frame.kind === 'ended' ? BOTH : PEOPLE
    const words = { text: `Live call ${call}: ${text}.`, seen, said: fields(item.said), frame }
    return { at: key, words: { ...words, wake } }
  }
  if (gap !== undefined) {
    const { from, to } = gap as Readonly<{ from: number; to: number }>
    const lost = `events ${String(from)} to ${String(to)} were dropped`
    return input(`gap-${String(from)}-${String(to)}`, { call, kind: 'gap', from, to }, lost)
  }
  if (ended !== undefined) {
    const frame = endedFrame(call, fields(ended))
    const how = HOW[frame.outcome ?? ''] ?? `it failed (${frame.reason ?? 'no cause given'})`
    return input('ended', frame, how)
  }
  const { t, who, text, startMs, endMs } = fields(event)
  if (typeof at !== 'number') return null
  const seq = `seq-${String(at)}`
  if (t === 'started') {
    const frame = { call, kind: 'started', seq: at, at: String(time) } as const
    return input(seq, frame, 'it opened')
  }
  if (t !== 'transcript') return null
  const spoken = { who, text, startMs, endMs } as Readonly<{
    who: 'caller' | 'model'
    text: string
  }>
  const frame: LiveFrameFact = { call, kind: 'transcript', seq: at, ...spoken }
  return input(seq, frame, `the ${spoken.who} said: ${spoken.text}`, item.wake && who === 'caller')
}

export const errandText = (id: string, text: string | null): string =>
  [
    `The person asks you, on the live call that is open, to do now what they just said there. This is errand ${id} of the call.`,
    ...(text === null ? [] : [text]),
  ].join('\n')

function errandOf(
  call: string,
  front: SessionId,
  { id, text, media, seq }: Extract<LoopRelayed, { kind: 'errand' }>,
): Heard {
  const said = { call, front, errand: id }
  const contents = media as unknown as readonly IntakeContent[]
  const words = { text: errandText(id, text), seen: MODEL, said, contents }
  return {
    at: `errand/${id}`,
    words: seq === null ? words : { ...words, frame: { call, kind: 'delegation', seq } },
  }
}

const NO_FRONT = { refused: 'this execution runs in no front of a call' }
const NO_FRAME = { refused: 'a frame of a call that says nothing the session is told' }

/** What comes out of a call, given to the session the call is with: one thing is one input, whoever asks again. */
export function createLiveLine<P>({ endsOf, send }: LiveLinePorts<P>): LoopLiveLine<P> {
  const unavailable = (diagnostic: string) =>
    fail({ kind: 'unavailable', owner: '@omne-harness/live-adapters', diagnostic } as const)
  return {
    async give({ principal, tenant, call, item }) {
      const ends = await endsOf({ principal, tenant })
      if (ends === 'unavailable') return unavailable('the front of the call cannot be read now')
      if (ends === null) return succeed(NO_FRONT)
      const source = item.kind === 'heard' ? LIVE_HEARD : LIVE_ERRAND
      const given = item.kind === 'heard' ? heardOf(call, item) : errandOf(call, ends.front, item)
      if (given === null) return succeed(NO_FRAME)
      const sent = (words: SystemWords): Promise<WorkSent> =>
        send({
          tenant: ends.tenant,
          session: ends.line,
          source,
          request: `${call}/${given.at}`,
          input: id => systemInput(source, id, words),
        })
      const first = await sent(given.words)
      // So much was said that none more can wait: the same input wakes the agent, who then reads it all.
      const full = first.kind === 'later' && first.full === true && item.kind === 'heard'
      const answer = full ? await sent({ ...given.words, wake: true }) : first
      switch (answer.kind) {
        case 'arrived':
          return succeed('taken')
        case 'refused':
          return succeed({ refused: `${answer.reason}: ${answer.detail}` })
        case 'later':
          return unavailable(answer.diagnostic)
        case 'unknown':
          return unavailable('it is not known whether the session took it')
      }
    },
  }
}
