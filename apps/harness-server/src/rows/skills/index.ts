import { drbKey, type DrbService } from '@omne-harness/drb-cordis-contract/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { CategoryAsker } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { sessionContextBlocksKey } from '@omne-harness/session-cordis-contract/cordis'
import { OFFICIAL_SKILLS as SKILL_SKILLS } from '@omne-harness/skill-host-local'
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
} from '@omne-harness/skill-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { bringOfficialSkills, officialSkillPorts } from './official-skills.ts'
import { skillPortraitOf } from './portrait.ts'
import { provideSessionSkills, sessionSkillsKey } from './session-skills.ts'
import { BROUGHT_SKILLS, WORKSPACE_SKILLS_BLOCK } from './brought-block.ts'
import { broughtBlockOf } from '../tenant-assets/brought-block.ts'
import {
  broughtSkillsOf,
  routedSkills,
  sessionSkillsOf,
  tenantSkills,
  TenantSkillsHost,
} from './tenant-skills.ts'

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
    await bringOfficialSkills(ctx, 'skills-official', SKILL_SKILLS)
    const official = officialSkillPorts(() => ctx.tenantAssets.official())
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
    ctx.inject([sessionContextBlocksKey], child => {
      child[sessionContextBlocksKey].register(
        WORKSPACE_SKILLS_BLOCK,
        broughtBlockOf(
          child,
          BROUGHT_SKILLS,
          broughtSkillsOf(host, BROUGHT_SKILLS.bounds.things),
        ),
      )
    })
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
