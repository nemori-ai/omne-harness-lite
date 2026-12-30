import type { AssetsProtocol } from '@omne-harness/assets-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

type Client = Pick<ClientOf<AssetsProtocol>, 'describe-setting' | 'set-setting'>
export type GeneralSetting = Readonly<{ providerId: string; definitionId: string; item: string }>

/** Sets a setting that belongs to no asset for everything a tenant does, from wherever a person meets it. */
export type GeneralValues = Readonly<{
  /** Null: it holds now; else the outcome, as the protocol names it. */
  set(tenant: string, setting: GeneralSetting, value: JsonValue): Promise<string | null>
}>

export function createGeneralValues(
  client: Client,
  newId: () => string = () => crypto.randomUUID(),
): GeneralValues {
  return {
    async set(text, { providerId, definitionId, item }, value) {
      const tenant = readTenantText(text)
      if (tenant === undefined) return 'invalid'
      const target = {
        tenant,
        owner: { kind: 'independent', providerId, definitionId },
        item,
      } as const
      try {
        const read = await client['describe-setting'](target)
        if (read.outcome !== 'succeeded') return read.outcome
        const operation = newId()
        const answer = await client['set-setting'](
          {
            ...target,
            operation,
            expectedRevision: read.body.item.revision,
            value: { kind: 'ordinary', value },
          },
          { messageId: operation },
        )
        return answer.outcome === 'succeeded' || answer.outcome === 'no-change'
          ? null
          : answer.outcome
      } catch {
        return 'unknown'
      }
    },
  }
}
