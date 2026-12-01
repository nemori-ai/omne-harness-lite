import { describe, expect, it } from 'vitest'
import { capabilityId, readPortrait, type PortraitDraft } from '@omne-harness/assets'
import type { CatalogEntry } from '@omne-harness/skill-contract'
import { residentSkillLine } from '../src/resident.ts'
import {
  skillPortrait,
  type SkillCarrier,
  type SkillPackage,
  type SkillPortraitPorts,
} from '../src/portrait.ts'

const id = capabilityId('skill', 'weekly-report')
if (!id.ok) throw new Error('fixture capability')
const capability = id.id
const entry = {
  kind: 'adopted',
  capability,
  name: 'weekly-report',
  description: 'Write the weekly report.',
  dependencies: [],
} as unknown as CatalogEntry
const MANIFEST =
  '---\nname: weekly-report\ndescription: Write the weekly report.\n---\n# Weekly report\n\nRun scripts/collect.mjs.\n'
const bytes = new TextEncoder().encode(MANIFEST)
const basis = {
  capability,
  layer: 'tenant',
  assetVersion: '3',
  digest: 'sha256:ab',
} as unknown as SkillPackage['basis']
const agent = (name: string) => ({ category: 'AgentDefinition', name })
const carriers: SkillCarrier[] = [
  { agent: agent('coding'), resident: true, searches: true },
  { agent: agent('reviewer'), resident: false, searches: true },
  { agent: agent('assistant'), resident: false, searches: false },
]

function world(change: Partial<SkillPortraitPorts> = {}) {
  const opened: string[] = []
  const held: SkillPackage = {
    files: [
      { path: 'SKILL.md', bytes: bytes.length },
      { path: 'scripts/collect.mjs', bytes: 812 },
    ],
    basis,
    async open(path) {
      opened.push(path)
      return path === 'SKILL.md' ? bytes : new TextEncoder().encode('SECRET-SCRIPT-BODY')
    },
  }
  const asked: unknown[] = []
  const ports: SkillPortraitPorts = {
    entryOf: async () => entry,
    packageOf: async () => held,
    carriersOf: async () => carriers,
    textsOf: input => {
      asked.push(input)
      return {
        search: 'weekly-report - Write',
        readHead: 'done Skills read',
        named: '[weekly-report]',
      }
    },
    ...change,
  }
  return { ports, opened, asked }
}

const draw = async (ports: SkillPortraitPorts) => {
  const answer = await skillPortrait(ports).of({ tenant: 't', capability })
  if (answer.kind !== 'drawn') throw new Error(answer.reason)
  return answer.portrait
}
const section = (portrait: PortraitDraft, sectionId: string) => {
  const found = portrait.sections.find(one => one.id === sectionId)
  if (found === undefined) throw new Error(sectionId)
  return found
}

describe('the portrait of a Skill', () => {
  it('opens SKILL.md and nothing else: another file is a path and a size', async () => {
    const { ports, opened } = world()
    const portrait = await draw(ports)
    expect(opened).toEqual(['SKILL.md'])
    expect(section(portrait, 'files').blocks).toEqual([
      {
        kind: 'tree',
        entries: [
          { path: 'SKILL.md', bytes: bytes.length },
          { path: 'scripts/collect.mjs', bytes: 812 },
        ],
      },
    ])
    expect(JSON.stringify(portrait)).not.toContain('SECRET-SCRIPT-BODY')
  })

  it('shows the head of SKILL.md as it is written and the body as a document', async () => {
    const portrait = await draw(world().ports)
    expect(section(portrait, 'head').blocks).toEqual([
      {
        kind: 'code',
        text: {
          name: 'SKILL.md 的头部',
          text: '---\nname: weekly-report\ndescription: Write the weekly report.\n---\n',
        },
      },
    ])
    expect(section(portrait, 'body').blocks).toEqual([
      {
        kind: 'document',
        text: { name: 'SKILL.md', text: '# Weekly report\n\nRun scripts/collect.mjs.\n' },
      },
    ])
  })

  it('leads with the description and says who keeps it, who can find it, and who cannot see it', async () => {
    const portrait = await draw(world().ports)
    expect(portrait.lead?.text.text).toBe('Write the weekly report.')
    expect(portrait.standing.map(item => item.kind === 'text' && item.text)).toEqual([
      '常驻在 1 个智能体',
      '2 个文件',
    ])
    const facts = section(portrait, 'who').blocks[0]
    if (facts?.kind !== 'facts') throw new Error('facts')
    expect(
      facts.facts.map(fact => [
        fact.name,
        fact.value.map(item => item.kind === 'asset' && item.name),
      ]),
    ).toEqual([
      ['常驻在', ['coding']],
      ['能经 Skills 找到它', ['reviewer']],
      ['没有 Skills 工具，看不到它', ['assistant']],
    ])
  })

  it('gives the four moments, the resident line from residentSkillLine and the rest as the assembly writes them', async () => {
    const { ports, asked } = world()
    const portrait = await draw(ports)
    const footprints = section(portrait, 'agent').blocks.flatMap(block =>
      block.kind === 'footprint' ? [[block.moment, block.texts[0]?.text]] : [],
    )
    expect(footprints).toEqual([
      ['every-round', residentSkillLine(entry)],
      ['discovery', 'weekly-report - Write'],
      ['read', 'done Skills read'],
      ['named', '[weekly-report]'],
    ])
    expect(asked).toEqual([
      {
        entry,
        basis,
        bodyBytes: new TextEncoder().encode('# Weekly report\n\nRun scripts/collect.mjs.\n').length,
      },
    ])
    expect(readPortrait(JSON.parse(JSON.stringify(portrait)))).toBeDefined()
  })

  it('says it cannot tell who uses it when that cannot be read, and draws the rest', async () => {
    const portrait = await draw(world({ carriersOf: async () => undefined }).ports)
    expect(section(portrait, 'who').blocks).toEqual([
      { kind: 'gap', says: '现在读不出哪些智能体用得到它。' },
    ])
    expect(portrait.standing).toHaveLength(1)
  })

  it('answers unavailable when the entry, the package or SKILL.md cannot be read', async () => {
    for (const change of [
      { entryOf: async () => undefined },
      { packageOf: async () => undefined },
    ] satisfies Partial<SkillPortraitPorts>[]) {
      const answer = await skillPortrait(world(change).ports).of({ tenant: 't', capability })
      expect(answer.kind).toBe('unavailable')
    }
    const { ports } = world()
    const held = await ports.packageOf('t', 'weekly-report')
    const unreadable = { ...held!, open: async () => undefined }
    const answer = await skillPortrait({ ...ports, packageOf: async () => unreadable }).of({
      tenant: 't',
      capability,
    })
    expect(answer.kind).toBe('unavailable')
  })
})
