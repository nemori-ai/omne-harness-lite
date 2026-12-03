import { assetsProtocol, type AssetsProtocol } from '@omne-harness/assets-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { needProtocol, type RenderPointSink } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { SearchConfiguration, type SearchConfigurationControl } from './configuration-control.tsx'

const field = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

export function isSearchConfigurationSchema(schema: JsonValue): boolean {
  const title = field(schema, 'title')
  const properties = field(schema, 'properties')
  return (
    title?.kind === 'string' &&
    title.value === 'Web search configuration' &&
    field(properties, 'asset')?.kind === 'object' &&
    field(properties, 'holding')?.kind === 'object' &&
    field(properties, 'holdingRef')?.kind === 'object' &&
    field(properties, 'tenant')?.kind === 'object'
  )
}

export function createWebSettingsUiModule(
  options: Readonly<{
    control: RenderPointSink<SearchConfigurationControl>
    target(name: string): Readonly<{ page: string; subject: string }>
  }>,
) {
  return defineUiModule({
    name: 'web-settings-ui',
    needs: { assets: needProtocol<ClientOf<AssetsProtocol>>(assetsProtocol) },
    apply(shell, { assets }) {
      options.control.put(shell, 'object', ({ scope, subject, generic }) => {
        if (!isSearchConfigurationSchema(subject.schema)) return generic()
        const tenant = scope === undefined ? undefined : readTenantText(scope)
        return tenant === undefined ? null : (
          <SearchConfiguration
            client={assets}
            tenant={tenant}
            subject={subject}
            open={name => {
              const { page, subject: target } = options.target(name)
              shell.navigate(page, target)
            }}
          />
        )
      })
    },
  })
}
