import { drbKey, type DrbService } from '@omne-harness/drb-cordis-contract/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { CategoryAsker } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { broughtDefinitionsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { OFFICIAL_SKILLS as SKIN_SKILLS } from '@omne-harness/plugin-host-local'
import { OFFICIAL_SKILLS as SKILL_SKILLS } from '@omne-harness/skill-host-local'
import { OFFICIAL_SKILLS as DRB_SKILLS } from '@omne-harness/drb-tools'
import { OFFICIAL_SKILLS as SOURCE_SKILLS } from '@omne-harness/notification-tools'
import type { SkillAccess, SkillCatalog } from '@omne-harness/skill-contract'
import { skillCategory } from '@omne-harness/skill-host-local/cordis'
import { workspaceSourcesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import {
  SkillAccessService,
  SkillCatalogService,
  skillAccessKey,
  skillCatalogKey,
  skillEntrySourcesKey,
  skillEntrySourcesPlugin,
  skillSkillsPoint,
} from '@omne-harness/skill-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { officialSkillPorts, officialSkills } from './official-skills.ts'
import { skillPortraitOf } from './portrait.ts'
import { provideSessionSkills, sessionSkillsKey } from './session-skills.ts'
import { routedSkills, sessionSkillsOf, tenantSkills, TenantSkillsHost } from './tenant-skills.ts'

export const skillsRowConfig = z.strictObject({
  ranking: z.strictObject({ k1: z.number().positive(), b: z.number().min(0).max(1) }),
})

type Catalog = SkillCatalog<unknown, unknown>
type Access = SkillAccess<unknown, unknown>

class TenantSkillCatalog extends SkillCatalogService<unknown, unknown> {
  private readonly routed: Catalog
  constructor(ctx: Context, routed: Catalog) {
    super(ctx)
    this.routed = routed
  }
  summaries(...args: Parameters<Catalog['summaries']>) {
    return this.routed.summaries(...args)
  }
  search(...args: Parameters<Catalog['search']>) {
    return this.routed.search(...args)
  }
  order(...args: Parameters<Catalog['order']>) {
    return this.routed.order(...args)
  }
}

class TenantSkillAccess extends SkillAccessService<unknown, unknown> {
  private readonly routed: Access
  constructor(ctx: Context, routed: Access) {
    super(ctx)
    this.routed = routed
  }
  read(...args: Parameters<Access['read']>) {
    return this.routed.read(...args)
  }
  list(...args: Parameters<Access['list']>) {
    return this.routed.list(...args)
  }
}

export const skillsRow = defineRow({
  row: 'skills',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [skillCatalogKey, skillAccessKey, sessionSkillsKey, skillEntrySourcesKey],
    injects: [tenantAssetsKey, assetCategoriesKey, dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx, raw) {
    const config = skillsRowConfig.parse(raw)
    let late: TenantSkillsHost | undefined
    ctx.plugin(skillCategory(skillPortraitOf(ctx, () => late)))
    ctx.plugin(skillEntrySourcesPlugin)
    const brought = await officialSkills([
      ...SKIN_SKILLS,
      ...SKILL_SKILLS,
      ...DRB_SKILLS,
      ...SOURCE_SKILLS,
    ])
    const held = brought.map(({ name, item, body, files }) => ({ name, item, body, files }))
    ctx.plugin(broughtDefinitionsPlugin('skills-official', skillSkillsPoint.name, held))
    const official = officialSkillPorts(brought, () => ctx.tenantAssets.official())
    const workspace = {
      sources: () => ctx.get(workspaceSourcesKey),
      contractOf: (category: string, asker: CategoryAsker) =>
        ctx.assetCategories.view.lookup(category, asker),
      drb: () => ctx.get(drbKey) as DrbService | undefined,
      categories: () => ctx.assetCategories.view,
    }
    const host = new TenantSkillsHost({
      async open(tenant, tenantRef) {
        const assets = await ctx.tenantAssets.open(tenantRef)
        return assets === undefined
          ? undefined
          : tenantSkills(
              assets,
              tenant,
              config.ranking,
              workspace,
              ctx.tenantAssets.layerSources(tenantRef),
              official,
              category => ctx.tenantAssets.heldNames(tenantRef, category),
            )
      },
    })
    late = host
    const routed = routedSkills(host, config.ranking)
    new TenantSkillCatalog(ctx, routed.catalog)
    new TenantSkillAccess(ctx, routed.access)
    provideSessionSkills(ctx, sessionSkillsOf(host))
    ctx.on('dynamis-cordis/changed', () => void host.warm())
    ctx.effect(() => () => host.close(), 'skills.close')
    return {
      async stop() {
        host.close()
        return { kind: 'settled' }
      },
    }
  },
})
