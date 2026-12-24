import {
  SIZE_TIERS,
  THEMES,
  TRYOUT_STEP_LIMIT,
  modeOf,
  type InspectionMode,
  type TryoutStep,
  type Until,
} from '@omne-harness/interface-protocol'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'

export const appViewAdoption = describedAdoption({
  owner: '@omne-harness/interface-tools',
  name: 'app-view-protocol',
  revision: '5',
  changes:
    'Four commands: look at a page in a mode offscreen; inspect or shot what the person sees now; act inside a part drawn by a plugin this tenant holds, on an offscreen page. A page drawn inside a part is read with its controls, and a step may name one of them.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/interface-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 65_536,
  maxDepth: 12,
  maxItems: 256,
  maxMembers: 32,
  maxStringLength: 1024,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('AppView JSON is not bounded')
  return read.value
}

/** Naming a part and waiting for one: the same four fields on every command. */
const narrowing = {
  part: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Only this part and what is in it, by its name as OmneExtensionPoints tree lists parts.',
    ),
  wait_for: z
    .string()
    .min(1)
    .optional()
    .describe('A part to wait for before answering; the answer says whether it came.'),
  wait_text: z.string().min(1).optional().describe('With wait_for: the text that part must show.'),
  wait: z.int().min(1).max(20).optional().describe('Seconds to wait, 1 to 20; 5 by default.'),
}

const pageFields = {
  ...narrowing,
  page: z
    .string()
    .min(1)
    .describe(
      'The id of the page, as shell.pages lists it; an id no page has answers with the pages there are.',
    ),
  subject: z
    .string()
    .min(1)
    .optional()
    .describe('What the page is opened on, as that page reads it, such as the id of a session.'),
  theme: z.enum(THEMES).optional().describe('light (the default) or dark.'),
  size: z
    .enum(SIZE_TIERS)
    .optional()
    .describe('The text size: medium is the standard one and the default.'),
  skin: z
    .string()
    .min(1)
    .optional()
    .describe('The name of a skin of this tenant; without it the built-in look.'),
  width: z
    .int()
    .optional()
    .describe('Width of the content in pixels, 320 to 2560; 1280 by default.'),
  height: z
    .int()
    .optional()
    .describe('Height of the content in pixels, 240 to 2560; 800 by default.'),
}

const shape = z.strictObject(pageFields)

const stepTarget = {
  part: z
    .string()
    .min(1)
    .describe('The data-omne-part name inside a UI block drawn by a plugin this tenant holds.'),
  nth: z
    .int()
    .min(1)
    .optional()
    .describe('1-based index when several drawn parts share this name; 1 by default.'),
  control: z
    .string()
    .min(1)
    .optional()
    .describe(
      'A control of a page drawn inside this part, named as look and inspect list it. Leave it out for the part itself. For a slider, type the new value.',
    ),
}

const stepShape = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('click'), ...stepTarget }),
  z.strictObject({
    do: z.literal('type'),
    ...stepTarget,
    text: z.string().describe('The text to enter into the input or textarea at this part.'),
  }),
  z.strictObject({
    do: z.literal('key'),
    ...stepTarget,
    key: z.string().min(1).describe('The key name, such as Enter or Escape.'),
  }),
])

const actShape = z.strictObject({
  ...pageFields,
  steps: z
    .array(stepShape)
    .min(1)
    .max(TRYOUT_STEP_LIMIT)
    .describe(
      '1 to 20 actions run in order on the offscreen page, strictly inside parts drawn by a plugin this tenant holds.',
    ),
})

const nowShape = z.strictObject(narrowing)

export type LookArguments = Readonly<{ command: 'look'; params: z.output<typeof shape> }>
export type ActArguments = Readonly<{
  command: 'act'
  params: Omit<z.output<typeof actShape>, 'steps'> & Readonly<{ steps: readonly TryoutStep[] }>
}>
export type NowCommand = 'inspect' | 'shot'
export type NowArguments = Readonly<{ command: NowCommand; params: z.output<typeof nowShape> }>

const contractOf = (of: z.ZodType): ParameterContract => {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(of) as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

export const lookContract = (): ParameterContract => contractOf(shape)
export const actContract = (): ParameterContract => contractOf(actShape)
export const nowContract = (): ParameterContract => contractOf(nowShape)

/** What to wait for, from the four fields; wait_text or wait without wait_for is a mistake, said as one. */
export function untilOf(
  params: z.output<typeof nowShape>,
): Until | undefined | 'wait_text and wait need wait_for' {
  const { wait_for: part, wait_text: text, wait } = params
  if (part === undefined)
    return text === undefined && wait === undefined ? undefined : 'wait_text and wait need wait_for'
  return { part, ...(text !== undefined && { text }), seconds: wait ?? 5 }
}

const strictJson = createDefaultParameterCodec(limits)

/** A field the command does not have is invalid: it is never dropped silently. */
function parameterCodec<A>(of: z.ZodType, made: (params: never) => A): ParameterCodec<A> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: appViewAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const parsed = of.safeParse(JSON.parse(writeJsonText(read.ok)))
      if (!parsed.success) {
        const problems = parsed.error.issues.map(({ path, message }) =>
          path.length === 0 ? message : `${path.join('.')}: ${message}`,
        )
        return fail({ kind: 'invalid', reason: problems.join('; ') })
      }
      return succeed(made(parsed.data as never))
    },
  }
}

export const lookParameterCodec = (): ParameterCodec<LookArguments> =>
  parameterCodec(shape, params => ({ command: 'look', params }))

export const actParameterCodec = (): ParameterCodec<ActArguments> =>
  parameterCodec(actShape, params => ({ command: 'act', params }))

export const nowParameterCodec = (command: NowCommand): ParameterCodec<NowArguments> =>
  parameterCodec(nowShape, params => ({ command, params }))

/** The mode the arguments ask for, or bad-mode when anything is out of bounds: such a look is never sent. */
export function modeOfArguments(params: LookArguments['params']): InspectionMode | 'bad-mode' {
  const { theme, size, skin, width, height } = params
  return modeOf({
    ...(theme !== undefined && { theme }),
    ...(size !== undefined && { size }),
    ...(skin !== undefined && { look: { kind: 'skin', name: skin } }),
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
  })
}
