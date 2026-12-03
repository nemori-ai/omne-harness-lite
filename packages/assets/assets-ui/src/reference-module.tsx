import { assetsProtocol, type AssetsProtocol } from '@omne-harness/assets-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { needProtocol } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { assetsControl } from './model/points.ts'
import {
  AssetReferenceControl,
  type AssetReferenceLabels,
} from './view/asset-reference-control.tsx'

export type AssetReferenceControlOptions = Readonly<{
  id: string
  category: string
  defaultName: string
  matches(schema: JsonValue): boolean
  labels: AssetReferenceLabels
}>

export function createAssetReferenceUiModule(options: AssetReferenceControlOptions) {
  return defineUiModule({
    name: options.id,
    needs: { assets: needProtocol<ClientOf<AssetsProtocol>>(assetsProtocol) },
    apply(shell, { assets }) {
      assetsControl.put(shell, 'object', ({ scope, subject, generic }) => {
        if (!options.matches(subject.schema)) return generic()
        const tenant = scope === undefined ? undefined : readTenantText(scope)
        return tenant === undefined ? null : (
          <AssetReferenceControl
            client={assets}
            tenant={tenant}
            subject={subject}
            category={options.category}
            defaultName={options.defaultName}
            labels={options.labels}
            open={name => shell.navigate('assets', `${options.category}:${name}`)}
          />
        )
      })
    },
  })
}
