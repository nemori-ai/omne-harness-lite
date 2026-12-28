import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { describedAdoption } from '@omne-harness/tool-contract/provider'
import { tree } from './protocol.ts'

const OWNER = '@omne-harness/workspace-tools'
type Described = ReturnType<typeof describedAdoption>

const stringSchema = describedAdoption({
  owner: OWNER,
  name: 'string-output',
  revision: '1',
  schema: { type: 'string' },
})
const utf8 = (text: string) => new TextEncoder().encode(text)

export const textReturns = (codec: Described) =>
  ({
    kind: 'ordinary',
    value: {
      kind: 'encoded-value',
      codec,
      value: {
        identity: {
          id: stringSchema.name,
          revision: stringSchema.revision,
          digest: stringSchema.digest,
        },
        definition: { schema: tree({ type: 'string' }), vocabulary: codec, descriptions: [] },
      },
    },
    program: { kind: 'none' },
    body: {
      kind: 'text',
      codec: describedAdoption({
        owner: OWNER,
        name: 'utf8-text-body',
        revision: '1',
        encoding: 'UTF-8',
      }),
    },
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  }) as const

/** How an operation whose value is a text of at most so many bytes is kept, checked and shown. */
export const textResult = (adoption: Described, maximum: number) => ({
  codec: {
    adoption,
    encode: (value: unknown) =>
      typeof value === 'string' ? succeed(utf8(value)) : fail({ reason: 'text-required' }),
    decode(bytes: Uint8Array) {
      try {
        return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      } catch {
        return fail({ reason: 'invalid-utf8' })
      }
    },
  },
  output: {
    adoption,
    check: ({ value }: { value: unknown }) =>
      typeof value === 'string' && utf8(value).byteLength <= maximum
        ? succeed(value)
        : fail({ reason: 'bounded-text-required' }),
  },
  renderer: { render: (value: string) => succeed(value) },
})

export function resultMaxBytesOf(construction: JsonValue): number | undefined {
  if (construction.kind !== 'object' || construction.entries.length !== 1) return undefined
  const [entry] = construction.entries
  if (entry?.key !== 'resultMaxBytes' || entry.value.kind !== 'number') return undefined
  const value = Number(entry.value.lexeme)
  return Number.isSafeInteger(value) && value >= 16 ? value : undefined
}
