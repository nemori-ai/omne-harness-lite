import { pathText, type Codec } from '@omne-harness/public-contract'
import { copyOperations, copyObservations } from '../copy-operations.ts'

type Operations = typeof copyOperations
export type CopyOperationName = keyof Operations
type ValueOf<C> = C extends Codec<infer T> ? T : never
export type AskedOf<K extends CopyOperationName> = ValueOf<Operations[K]['body']>
export type AnswerOf<K extends CopyOperationName> =
  | {
      [O in keyof Operations[K]['outcomes'] & string]: Readonly<{
        outcome: O
        body: ValueOf<Operations[K]['outcomes'][O]>
      }>
    }[keyof Operations[K]['outcomes'] & string]
  | Readonly<{ outcome: 'denied' | 'basis-unavailable' | 'unavailable' | 'uncertain' }>
export type Answers = {
  readonly [K in CopyOperationName]: (asked: AskedOf<K>) => AnswerOf<K>
}
export type CopyCalls = {
  readonly [K in CopyOperationName]: (asked: AskedOf<K>) => Promise<AnswerOf<K>>
}
export type CopiesFrame = ValueOf<(typeof copyObservations)['observe-copies']['frame']>

type Limits = Parameters<Codec<unknown>['write']>[1]
const LIMITS: Limits = {
  maxBytes: 8_000_000,
  maxDepth: 50,
  maxItems: 200_000,
  maxMembers: 200,
  maxStringLength: 4_000_000,
  maxNumberLength: 100,
}

/** What it gives came through the codecs, so it is never what the service could not say. */
export function carried(name: CopyOperationName, answer: Readonly<{ outcome: string }>): unknown {
  if (!('body' in answer)) return answer
  const outcomes = copyOperations[name].outcomes as Readonly<Record<string, Codec<any>>>
  const codec = outcomes[answer.outcome]
  if (codec === undefined) throw new TypeError(`${name} never answers ${answer.outcome}`)
  const written = codec.write(answer.body, LIMITS)
  const read = written.ok ? codec.read(written.value, LIMITS) : written
  if (read.ok) return { outcome: answer.outcome, body: read.value }
  const { at, given, allows } = read.rejection
  throw new TypeError(`${name}: ${pathText(at)} is ${given}; allows ${allows}`)
}
