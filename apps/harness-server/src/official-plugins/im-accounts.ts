import type { Context } from '@deepseek-ai/cordis'
import type { AccountInUse } from '@omne-harness/im'
import { capabilityId, collectCandidates, evaluate } from '@omne-harness/assets'
import { assetChangesKey } from '@omne-harness/assets-cordis-contract'
import {
  IM_ACCOUNT_CATEGORY,
  IM_ACCOUNT_KEYS,
  PERSON_ITEM,
  readImAccount,
} from '@omne-harness/im-cordis-contract'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { holdingKey } from '../assets/official-holdings.ts'
import {
  tenantAssetSettingsKey,
  tenantSettingsKey,
} from '../rows/governance/tenant-settings-service.ts'
import { settingsSecretCustodyKey } from '../rows/secret-custody/index.ts'
import { boundKey } from '../rows/settings/bound-keys.ts'
import { askerLayersOf } from '../rows/tenant-assets/asker-layers.ts'
import { tenantAssetsKey } from '../rows/tenant-assets/service.ts'

type HeldAccounts = ReturnType<ImHost['accounts']>
/** `null`: it is not there to be used. `undefined`: that cannot be told now. */
type Read = AccountInUse | null | undefined

/** The accounts of an IM a tenant holds, read at each use: what the person filled in lives here only while it is used. */
export function imAccountsOf(ctx: Context): HeldAccounts {
  const layersOf = askerLayersOf(ctx, IM_ACCOUNT_CATEGORY)
  const namesOf = (tenant: string): readonly string[] =>
    ctx.get(tenantAssetsKey, false)?.heldNames(tenant, IM_ACCOUNT_CATEGORY)?.own ?? []

  async function read(tenant: string, name: string): Promise<Read> {
    const legal = tenantCodec.parse(tenant)
    const id = capabilityId(IM_ACCOUNT_CATEGORY, name)
    if (!legal.ok || !id.ok) return null
    const settings = ctx.get(tenantAssetSettingsKey, false)
    const custody = ctx.get(settingsSecretCustodyKey, false)
    const layers = await layersOf({ tenant: legal.value })
    if (settings === undefined || custody === undefined || layers === undefined) return undefined

    const picked = evaluate({
      layers: await collectCandidates(layers.sources, id.id),
      eligible: () => 'yes',
    })
    if (picked.kind === 'unavailable') return undefined
    if (picked.kind === 'none') return null
    const account = readImAccount(await layers.body(picked.candidate))
    const asset = { category: IM_ACCOUNT_CATEGORY, name }
    const declared = await settings.declaredHolding(legal.value, asset)
    if (account === undefined || declared === 'unknown') return undefined
    const { platform, options, credentials } = account
    if (declared === undefined) return { account: name, platform, options, keys: {}, person: '' }
    const values = await settings.valuesOf(legal.value, declared.holdingRef)
    if (values === 'unknown') return undefined

    const keys: Record<string, string> = {}
    for (const { item } of credentials) {
      const held = holdingKey({ layer: 'tenant', tenant: legal.value }, declared.ref.holding, item)
      const key = boundKey(held, IM_ACCOUNT_KEYS, () => platform, declared.holdingRef)
      if (key === undefined) return undefined
      const used = custody.use(key)
      if (used === 'missing') continue
      if (typeof used === 'string') return undefined
      keys[item] = used.value
    }
    const person = values[PERSON_ITEM]
    return {
      account: name,
      platform,
      options,
      keys,
      person: typeof person === 'string' ? person : '',
    }
  }

  return {
    any: tenant => namesOf(tenant).length > 0,
    async inUse(tenant) {
      const found = await Promise.all(namesOf(tenant).map(name => read(tenant, name)))
      if (found.includes(undefined)) return { kind: 'unavailable' }
      return { kind: 'read', value: found.filter(each => each != null) }
    },
    watch(tenant, changed) {
      let isOver = false
      const tells = (): void => {
        if (!isOver) changed()
      }
      const stops = [
        ctx.get(assetChangesKey, false)?.subscribe(tenant, { changed: tells, closed: tells }),
        ctx.get(tenantSettingsKey, false)?.changes(tenant, tells),
      ]
      // What a tenant holds is known once its assets are open; nothing else of the IM opens them.
      void ctx
        .get(tenantAssetsKey, false)
        ?.open(tenant)
        .then(tells, () => {})
      return () => {
        isOver = true
        for (const stop of stops) stop?.()
      }
    },
  }
}
