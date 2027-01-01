import {
  engineAccepts,
  type EngineLease,
  type InPlace,
  type InPlaceAnswer,
  type PreprocessFailure,
} from '@omne-harness/media-contract'
import { settledOf } from './conversion.ts'
import type { MediaDependencies } from './deps.ts'
import { convertWithin, type Turns } from './lending.ts'

type Asked = Parameters<InPlace['textOf']>[0]

const UNKNOWN: InPlaceAnswer = { kind: 'unknown-type' }
const failed = (reason: PreprocessFailure): InPlaceAnswer => ({ kind: 'failed', reason })

/** The converter in force, asked for the text in bytes at hand, in the same turns and time as for media. */
export function createInPlace(deps: MediaDependencies, enter: Turns): InPlace {
  async function lent(input: Asked, lease: EngineLease): Promise<InPlaceAnswer> {
    const { engine, withdrawn } = lease
    const { declaration } = engine
    const { access, mediaType, bytes, signal: stop } = input
    if (engine.convertInPlace === undefined || declaration.egress.kind === 'remote') return UNKNOWN
    if (!engineAccepts(declaration, mediaType)) return UNKNOWN
    if (bytes.byteLength > declaration.maxBytes)
      return { kind: 'inconvertible', reason: 'too-large' }
    const leave = await enter(engine, stop)
    if (leave === 'full') return failed('engine-unavailable')
    if (leave === 'cancelled') return failed('cancelled')
    try {
      const { timer, config } = deps
      const output = await convertWithin(
        signal =>
          engine.convertInPlace!({ access, media: { mediaType, bytes }, parameters: {}, signal }),
        { timer, timeoutMs: config.conversion.timeoutMs, withdrawn, stop },
      )
      const settled = settledOf(output)
      if (typeof settled === 'string') return failed(settled)
      return settled.kind === 'converted' ? { kind: 'text', text: settled.text } : settled
    } finally {
      leave()
    }
  }

  return {
    async textOf(input) {
      const { access, mediaType, signal } = input
      if (signal.aborted) return failed('cancelled')
      const answer = await deps
        .definitions()
        ?.resolve({ tenant: access.tenant, mediaType })
        .catch(() => undefined)
      if (answer === undefined || 'failure' in answer) return failed('basis-unavailable')
      if (answer.ok.kind === 'none') return UNKNOWN
      const lease = deps.engines()?.borrow(answer.ok.engine, access.tenant) ?? null
      if (lease === null) return failed('engine-unavailable')
      try {
        return await lent(input, lease)
      } finally {
        lease.release()
      }
    },
  }
}
