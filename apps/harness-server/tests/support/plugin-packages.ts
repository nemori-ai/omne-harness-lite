import type { TenantId } from '@omne-harness/legal-identity'
import type { EndpointRef } from '@omne-harness/mcp-contract'
import { placedHolding } from '../../src/rows/mcp/placed-governed.ts'
import type { ProtocolClients } from './protocol-clients.ts'

type Assets = ProtocolClients['assets']

/** Publishes one plugin directory through assets/v1, file by file, and answers what the commit answered. */
export const uploadPlugin = (
  assets: Assets,
  tenant: TenantId,
  name: string,
  files: Readonly<Record<string, string>>,
  operation = `up-${name}`,
) => uploadAsset(assets, tenant, 'plugin', name, files, operation)

/** The endpoint a plugin the tenant holds put, as MCP names it: it is of the holding of the plugin. */
export async function placedRef(
  assets: Assets,
  tenant: TenantId,
  plugin: string,
  name: string,
): Promise<EndpointRef> {
  const held = await assets['list-assets']({ tenant, category: 'plugin', after: null, limit: 100 })
  if (held.outcome !== 'succeeded') throw new Error(`plugins: ${held.outcome}`)
  const found = held.body.items.find(each => each.name === plugin)
  if (found === undefined) throw new Error(`the tenant holds no plugin ${plugin}`)
  const holding = placedHolding({ plugin, held: found.holding, key: name })
  return { name, holding } as unknown as EndpointRef
}

/** Publishes one directory of a category through assets/v1, file by file. */
export async function uploadAsset(
  assets: Assets,
  tenant: TenantId,
  category: string,
  name: string,
  files: Readonly<Record<string, string>>,
  operation = `up-${category}-${name}`,
) {
  await stageAsset(assets, tenant, { category, name }, files, operation)
  return assets['commit-asset-upload']({ tenant, upload: operation })
}

/** Sends one directory and commits nothing. */
export async function stageAsset(
  assets: Assets,
  tenant: TenantId,
  { category, name }: Readonly<{ category: string; name: string }>,
  files: Readonly<Record<string, string>>,
  operation: string,
): Promise<void> {
  const encoder = new TextEncoder()
  const begun = await assets['begin-asset-upload']({
    tenant,
    operation,
    category,
    name,
    manifest: Object.entries(files).map(([path, text]) => ({
      path,
      bytes: encoder.encode(text).length,
    })),
  })
  if (begun.outcome !== 'succeeded') throw new Error(`begin: ${JSON.stringify(begun)}`)
  for (const [path, text] of Object.entries(files)) {
    const sent = await assets['append-asset-upload']({
      tenant,
      upload: operation,
      path,
      offset: 0,
      bytes: encoder.encode(text),
    })
    if (sent.outcome !== 'succeeded') throw new Error(`append ${path}: ${sent.outcome}`)
  }
}
