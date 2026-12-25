import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  readJsonText,
  writeJsonText,
  type JsonEntry,
  type JsonValue,
} from '@omne-harness/json-text'
import { decodeCommandCall, encodeCommandCall } from '@omne-harness/tool-contract/provider'
import type { CommandCallEncoding } from '@omne-harness/tool-contract'
import { parameters } from './tool-values.ts'

type JsonObject = Extract<JsonValue, { kind: 'object' }>

const ENVELOPE = ['command', 'intent', 'params']
const key = fc.stringMatching(/^[a-z][a-z0-9_]{0,7}$/u).filter(name => !ENVELOPE.includes(name))
const scalar = fc.oneof(fc.string({ maxLength: 12 }), fc.integer(), fc.boolean(), fc.constant(null))
const value = fc
  .oneof(scalar, fc.array(scalar, { maxLength: 3 }), fc.dictionary(key, scalar, { maxKeys: 3 }))
  .map(raw => {
    const read = readJsonText(JSON.stringify(raw), {
      maxBytes: 65536,
      maxDepth: 8,
      maxItems: 64,
      maxMembers: 64,
      maxStringLength: 4096,
      maxNumberLength: 32,
    })
    if (read.kind !== 'ok') throw new Error(JSON.stringify(raw))
    return read.value
  })

const fields = fc.uniqueArray(key, { minLength: 1, maxLength: 6 })
const shapeOf = (declared: readonly string[], encoding: CommandCallEncoding = 'wrapped') => ({
  encoding,
  commands: [
    { name: 'go', parameters: { kind: 'declared' as const, value: parameters(declared) } },
    { name: 'run', parameters: { kind: 'executor-owned' as const } },
  ],
})
const object = (entries: readonly JsonEntry[]): JsonObject => ({ kind: 'object', entries })
const envelope = (command: string, inner: readonly JsonEntry[], outer: readonly JsonEntry[]) =>
  object([
    { key: 'command', value: { kind: 'string', value: command } },
    { key: 'params', value: object(inner) },
    ...outer,
  ])
const sorted = (entries: readonly JsonEntry[]) =>
  [...entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

// A call given with its declared fields and the subset to move out of params; every split is the same call.
const split = fields.chain(declared =>
  fc.record({
    declared: fc.constant(declared),
    entries: fc
      .subarray(declared, { minLength: 1 })
      .chain(chosen =>
        fc.tuple(...chosen.map(name => value.map(given => ({ key: name, value: given })))),
      ),
    outside: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
  }),
)

describe('a wrapped call with fields outside params', () => {
  it('decodes to the same call for every split of the declared fields between params and outside', () => {
    fc.assert(
      fc.property(split, ({ declared, entries, outside }) => {
        const inner = entries.filter((_, at) => !outside[at])
        const outer = entries.filter((_, at) => outside[at])
        const decoded = decodeCommandCall(shapeOf(declared), envelope('go', inner, outer))
        if ('failure' in decoded) throw new Error(JSON.stringify(decoded.failure))
        expect(decoded.ok.command).toBe('go')
        expect(sorted(decoded.ok.params.entries)).toEqual(sorted(entries))
      }),
    )
  })

  it('refuses a field outside params that the command does not declare, and names it', () => {
    fc.assert(
      fc.property(split, key, ({ declared, entries }, stray) => {
        fc.pre(!declared.includes(stray))
        const decoded = decodeCommandCall(
          shapeOf(declared),
          envelope('go', entries, [{ key: stray, value: { kind: 'null' } }]),
        )
        expect(decoded).toEqual({ failure: { kind: 'extra-field', field: stray } })
      }),
    )
  })

  it('refuses a field given both inside and outside params, whichever value would be meant', () => {
    fc.assert(
      fc.property(split, value, ({ declared, entries }, other) => {
        const [twice] = entries
        const decoded = decodeCommandCall(
          shapeOf(declared),
          envelope('go', entries, [{ key: twice!.key, value: other }]),
        )
        expect(decoded).toEqual({ failure: { kind: 'field-conflict', field: twice!.key } })
      }),
    )
  })

  it('refuses every field outside params of a command whose parameters the executor owns', () => {
    fc.assert(
      fc.property(fields, key, value, (declared, stray, given) => {
        const decoded = decodeCommandCall(
          shapeOf(declared),
          envelope('run', [], [{ key: stray, value: given }]),
        )
        expect(decoded).toEqual({ failure: { kind: 'extra-field', field: stray } })
      }),
    )
  })

  it('decodes what it encodes, in both encodings, for any declared params', () => {
    fc.assert(
      fc.property(
        split,
        fc.constantFrom<CommandCallEncoding>('wrapped', 'flat'),
        fc.option(fc.constant('say why'), { nil: null }),
        ({ declared, entries }, encoding, intent) => {
          const call = { command: 'go', intent, params: object(entries) }
          const encoded = encodeCommandCall(encoding, call)
          expect(decodeCommandCall(shapeOf(declared, encoding), encoded)).toEqual({ ok: call })
          expect(writeJsonText(encoded)).toContain('"command":"go"')
        },
      ),
    )
  })
})
