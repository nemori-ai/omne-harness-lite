import { z } from 'zod'

const words = z.string().min(1).max(4096)
const attached = { at: z.string().min(1).max(400), name: z.string().min(1).max(400) }

/** What the dispatching session has attached where a copy is to be laid, or that lies in what one is laid of. `at` tells it from the others. */
const attachedRootSchema = z
  .strictObject({
    ...attached,
    workspace: words,
    instance: words,
    directory: words,
    writable: z.boolean(),
  })
  .readonly()
export type AttachedRoot = z.infer<typeof attachedRootSchema>

/** Where a root of the dispatching session is for the dispatched one: `root`, in the copy `copy`, stands for `source`. */
const laidRootSchema = z
  .strictObject({ at: attached.at, source: words, root: words, copy: words })
  .readonly()
export type LaidRoot = z.infer<typeof laidRootSchema>

const leftOutSchema = z.strictObject({ ...attached, reason: words }).readonly()
export type LeftOut = z.infer<typeof leftOutSchema>

/** The copies of a dispatch. `dropping`: no session works in them, and they are still to be discarded. */
const copiesSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('unlaid') }).readonly(),
  z
    .strictObject({
      kind: z.literal('laid'),
      roots: z.array(laidRootSchema).readonly(),
      place: z.string().min(1).max(200_000),
    })
    .readonly(),
  z.strictObject({ kind: z.literal('dropping') }).readonly(),
  z.strictObject({ kind: z.literal('dropped') }).readonly(),
])

/** What a dispatch in copies of its own keeps. `kept`: the report handed over, which stands once the changes are in the source. */
export const isolationSchema = z
  .strictObject({
    roots: z.array(attachedRootSchema).min(1).readonly(),
    without: z.array(leftOutSchema).readonly(),
    notes: z.array(words).readonly(),
    copies: copiesSchema,
    kept: z.string().min(1).nullable(),
  })
  .readonly()
export type Isolation = z.infer<typeof isolationSchema>

const FILES_NAMED = 10
const filesNamedSchema = z
  .strictObject({
    count: z.number().int().min(0),
    first: z.array(words).max(FILES_NAMED).readonly(),
  })
  .readonly()

const checkedSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('passed'), command: words }).readonly(),
  z.strictObject({ kind: z.literal('no-check') }).readonly(),
  z.strictObject({ kind: z.literal('unchecked'), reason: words }).readonly(),
])

const landedPartSchema = z
  .strictObject({
    source: words,
    copy: words,
    landed: filesNamedSchema,
    left: filesNamedSchema.nullable(),
    checked: checkedSchema.nullable(),
  })
  .readonly()
export type LandedPart = z.infer<typeof landedPartSchema>

const LANDING_ENDS = [
  'landed',
  'no-changes',
  'sent-back',
  'stopped',
  'put-off',
  'open',
  'unknown',
] as const

/** How the changes of a line of work stand to their sources, as the records of landing tell it. `put-off`: the agent said not to land them. `open`: nobody lands them now. `unknown`: a copy cannot be read, so whether anything is left in it cannot be told; `left` is null there. */
export const landingSchema = z
  .strictObject({
    kind: z.enum(LANDING_ENDS),
    reason: words.nullable(),
    parts: z.array(landedPartSchema).readonly(),
  })
  .readonly()
export type Landing = z.infer<typeof landingSchema>

export type LandingNow = Landing | Readonly<{ kind: 'landing' }>

export type CameIn = 'all' | 'some' | 'none' | 'unknown'

export function cameIn({ kind, parts }: Landing): CameIn {
  if (kind === 'landed' || kind === 'no-changes') return 'all'
  if (kind === 'unknown') return kind
  return parts.some(({ landed }) => landed.count > 0) ? 'some' : 'none'
}

const filesText = ({ count, first }: LandedPart['landed']): string => {
  const more = count - first.length
  const named = first.join(', ')
  return `${String(count)} ${count === 1 ? 'file' : 'files'}: ${named}${more > 0 ? `, and ${String(more)} more` : ''}`
}

function checkText({ checked }: LandedPart): string {
  if (checked === null) return ''
  switch (checked.kind) {
    case 'passed':
      return `Checked before that with \`${checked.command}\`, which passed.`
    case 'no-check':
      return 'The project names no check, so none was run.'
    case 'unchecked':
      return `Not checked: ${checked.reason}`
  }
}

function leftText(left: LandedPart['left'], copy: string): string {
  if (left === null) return `What is still only in the copy ${copy} cannot be read.`
  return left.count === 0 ? '' : `Still only in the copy ${copy}: ${filesText(left)}.`
}

function partText(part: LandedPart): string {
  const { source, copy, landed, left } = part
  const said = [
    landed.count === 0 ? 'nothing of it is there.' : `${filesText(landed)}.`,
    landed.count === 0 ? '' : checkText(part),
    leftText(left, copy),
  ]
  return `- In ${source}: ${said.filter(text => text !== '').join(' ')}`
}

const HEADS: Readonly<Record<Landing['kind'], string>> = {
  landed: 'Its changes are in the source.',
  'no-changes': 'It changed no file.',
  'sent-back': 'Its changes did not fit what is in the source',
  stopped: 'Its changes were not taken into the source',
  'put-off': 'Its changes were not taken into the source, because its agent said not yet',
  open: 'Its changes are not in the source',
  unknown: 'Whether all of its changes are in the source is not known',
}

/** What became of the changes, for whoever dispatched the work: told from the records of landing, never from what the agent says. */
export function landingText(landing: Landing): string {
  const { kind, reason, parts } = landing
  const some = cameIn(landing) === 'some' ? ' Only some of its files are there.' : ''
  const head = HEADS[kind]
  const why = reason === null ? '' : `: ${reason}`
  const first = head.endsWith('.') ? head : `${head}${why}${why.endsWith('.') ? '' : '.'}${some}`
  return [first, ...parts.map(partText)].join('\n')
}
