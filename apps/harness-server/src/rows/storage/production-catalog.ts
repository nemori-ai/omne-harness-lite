import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { canvasSqlMaterials } from '@omne-harness/canvas-local'
import { dispatchSqlMaterials } from '@omne-harness/dispatch-local'
import { drbSqlMaterials } from '@omne-harness/drb-local'
import { mcpSqlMaterials } from '@omne-harness/mcp-storage-sql'
import { mediaSqlMaterials } from '@omne-harness/media-storage-sql'
import { notificationSqlMaterials } from '@omne-harness/notification-local'
import { pluginSqlMaterials } from '@omne-harness/plugin-storage-sql'
import { workspaceSqlMaterials } from '@omne-harness/workspace-local'
import { officialStorage } from '../../official-declared.ts'
import { loadProductionRelease, type ToolRelease } from '../../entry/tool-release.ts'
import { calendarStorageMaterials } from '../calendar/authority.ts'
import { computerStorageMaterials } from '../computer/window-account-material.ts'
import { scheduleStorageMaterials } from '../schedule/guard.ts'
import { governanceStorageMaterials } from '../governance/storage-materials.ts'
import { storageCatalog } from './catalog.ts'

/** The catalogue over one release reader, read once while its release is trusted and again otherwise. */
export function catalogReadOnce(
  readRelease: () => Promise<ToolRelease>,
): () => Promise<SqlMaterialCatalog> {
  let kept: Promise<SqlMaterialCatalog> | null = null
  return () => {
    if (kept !== null) return kept
    const release = readRelease()
    const reading = catalogOf(release)
    kept = reading
    const forget = (): void => {
      if (kept === reading) kept = null
    }
    release.then(read => {
      if (read.kind !== 'trusted') forget()
    }, forget)
    return reading
  }
}

const ofRunningCode = catalogReadOnce(loadProductionRelease)

/** The catalogue of the running code; over another release reader, the catalogue of what it reads now. */
export function productionStorageCatalog(
  readRelease: () => Promise<ToolRelease> = loadProductionRelease,
): Promise<SqlMaterialCatalog> {
  return readRelease === loadProductionRelease ? ofRunningCode() : catalogOf(readRelease())
}

async function catalogOf(release: Promise<ToolRelease>): Promise<SqlMaterialCatalog> {
  const core = storageCatalog()
  const governance = governanceStorageMaterials(await release, core)
  const domains = [
    governance,
    calendarStorageMaterials(),
    computerStorageMaterials(),
    scheduleStorageMaterials(),
    notificationSqlMaterials(),
    dispatchSqlMaterials(),
    mediaSqlMaterials(),
    mcpSqlMaterials(),
    workspaceSqlMaterials(),
    canvasSqlMaterials(),
    drbSqlMaterials(),
    pluginSqlMaterials(),
    ...(await Promise.all(officialStorage())),
  ]
  return {
    ...core,
    participants: [...core.participants, ...domains.flatMap(owner => owner.participants)],
    migrations: [...core.migrations, ...domains.flatMap(owner => owner.migrations)],
    readHandlers: [...core.readHandlers, ...domains.flatMap(owner => owner.readHandlers)],
  }
}
