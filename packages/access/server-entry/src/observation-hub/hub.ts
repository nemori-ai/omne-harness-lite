import type { ServerResponse } from 'node:http'
import type { FrameSource } from '@omne-harness/access-cordis-contract'
import { writeJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'
import type { ObservationContract } from '@omne-harness/public-contract'
import { EMPTY_BODY, OPEN_GATE, writeAnswer, type OutboundGate } from '../pipeline/answer.ts'
import { watchCall } from '../pipeline/watch.ts'
import type { Entered } from '../registry/registry.ts'
import type { Clock } from '../settle/settle.ts'
import {
  createObservationRecords,
  type Ended,
  type EndReason,
  type LoginCheck,
  type ObservationClaim,
} from './records.ts'
import { SseStream } from './sse.ts'

export type HubDiagnosticCode =
  | 'access.observation-full'
  | 'access.frame-source-fault'
  | 'access.frame-rejected'
  | 'access.frame-queue-full'

export type HubSettings = Readonly<{
  limits: Readonly<{ perLogin: number; perInstance: number }>
  heartbeatMs: number
  loginCheckIntervalMs: number
  frameQueueBytes: number
  graceMs: number
  clock: Clock
  writeLimits: JsonLimits
  beforeOutbound?: OutboundGate
  onUnwatched?: ((unit: string) => void) | undefined
}>

export type HubOpen = Readonly<{
  entered: Entered
  contract: ObservationContract
  source: FrameSource<ObservationContract>
  principal: unknown
  messageId: string
  /** The revision every frame is written at: the lesser of the protocol's and the caller's. */
  revision?: number
  open: unknown
  key: string
  unit?: string
  loginKey?: string
  checkLogin?: () => Promise<LoginCheck>
  reportAccess?: () => void
  note: (code: HubDiagnosticCode) => void
  res: ServerResponse
  /** The stream is open: the place this request held in the in-flight budget is given back; the observation counts against its own bounds from now. */
  established?: () => void
}>

export type ObservationHub = Readonly<{
  open: (input: HubOpen) => Promise<void>
  watched: (unit: string) => boolean
  endUnit: (unit: string) => void
  endAll: () => Promise<void>
}>

type Reason = EndReason<string>

function text(fields: readonly (readonly [string, JsonValue])[]): string {
  return writeJsonText({ kind: 'object', entries: fields.map(([key, value]) => ({ key, value })) })
}

const endedText = (reason: string): string =>
  text([
    ['kind', { kind: 'string', value: 'ended' }],
    ['reason', { kind: 'string', value: reason }],
  ])

const frameText = (frame: JsonValue): string =>
  text([
    ['kind', { kind: 'string', value: 'frame' }],
    ['frame', frame],
  ])

function endsWithin(contract: ObservationContract, reason: unknown): reason is string {
  return (
    typeof reason === 'string' &&
    (reason === 'denied' || reason === 'unavailable' || contract.ends.includes(reason))
  )
}

type Step =
  | Readonly<{ kind: 'frame'; value: unknown }>
  | Readonly<{ kind: 'done'; value: unknown }>
  | Readonly<{ kind: 'threw' }>
  | Readonly<{ kind: 'ended' }>

function endOf(
  step: Exclude<Step, { kind: 'frame' }>,
  contract: ObservationContract,
): Readonly<{ reason: Reason; code?: HubDiagnosticCode }> | undefined {
  switch (step.kind) {
    case 'ended':
      return undefined
    case 'threw':
      return { reason: 'unavailable', code: 'access.frame-source-fault' }
    case 'done':
      return endsWithin(contract, step.value)
        ? { reason: step.value }
        : { reason: 'unavailable', code: 'access.frame-source-fault' }
  }
}

type Frames = AsyncGenerator<unknown, unknown>
/** The frames of an observation, and which of them need not wait at the gate; one that cannot say waits. */
type Accepted = Readonly<{ frames: Frames; paced: boolean; free(frame: unknown): boolean }>

type Opened = Readonly<{
  frames: Frames
  paced?: boolean
  restsOnNothing?: ((frame: never) => boolean) | undefined
}>

function acceptedOf({ frames, paced = false, restsOnNothing }: Opened): Accepted {
  return {
    frames,
    paced,
    free(frame) {
      try {
        return restsOnNothing?.(frame as never) === true
      } catch {
        return false
      }
    },
  }
}

const ENDED = { kind: 'ended' } as const

/** Takes its listener off when it is over: an observation outlives its frames, and a wait left on it keeps them. */
async function unlessEnded<T>(work: Promise<T>, ended: AbortSignal): Promise<T | typeof ENDED> {
  const stop = Promise.withResolvers<typeof ENDED>()
  const onEnd = (): void => stop.resolve(ENDED)
  if (ended.aborted) onEnd()
  ended.addEventListener('abort', onEnd, { once: true })
  try {
    return await Promise.race([work, stop.promise])
  } finally {
    ended.removeEventListener('abort', onEnd)
  }
}

async function nextStep(frames: Frames, ended: AbortSignal): Promise<Step> {
  const next = frames.next().then(
    (result): Step =>
      result.done === true
        ? { kind: 'done', value: result.value }
        : { kind: 'frame', value: result.value },
    (): Step => ({ kind: 'threw' }),
  )
  return unlessEnded(next, ended)
}

export function createObservationHub(settings: HubSettings): ObservationHub {
  const pass = settings.beforeOutbound ?? OPEN_GATE
  const records = createObservationRecords<string>({
    limits: { ...settings.limits, cancelRetentionMs: 0 },
    loginCheckIntervalMs: settings.loginCheckIntervalMs,
    clock: settings.clock,
    ...(settings.onUnwatched === undefined ? {} : { onUnwatched: settings.onUnwatched }),
  })

  const drained = async (stream: SseStream, res: ServerResponse): Promise<void> => {
    const cancel = settings.clock.schedule(settings.graceMs, () => res.destroy())
    await stream.finished
    cancel()
  }

  async function decide(input: HubOpen, source: AbortController): Promise<Accepted | undefined> {
    const { entered, res, messageId, note } = input
    const watch = watchCall(entered.signal, res)
    const decided = await watch.attend(() =>
      input.source(
        {
          principal: input.principal as never,
          messageId,
          revision: input.revision ?? entered.revision,
          signal: source.signal,
        },
        input.open,
      ),
    )
    watch.release()
    if (decided.kind === 'done' && decided.value.outcome === 'succeeded')
      return acceptedOf(decided.value)
    if (decided.kind === 'interrupted' && decided.by === 'gone') return undefined
    if (decided.kind === 'threw') note('access.frame-source-fault')
    const outcome = decided.kind === 'done' ? decided.value.outcome : 'basis-unavailable'
    await writeAnswer(res, { outcome, body: EMPTY_BODY, messageId, close: false }, pass)
    return undefined
  }

  function endBy(
    input: HubOpen,
    claim: ObservationClaim<string>,
    step: Exclude<Step, { kind: 'frame' }>,
  ): void {
    const end = endOf(step, input.contract)
    if (end === undefined) return
    if (end.code !== undefined) input.note(end.code)
    claim.end(end.reason)
  }

  function put(
    input: HubOpen,
    claim: ObservationClaim<string>,
    stream: SseStream,
    frame: unknown,
    free: boolean,
  ): boolean {
    const written = input.contract.frame.write(frame, settings.writeLimits, input.revision)
    if (!written.ok) {
      input.note('access.frame-rejected')
      claim.end('unavailable')
      return false
    }
    stream.event(frameText(written.value), free)
    return true
  }

  async function pump(
    input: HubOpen,
    claim: ObservationClaim<string>,
    stream: SseStream,
    { frames, paced, free }: Accepted,
    ended: AbortSignal,
  ): Promise<void> {
    let report = input.reportAccess
    for (;;) {
      const step = await nextStep(frames, ended)
      if (step.kind !== 'frame') return endBy(input, claim, step)
      if (!put(input, claim, stream, step.value, free(step.value))) return
      report?.()
      report = undefined
      if (stream.queuedFrameBytes > settings.frameQueueBytes) {
        input.note('access.frame-queue-full')
        claim.end('capacity')
        input.res.destroy()
        return
      }
      if (paced) await unlessEnded(stream.written(), ended)
    }
  }

  async function open(input: HubOpen): Promise<void> {
    const { entered, res, messageId } = input
    const ended = new AbortController()
    const claim = records.claim({
      key: input.key,
      ...(input.unit === undefined ? {} : { unit: input.unit }),
      ...(input.loginKey === undefined ? {} : { loginKey: input.loginKey }),
      ...(input.checkLogin === undefined ? {} : { checkLogin: input.checkLogin }),
      endFrame: endedText,
      onEnded: (_ended: Ended<string>) => ended.abort(),
    })
    if (claim === undefined) {
      input.note('access.observation-full')
      await writeAnswer(
        res,
        { outcome: 'basis-unavailable', body: EMPTY_BODY, messageId, close: false },
        pass,
      )
      return entered.leave()
    }
    const source = new AbortController()
    const accepted = await decide(input, source)
    if (accepted === undefined) {
      claim.discard()
      source.abort()
      return entered.leave()
    }
    const stream = new SseStream(res, settings.heartbeatMs, settings.clock, pass)
    stream.open(200, undefined, { 'omne-message-id': messageId })
    input.established?.()
    claim.attach(stream)
    if (!ended.signal.aborted) {
      const onAbort = (): void => claim.end('unavailable')
      entered.signal.addEventListener('abort', onAbort)
      if (entered.signal.aborted) onAbort()
      await pump(input, claim, stream, accepted, ended.signal)
      entered.signal.removeEventListener('abort', onAbort)
    }
    source.abort()
    void accepted.frames.return(undefined).catch(() => {})
    await drained(stream, res)
    entered.leave()
  }

  return {
    open,
    watched: records.watched,
    endUnit: unit => records.endUnit(unit, 'unavailable'),
    endAll: () => records.endAll('unavailable'),
  }
}
