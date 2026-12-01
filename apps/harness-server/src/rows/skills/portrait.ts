import type { Context } from '@deepseek-ai/cordis'
import { capabilityId, type CapabilityId, type CategoryPortrait } from '@omne-harness/assets'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { originHeader } from '@omne-harness/message'
import { skillPortrait, type SkillCarrier } from '@omne-harness/skill'
import { skillOrigin } from '@omne-harness/skill-command-source'
import { skillBodyContract, type CatalogEntry } from '@omne-harness/skill-contract'
import { skillsEntryText, skillsReadHead } from '@omne-harness/tool-definitions'
import { agentDefinitionCatalogKey } from '../agent-adoptions/definition-catalog.ts'
import { DEFINITION_CATEGORY } from '../agent-adoptions/held-definitions.ts'
import { TOOL_CATEGORY } from '../agent-adoptions/table.ts'
import { skillsEntryOf, skillsSourceOf } from '../tool-bindings/skills.ts'
import { sessionSkillPackagesOf, sessionSkillsOf, type TenantSkillsHost } from './tenant-skills.ts'

const SKILLS_TOOL = 'Skills'
const SKILL_CATEGORY = skillBodyContract().category

type Asked = Readonly<{ tenant: TenantId; host: TenantSkillsHost; capability: CapabilityId }>

/** The portrait of a Skill: the version a session's work would adopt, read as the Skills tool and a naming read it. */
export function skillPortraitOf(
  ctx: Context,
  host: () => TenantSkillsHost | undefined,
): CategoryPortrait {
  const asked = (tenantRef: string, name: string): Asked | undefined => {
    const tenant = tenantCodec.parse(tenantRef)
    const id = capabilityId(SKILL_CATEGORY, name)
    const now = host()
    return tenant.ok && id.ok && now !== undefined
      ? { tenant: tenant.value, host: now, capability: id.id }
      : undefined
  }
  return skillPortrait({
    async entryOf(tenantRef, name): Promise<CatalogEntry | undefined> {
      const on = asked(tenantRef, name)
      if (on === undefined) return undefined
      const read = await sessionSkillsOf(on.host)(on.tenant, [on.capability])
      return 'ok' in read ? read.ok.find(entry => entry.name === name) : undefined
    },
    async packageOf(tenantRef, name) {
      const on = asked(tenantRef, name)
      return on === undefined
        ? undefined
        : sessionSkillPackagesOf(on.host)(on.tenant, on.capability)
    },
    async carriersOf(tenantRef, capability) {
      const tenant = tenantCodec.parse(tenantRef)
      const catalog = ctx.get(agentDefinitionCatalogKey)
      if (!tenant.ok || catalog === undefined) return undefined
      const all = await catalog.definitionReferences(tenant.value)
      return all?.map(({ name, references }): SkillCarrier => ({
        agent: { category: DEFINITION_CATEGORY, name },
        resident: references.some(
          ({ capability: ref, resident }) =>
            resident === true &&
            ref.category === capability.category &&
            ref.name === capability.name,
        ),
        searches: references.some(
          ({ capability: ref }) => ref.category === TOOL_CATEGORY && ref.name === SKILLS_TOOL,
        ),
      }))
    },
    textsOf({ entry, basis, bodyBytes }) {
      return {
        search: skillsEntryText(skillsEntryOf(entry, undefined)),
        readHead: skillsReadHead(entry.name, {
          text: '',
          start: 0,
          end: bodyBytes,
          total: bodyBytes,
          source: skillsSourceOf({ basis }),
        }),
        named: originHeader(skillOrigin(entry.name, basis)),
      }
    },
  })
}
