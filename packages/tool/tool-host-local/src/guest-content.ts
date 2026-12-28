import type { ContentReference } from '@omne-harness/content-block'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  defaultResultPolicy,
  isToolBrief,
  type ToolMediaProduct,
  type ToolMessageContentBlock,
  type ToolPrimitiveFailure,
} from '@omne-harness/tool-contract/provider'

/** The modalities a tool of a plugin may give back besides text; it writes the ones it gives in `modalities`. A file is none. */
export const GUEST_MODALITIES = ['image', 'voice'] as const
export type GuestModality = (typeof GUEST_MODALITIES)[number]
type ReferenceKind = GuestModality | 'file'

export type GuestCallAccess = Readonly<{ principal: unknown; tenant: TenantId; call: string }>

/** Media as the form needs it: this call comes to hold a reference media keeps, or is refused as media refuses it. */
export type GuestProducts = Readonly<{
  hold(
    access: GuestCallAccess,
    ref: ContentReference,
  ): Promise<Outcome<ToolMediaProduct, ToolPrimitiveFailure>>
}>

const BLOCK =
  'a block is { kind: "text", text } or { kind: "image" | "voice" | "file", ref }, a file with its name'
const VISIBLE = { toHuman: true, toModel: true } as const

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isModality = (value: unknown): value is GuestModality =>
  GUEST_MODALITIES.some(modality => modality === value)
const isReferenceKind = (value: unknown): value is ReferenceKind =>
  value === 'file' || isModality(value)

export function modalitiesOf(name: string, given: unknown): readonly GuestModality[] {
  if (given === undefined) return []
  const listed = Array.isArray(given) ? (given as readonly unknown[]) : []
  if (listed.length === 0 || !listed.every(isModality) || new Set(listed).size !== listed.length)
    throw new TypeError(
      `${name}: modalities names what its result carries besides text, each once: ${GUEST_MODALITIES.join(', ')}`,
    )
  return listed
}

type Content = Readonly<{
  blocks: readonly unknown[]
  beside: Readonly<{ brief?: string }>
  value: unknown
}>

/** The blocks a function gave when what it returned is { content }, with its brief and the value for a program when it gives them, and nothing else; undefined for any other value. */
export function contentOf(value: unknown): Content | undefined {
  if (!isRecord(value) || !('content' in value)) return undefined
  const { content, brief, value: forProgram, ...others } = value
  if (Object.keys(others).length > 0) return undefined
  const isBlocks = Array.isArray(content) && content.length > 0
  if (!isBlocks && ('brief' in value || 'value' in value)) return undefined
  if (!isBlocks) throw new Error('its content is a list of at least one block')
  return {
    blocks: content as readonly unknown[],
    beside: isToolBrief(brief) ? { brief } : {},
    value: forProgram,
  }
}

function judged(candidate: object, where: string, what: string): ToolMessageContentBlock {
  const verdict = defaultResultPolicy.judge(candidate as never)
  if ('ok' in verdict) return verdict.ok
  throw new Error(`${where} is no ${what} (${verdict.failure.reason}): ${BLOCK}`)
}

async function heldBlock(
  given: Readonly<Record<string, unknown>>,
  kind: ReferenceKind,
  id: string,
  where: string,
  input: Shown,
): Promise<ToolMessageContentBlock> {
  if (!('ref' in given)) {
    const refused = defaultResultPolicy.judge({ ...given, id, visibility: VISIBLE } as never)
    const reason = 'ok' in refused ? 'no-reference' : refused.failure.reason
    throw new Error(
      `${where} was refused (${reason}): a block of an image, a voice or a file carries a content reference, never its bytes`,
    )
  }
  if (kind !== 'file' && !input.declared.includes(kind))
    throw new Error(
      `${where} is of the kind ${kind}, and the tool does not write ${kind} in modalities`,
    )
  const named = kind === 'file' ? { name: given['name'] } : {}
  const block = { kind, id, visibility: VISIBLE, ref: given['ref'], transcript: null, ...named }
  const lawful = judged(block, where, `${kind} block`)
  if (!('ref' in lawful)) throw new Error(`${where} is no ${kind} block: ${BLOCK}`)
  const held = await input.products?.hold(input.access, lawful.ref).catch(() => undefined)
  if (input.products === undefined)
    throw new Error(`${where} cannot be kept: no provider stores products on this host`)
  if (held === undefined) throw new Error(`${where} cannot be kept now: media did not answer`)
  if ('failure' in held)
    throw new Error(
      `${where} is a reference this call cannot hold (${held.failure.reason}): it has to be content this tenant can read`,
    )
  return judged({ ...block, ref: held.ok.ref, facts: held.ok.facts }, where, `${kind} block`)
}

type Shown = Readonly<{
  blocks: readonly unknown[]
  declared: readonly GuestModality[]
  access: GuestCallAccess
  products: GuestProducts | undefined
}>

/** The blocks of a result as the model reads them, judged by the rule every tool result is judged by; it throws naming the block. */
export async function shownBlocks(input: Shown): Promise<ToolMessageContentBlock[]> {
  const shown: ToolMessageContentBlock[] = []
  for (const [index, given] of input.blocks.entries()) {
    const where = `block ${String(index + 1)} of its content`
    const id = `plugin.result.${String(index)}`
    if (!isRecord(given)) throw new Error(`${where} is no block: ${BLOCK}`)
    const { kind } = given
    if (kind === 'text') {
      const text = { kind, id, visibility: VISIBLE, text: given['text'] }
      shown.push(judged(text, where, 'text block'))
    } else if (isReferenceKind(kind)) shown.push(await heldBlock(given, kind, id, where, input))
    else throw new Error(`${where} has the kind ${JSON.stringify(kind)}: ${BLOCK}`)
  }
  return shown
}
