import { officialLoop } from '@omne-harness/agent'
import { decodeLoopDefinition, type LoopDefinition } from '@omne-harness/agent-contract'
import {
  type AssetLayerSource,
  type Candidate,
  capabilityId,
  collectCandidates,
  evaluate,
  type JsonValue,
  listAssets,
  MAX_ASSET_PAGE,
} from '@omne-harness/assets'
import { fail, type Outcome, succeed } from '@omne-harness/operation-result'

export const LOOP_CATEGORY = 'LoopDefinition'

/** The asset layers a tenant's loop definitions are read from, as the assets give them. */
export type LoopLayers = Readonly<{
  sources: readonly AssetLayerSource[]
  body(candidate: Candidate): Promise<JsonValue | undefined>
}>

export type Held<D> =
  | Readonly<{ kind: 'held'; name: string; version: string; definition: D }>
  | Readonly<{ kind: 'disabled'; name: string }>
export type HeldLoop = Held<LoopDefinition>

function loopOf(body: JsonValue): LoopDefinition | undefined {
  const decoded = decodeLoopDefinition(body)
  return 'ok' in decoded ? decoded.ok : undefined
}

export const oneLoop = (layers: LoopLayers, name: string) =>
  oneHeld(layers, LOOP_CATEGORY, name, loopOf)

/** The definition of one name in force for these layers in one category, by the assets' rule of layers; null: none held. */
export async function oneHeld<D extends Readonly<{ name: string }>>(
  layers: LoopLayers,
  category: string,
  name: string,
  decode: (body: JsonValue) => D | undefined,
): Promise<Outcome<Held<D> | null, 'unavailable'>> {
  const id = capabilityId(category, name)
  if (!id.ok) return succeed(null)
  const answer = evaluate({
    layers: await collectCandidates(layers.sources, id.id),
    eligible: () => 'yes',
  })
  if (answer.kind === 'unavailable') return fail('unavailable')
  if (answer.kind === 'none')
    return succeed(
      answer.filtered.some(out => out.reason === 'disabled') ? { kind: 'disabled', name } : null,
    )
  const body = await layers.body(answer.candidate)
  const definition = body === undefined ? undefined : decode(body)
  if (definition === undefined || definition.name !== name) return fail('unavailable')
  return succeed({ kind: 'held', name, version: answer.candidate.version, definition })
}

/** Every loop definition the layers hold beside the official ones, each as the one in force; one that cannot be read leaves the whole unknown. */
export async function heldLoops(
  layers: LoopLayers,
): Promise<Outcome<readonly HeldLoop[], 'unavailable'>> {
  const names = new Set<string>()
  let after: string | null = null
  do {
    const page = await listAssets(layers.sources, {
      category: LOOP_CATEGORY,
      after,
      limit: MAX_ASSET_PAGE,
    })
    if (page.state !== 'read' || page.page.completeness === 'partial') return fail('unavailable')
    for (const { capability } of page.page.items)
      if (officialLoop(capability.name) === undefined) names.add(capability.name)
    after = page.page.next
  } while (after !== null)
  const held: HeldLoop[] = []
  for (const name of [...names].sort()) {
    const one = await oneLoop(layers, name)
    if (!('ok' in one)) return one
    if (one.ok !== null) held.push(one.ok)
  }
  return succeed(held)
}
