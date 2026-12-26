import { Service, type Context } from '@deepseek-ai/cordis'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import { toolCatalogKey } from '@omne-harness/tool-cordis-contract/cordis'
import type { ToolActionResolution } from '@omne-harness/tool-contract'
import { toolCapability } from '../../entry/permission-declarations.ts'
import { releaseToolConsumer } from '../../entry/tool-forward-requests.ts'
import { releaseOf } from '../../entry/tool-release.ts'
import type { GateStandings } from './tenant-picks.ts'

const FILES = 'Files'
const READ = JSON.stringify({ command: 'read', params: { path: '.' } })

type Asked = Readonly<{
  principal: ActingForTenantPrincipal
  tenant: TenantId
}>

/** Whether a session may read files now, by the gate its own file tool reads through; one that would first have to ask may not. */
export function fileReadingOf(
  ctx: Context,
  picks: GateStandings,
  resolution: ToolActionResolution<unknown>,
): SessionFileReading['mayRead'] {
  return async ({ principal, tenant }: Asked): Promise<boolean | 'unavailable'> => {
    const release = releaseOf(ctx)
    const catalog = ctx.get(toolCatalogKey, false)
    if (catalog === undefined || release.kind !== 'trusted') return 'unavailable'
    const consumer = releaseToolConsumer(release)
    const inspected = await catalog.inspect({
      principal,
      tenant,
      name: FILES,
      command: 'read',
      consumer,
    })
    if ('failure' in inspected) return 'unavailable'
    if (inspected.ok.kind !== 'available') return false
    const definition = inspected.ok.definition.adoption
    const effectiveArguments = READ
    const resolved = await resolution.resolve({
      principal,
      tenant,
      name: FILES,
      definition,
      effectiveArguments,
    })
    if ('failure' in resolved) return 'unavailable'
    if (resolved.ok.kind !== 'own') return false
    const { gate } = resolved.ok
    if (gate.kind === 'ungated') return true
    const standing = await picks.standing({
      principal,
      tenant,
      capability: toolCapability(FILES),
      definition,
      gate: gate.gate,
    })
    return standing === 'unavailable' ? standing : standing === 'allow'
  }
}

export const sessionFileReadingKey = 'sessionFileReading'

/**
 * Whether a session may read files now, for whoever would tell it of one.
 * @owner apps/harness-server/src/rows/authorization
 */
export class SessionFileReading extends Service {
  readonly mayRead: (asked: Asked) => Promise<boolean | 'unavailable'>

  constructor(ctx: Context, mayRead: SessionFileReading['mayRead']) {
    super(ctx, sessionFileReadingKey)
    this.mayRead = mayRead
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionFileReading: SessionFileReading
  }
}
