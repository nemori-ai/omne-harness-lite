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

export type HeldLoop =
  | Readonly<{ kind: 'held'; name: string; version: string; definition: LoopDefinition }>
  | Readonly<{ kind: 'disabled'; name: string }>

type One = Outcome<HeldLoop | null, 'unavailable'>

/** The loop definition of one name in force for these layers, by the assets' rule of layers; null: none held. */
export async function oneLoop(layers: LoopLayers, name: string): Promise<One> {
  const id = capabilityId(LOOP_CATEGORY, name)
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
  const decoded = body === undefined ? undefined : decodeLoopDefinition(body)
  if (decoded === undefined || !('ok' in decoded) || decoded.ok.name !== name)
    return fail('unavailable')
  return succeed({
    kind: 'held',
    name,
    version: answer.candidate.version,
    definition: decoded.ok,
  })
}

/** Every loop definition the layers hold, each as the one in force; one that cannot be read leaves the whole unknown. */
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
    for (const item of page.page.items) names.add(item.capability.name)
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
