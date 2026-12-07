import type {
  CapabilityId,
  CategoryPortrait,
  PortraitBlockOf,
  PortraitDraft,
  PortraitInline,
  PortraitSectionOf,
  PortraitText,
} from '@omne-harness/assets'
import {
  bodyOffsetOf,
  type CatalogEntry,
  type SkillMaterialBasis,
} from '@omne-harness/skill-contract'
import { residentSkillLine } from './resident.ts'

/** An agent definition that can come to a Skill: keeping it resident, or finding it with the Skills tool. */
export type SkillCarrier = Readonly<{
  agent: Readonly<{ category: string; name: string }>
  resident: boolean
  searches: boolean
}>

/** The package of the held version: its files, and one of them opened by path. */
export type SkillPackage = Readonly<{
  files: readonly Readonly<{ path: string; bytes: number }>[]
  basis: SkillMaterialBasis
  open(path: string): Promise<Uint8Array | undefined>
}>

export type SkillTexts = Readonly<{ search: string; readHead: string; named: string }>

export type SkillPortraitPorts = Readonly<{
  entryOf(tenant: string, name: string): Promise<CatalogEntry | undefined>
  packageOf(tenant: string, name: string): Promise<SkillPackage | undefined>
  carriersOf(tenant: string, capability: CapabilityId): Promise<readonly SkillCarrier[] | undefined>
  /** What the Skills tool and a naming by the person write of it, by the functions they use. */
  textsOf(
    input: Readonly<{ entry: CatalogEntry; basis: SkillPackage['basis']; bodyBytes: number }>,
  ): SkillTexts
}>

export type SkillPortraitFacts = Readonly<{
  entry: CatalogEntry
  manifest: Uint8Array
  files: SkillPackage['files']
  carriers: readonly SkillCarrier[] | undefined
  texts: SkillTexts
}>

type Block = PortraitBlockOf<PortraitText>
type Section = PortraitSectionOf<PortraitText>

const MANIFEST = 'SKILL.md'
const decoder = new TextDecoder('utf-8')
const text = (value: string): PortraitInline => ({ kind: 'text', text: value })
const named = (name: string, value: string): PortraitText => ({ name, text: value })
const link = ({ agent }: SkillCarrier): PortraitInline => ({
  kind: 'asset',
  category: agent.category,
  name: agent.name,
  state: { kind: 'held' },
})

function split(manifest: Uint8Array): Readonly<{ head: string | undefined; body: string }> {
  const offset = bodyOffsetOf(manifest)
  return offset === undefined
    ? { head: undefined, body: decoder.decode(manifest) }
    : {
        head: decoder.decode(manifest.subarray(0, offset)),
        body: decoder.decode(manifest.subarray(offset)),
      }
}

function who(carriers: readonly SkillCarrier[] | undefined): Section {
  if (carriers === undefined)
    return {
      id: 'who',
      title: '谁用得到它',
      blocks: [{ kind: 'gap', says: '现在读不出哪些智能体用得到它。' }],
    }
  const resident = carriers.filter(one => one.resident)
  const searching = carriers.filter(one => !one.resident && one.searches)
  const blind = carriers.filter(one => !one.resident && !one.searches)
  const listed = (ones: readonly SkillCarrier[]) =>
    ones.length === 0 ? [text('没有')] : ones.map(link)
  return {
    id: 'who',
    title: '谁用得到它',
    blocks: [
      {
        kind: 'facts',
        facts: [
          { name: '常驻在', value: listed(resident) },
          { name: '能经 Skills 找到它', value: listed(searching) },
          ...(blind.length === 0
            ? []
            : [{ name: '没有 Skills 工具，看不到它', value: blind.map(link) }]),
        ],
      },
    ],
  }
}

function eyes(entry: CatalogEntry, texts: SkillTexts): Section {
  const blocks: Block[] = [
    {
      kind: 'footprint',
      moment: 'every-round',
      what: '常驻时，常驻技能那一段里的一行',
      texts: [named('常驻技能那一段', residentSkillLine(entry))],
    },
    {
      kind: 'footprint',
      moment: 'discovery',
      what: 'Skills search 里的一项',
      texts: [named('Skills search', texts.search)],
    },
    {
      kind: 'footprint',
      moment: 'read',
      what: 'Skills read 的头部，正文接在后面',
      texts: [named('Skills read', texts.readHead)],
    },
    {
      kind: 'footprint',
      moment: 'named',
      what: '人点名时注入的头，正文接在后面',
      texts: [named('点名', texts.named)],
    },
    { kind: 'note', text: '它要的工具在某个会话里缺不缺，按那个会话的工具目录判，这里不标。' },
  ]
  return { id: 'agent', title: '在 agent 眼里', blocks }
}

/** What a person is shown of one Skill: its SKILL.md, the paths of its files, and what an agent is given of it. */
export function drawSkillPortrait(facts: SkillPortraitFacts): PortraitDraft {
  const { entry, files, carriers, texts } = facts
  const { head, body } = split(facts.manifest)
  const residents = carriers?.filter(one => one.resident).length
  return {
    lead:
      entry.description === undefined
        ? null
        : {
            caption: 'agent 凭这句话决定用不用它',
            text: named('description', entry.description),
          },
    standing: [
      ...(residents === undefined ? [] : [text(`常驻在 ${residents} 个智能体`)]),
      text(`${files.length} 个文件`),
    ],
    sections: [
      who(carriers),
      {
        id: 'head',
        title: '头部',
        blocks: [
          head === undefined
            ? { kind: 'note', text: '这份 SKILL.md 没有头部。' }
            : { kind: 'code', text: named('SKILL.md 的头部', head) },
        ],
      },
      { id: 'body', title: '正文', blocks: [{ kind: 'document', text: named(MANIFEST, body) }] },
      { id: 'files', title: '目录', blocks: [{ kind: 'tree', entries: files }] },
      eyes(entry, texts),
    ],
  }
}

export function skillPortrait(ports: SkillPortraitPorts): CategoryPortrait {
  return {
    async of({ tenant, capability }) {
      const entry = await ports.entryOf(tenant, capability.name)
      const held = entry === undefined ? undefined : await ports.packageOf(tenant, capability.name)
      const manifest = held === undefined ? undefined : await held.open(MANIFEST)
      if (entry === undefined || held === undefined || manifest === undefined)
        return { kind: 'unavailable', reason: 'the held version of the Skill cannot be read now' }
      const carriers = await ports.carriersOf(tenant, capability).catch(() => undefined)
      const offset = bodyOffsetOf(manifest) ?? 0
      const texts = ports.textsOf({ entry, basis: held.basis, bodyBytes: manifest.length - offset })
      return {
        kind: 'drawn',
        portrait: drawSkillPortrait({ entry, manifest, files: held.files, carriers, texts }),
      }
    },
  }
}
