import { createHash } from 'node:crypto'
import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  IntakeContent,
  IntakeDelivery,
  IntakeSessionPort,
  LegRef,
} from '@omne-harness/live-contract'
import {
  inputSourceName,
  sourceRequestIdentities,
  type InputSourceDeclaration,
  type RoutedInput,
  type SessionId,
  type SessionWork,
} from '@omne-harness/session-contract'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

/** The source of the entries of a call's input sources, and the one of the notes that a source stopped. */
export const LIVE_INTAKE = inputSourceName('live.intake')
export const LIVE_INTAKE_NOTE = inputSourceName('live.intake-note')

/** The entries go through the processors before intake, which hold the originals they name. */
export const liveIntakeSources = (component: string): readonly InputSourceDeclaration[] => [
  {
    name: LIVE_INTAKE,
    label: 'Call input source',
    accepts: { subject: 'system', component, screened: true },
    wake: 'always',
  },
  {
    name: LIVE_INTAKE_NOTE,
    label: 'Call input source stopped',
    accepts: { subject: 'system', component, screened: false },
    wake: 'never',
  },
]

export const stoppedText = (source: string, reason: string): string =>
  `The input source ${source} stopped for this call: ${reason}`

export type IntakeSessionPorts = Readonly<{
  /** The system principal of Live. */
  system: unknown
  accept(): SessionWork<unknown>['accept'] | undefined
}>

const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const BOTH = { toHuman: true, toModel: true } as const

function kindOf({ mediaType }: IntakeContent): 'image' | 'voice' | 'file' {
  if (mediaType.startsWith('image/')) return 'image'
  return mediaType.startsWith('audio/') ? 'voice' : 'file'
}

function inputOf(
  source: typeof LIVE_INTAKE | typeof LIVE_INTAKE_NOTE,
  input: Ordinary['input'],
  text: string,
  visibility: Readonly<{ toHuman: boolean; toModel: boolean }>,
  said: Readonly<Record<string, unknown>>,
  contents: readonly IntakeContent[] = [],
): Ordinary {
  const id = digest(`live-intake/1:message/${input}`)
  // The first original keeps the block identity an entry of one original always had.
  const medium = contents.map((content, at) => ({
    kind: kindOf(content),
    id: `blk_${digest(at === 0 ? `${id}/medium` : `${id}/medium/${String(at)}`).slice(0, 32)}`,
    visibility: BOTH,
    ref: content,
    transcript: null,
  }))
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [{ kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility, text }, ...medium],
  } as unknown as Ordinary['message']
  const origin = {
    owner: '@omne-harness/live-adapters',
    record: input,
    revision: '1',
    digest: `sha256:${id}`,
  }
  return { kind: 'ordinary', input, message, origin, source, said } as Ordinary
}

/** Session's intake as the input sources need it: one entry as one input, the same entry the same operation. */
export function createIntakeSessionPort(ports: IntakeSessionPorts): IntakeSessionPort {
  let notes = 0
  async function give(
    leg: LegRef,
    source: typeof LIVE_INTAKE | typeof LIVE_INTAKE_NOTE,
    request: string,
    value: (input: Ordinary['input']) => Ordinary,
  ): Promise<IntakeDelivery> {
    const tenant = tenantCodec.parse(leg.tenant)
    const accept = ports.accept()
    if (!tenant.ok || accept === undefined) return 'unknown'
    const session = leg.session as SessionId
    const ids = sourceRequestIdentities({ tenant: tenant.value, source, request, session })
    const answer = await accept({
      principal: ports.system,
      tenant: tenant.value,
      session,
      operation: ids.accept,
      value: value(ids.input),
    })
    if ('ok' in answer) return 'accepted'
    const { kind } = answer.failure
    return kind === 'commit-unknown' || kind === 'unavailable' ? 'unknown' : 'refused'
  }
  return {
    entry: ({ leg, source, sequence, carry, entry }) =>
      give(leg, LIVE_INTAKE, `${leg.leg}/${source}/${String(sequence)}`, input =>
        inputOf(
          LIVE_INTAKE,
          input,
          entry.text,
          BOTH,
          {
            source,
            text: entry.text,
            ...(entry.contents === undefined || entry.contents.length === 0
              ? {}
              : { contents: entry.contents }),
            ...(entry.wake === undefined ? {} : { wake: entry.wake }),
            ...(entry.quiet === undefined ? {} : { quiet: entry.quiet }),
            carry,
          },
          entry.contents,
        ),
      ).catch(() => 'unknown' as const),
    stopped: ({ leg, source, reason }) =>
      give(leg, LIVE_INTAKE_NOTE, `${leg.leg}/${source}/stopped/${String((notes += 1))}`, input =>
        inputOf(
          LIVE_INTAKE_NOTE,
          input,
          stoppedText(source, reason),
          { toHuman: true, toModel: false },
          { source, stopped: reason },
        ),
      ).catch(() => 'unknown' as const),
  }
}
