import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

const OWNER = '@omne-harness/workspace-tools'
export const copiesAdoption = describedAdoption({
  owner: OWNER,
  name: 'isolated-copies-protocol',
  revision: '1',
  changes: 'One declaration with the command named in the call; the session comes from the call.',
})
const vocabulary = describedAdoption({
  owner: OWNER,
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 65_536,
  maxDepth: 8,
  maxItems: 256,
  maxMembers: 32,
  maxStringLength: 8_192,
  maxNumberLength: 32,
}

export function copiesTree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('IsolatedCopies protocol JSON is not bounded')
  return read.value
}

export const copiesCommandNames = [
  'help',
  'status',
  'show',
  'put_off',
  'land_unchecked',
  'undo',
  'redo',
  'go_back',
  'discard',
  'bring_back',
] as const
export type CopiesCommandName = (typeof copiesCommandNames)[number]

const id = z.string().min(1).max(200)
const reason = z.string().trim().min(1).max(2_000)
const shapes = {
  help: z.strictObject({ name: z.enum(copiesCommandNames).optional() }),
  status: z.strictObject({}),
  show: z
    .strictObject({ copy: id.optional(), landing: id.optional() })
    .refine(({ copy, landing }) => (copy === undefined) !== (landing === undefined), {
      message: 'give exactly one of copy, landing',
    }),
  put_off: z.strictObject({ reason }),
  land_unchecked: z.strictObject({ reason }),
  undo: z.strictObject({ landing: id }),
  redo: z.strictObject({ landing: id }),
  go_back: z.strictObject({
    copy: id,
    to: id.describe(
      'A `to` of the steps that show gives for the copy, or `last`: as it was before it last went back.',
    ),
  }),
  discard: z.strictObject({ copy: id }),
  bring_back: z.strictObject({ copy: id }),
} as const satisfies Record<CopiesCommandName, z.ZodType>

export type CopiesArguments = {
  [K in CopiesCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[CopiesCommandName]

export const copiesSummaries: Readonly<Record<CopiesCommandName, string>> = {
  help: 'Read command usage.',
  status:
    'List your copies and those of work you dispatched, how far each is, and what landed from them lately.',
  show: 'Read one copy (what it changed, where it clashes, the steps it can go back to) or one landing (its files, what it changed, how it was checked).',
  put_off:
    'At the end of this round, take nothing of yours into the source: say why. It holds for this round alone.',
  land_unchecked:
    'At the end of this round, land although the check of the project cannot be run here: say why. The record says that it was not checked.',
  undo: 'Take one landing of yours, or of work you dispatched, out of the source again. What came later stays.',
  redo: 'Bring a landing that was undone into the source again.',
  go_back:
    'Put the files of your copy back as they were before one of your steps. How they are now can be had back.',
  discard:
    'Close a copy of yours, or of work you dispatched, with what has not landed. It can be brought back for some days.',
  bring_back: 'Open a closed copy again, as it was.',
}

/** The contract's values are immutable, which zod writes as `readOnly`: in a schema that means "do not send". */
const sendable = (ctx: { jsonSchema: { readOnly?: boolean } }) => {
  delete ctx.jsonSchema.readOnly
}

export function copiesContract(name: CopiesCommandName): ParameterContract {
  const document = z.toJSONSchema(shapes[name], { override: sendable, io: 'input' })
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  return { schema: copiesTree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)

export function copiesParameterCodec(name: CopiesCommandName): ParameterCodec<CopiesArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: copiesAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[name].safeParse(value)
      if (parsed.success) return succeed({ command: name, params: parsed.data } as CopiesArguments)
      const problems = argumentProblems(parsed.error.issues, value)
      return fail({ kind: 'invalid', reason: 'arguments', problems })
    },
  }
}
