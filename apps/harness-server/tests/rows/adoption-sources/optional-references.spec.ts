// AG-77: a tool that a definition names and marks optional does not keep a session from being made; one without the mark does.
import type { Context } from '@deepseek-ai/cordis'
import { agentBodyContract, judgeAgentDefinition } from '@omne-harness/agent-contract'
import { digestBytes, type PackageReader } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { toolGenerationsKey, type ToolGenerations } from '@omne-harness/tool-cordis-contract/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { AdoptionSourcesImpl } from '../../../src/rows/adoption-sources/sources.ts'
import { contentDigest } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { definitionEffectOf } from '../../../src/rows/agent-adoptions/definition-effect.ts'
import { definitionEntry } from '../../../src/rows/agent-adoptions/entry.ts'
import { unstartableAmong } from '../../../src/rows/agent-access/index.ts'
import { toolBindingsRow } from '../../../src/rows/tool-bindings/index.ts'
import { createToolHostPlugin } from '../../../src/rows/tool-host/index.ts'
import { got } from '../../entry/support.ts'
import { brought, readingOf } from '../adoptions/definitions.ts'
import { access, createCommand, deployed, factsOf } from '../adoptions/support.ts'
import { TEST_CONSTRUCTION, authorityOf, releaseFixture } from '../tool-host/support.ts'
import { WRITTEN } from './plain-definition.ts'

const disposers: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

const tool = (name: string, optional?: boolean) => ({
  capability: { category: 'tool', name },
  resident: true,
  ...(optional === undefined ? {} : { optional }),
})

/** Files and Shell are of the release; `loaded` are the ones that are up. What the tenant holds is nothing, or cannot be read. */
async function adopting(
  references: readonly ReturnType<typeof tool>[],
  { loaded, held }: Readonly<{ loaded: readonly string[]; held: 'nothing' | 'unreadable' }>,
) {
  const fixture = await releaseFixture()
  for (const plugin of [
    fixture.root.plugin(toolBindingsRow, {
      sources: { resultMaxBytes: 65_536, listTimeoutMs: 5000 },
    }),
    fixture.root.plugin(createToolHostPlugin(), { construction: TEST_CONSTRUCTION }),
  ]) {
    await plugin
    disposers.push(() => plugin.dispose())
  }
  const generations = got(
    fixture.root.get(toolGenerationsKey),
    'toolGenerations',
  ) as ToolGenerations<unknown, unknown, never>
  for (const name of loaded)
    await generations.ensureLoaded({
      authority: authorityOf(fixture.manifest, name),
      access: fixture.registrant,
    })
  const reported: string[] = []
  let source: AdoptionSourcesImpl | undefined
  await fixture.root.plugin({
    name: 'adoption-source-probe',
    apply(ctx: Context) {
      if (held === 'nothing')
        ctx.provide(assetCategoriesKey, {
          held: () => ({ kind: 'read', entries: [] }),
          official: () => [],
          view: { lookup: () => agentBodyContract() },
        } as never)
      const definition = brought('alpha', { references, attributes: [] })
      source = new AdoptionSourcesImpl(ctx, readingOf(deployed(definition)), reason => {
        reported.push(reason)
      })
    },
  })
  const outcome = await got(source, 'adoption source').prepare(createCommand('alpha'), access)
  const residents =
    'ok' in outcome
      ? (
          factsOf(outcome.ok[0]!)['initialAdoption'] as { newResidents: { capability: string }[] }
        ).newResidents.map(each => each.capability)
      : undefined
  return { fixture, outcome, residents, reported }
}

const ABSENT =
  'the resident tool Fax is not a tool of the trusted release, nor one this tenant holds in force, nor under the prefix of a source of tool entries'
const UNREAD = 'what the tenant holds as Fax cannot be read'
const NOT_LOADED = 'it is of the release and cannot be loaded now'

describe('a resident tool that a definition names beside another', () => {
  it.each([true, undefined])('there, with optional %s: the session keeps both', async optional => {
    const { residents, reported } = await adopting([tool('Files'), tool('Shell', optional)], {
      loaded: ['Files', 'Shell'],
      held: 'nothing',
    })
    expect(residents).toEqual(['Files', 'Shell'])
    expect(reported).toEqual([])
  })

  it.each([
    ['not there', 'Fax', 'nothing', ABSENT],
    ['held, or not, where that cannot be read', 'Fax', 'unreadable', UNREAD],
    ['of the release, and not to be loaded now', 'Shell', 'nothing', NOT_LOADED],
  ] as const)(
    'optional and %s: the session is made without this one alone, and the reason is kept',
    async (_case, name, held, why) => {
      const { residents, reported } = await adopting([tool(name, true), tool('Files')], {
        loaded: ['Files'],
        held,
      })
      expect(residents).toEqual(['Files'])
      expect(reported).toEqual([`resident tool ${name}: ${why}`])
    },
  )

  it.each([
    ['not there', 'Fax', 'nothing', { kind: 'invalid', field: 'definition', reason: ABSENT }],
    [
      'held, or not, where that cannot be read',
      'Fax',
      'unreadable',
      {
        kind: 'unavailable',
        owner: '@omne-harness/harness-server',
        diagnostic: `resident tools: ${UNREAD}`,
      },
    ],
    [
      'of the release, and not to be loaded now',
      'Shell',
      'nothing',
      {
        kind: 'unavailable',
        owner: '@omne-harness/harness-server',
        diagnostic:
          'resident tools: Shell, Files could not be planned: each needs exactly one live contribution readable to this tenant, or a first load that the tool generations coordinator admits',
      },
    ],
  ] as const)(
    'without the mark, or marked false, and %s: no session is made, and the answer names it',
    async (_case, name, held, failure) => {
      for (const optional of [undefined, false]) {
        const { outcome, reported } = await adopting([tool(name, optional), tool('Files')], {
          loaded: ['Files'],
          held,
        })
        expect(outcome).toEqual({ failure })
        expect(reported).toEqual([])
      }
    },
  )
})

it('a definition is listed as one a session cannot be made with for a tool without the mark, and not for one with it', async () => {
  const { fixture } = await adopting([tool('Files')], { loaded: ['Files'], held: 'nothing' })
  const why = await unstartableAmong(fixture.root, access.tenant, [
    { name: 'marked', references: [tool('Files'), tool('Fax', true)] },
    { name: 'plain', references: [tool('Files'), tool('Fax')] },
    {
      name: 'skilled',
      references: [{ capability: { category: 'skill', name: 'gone' }, resident: true }],
    },
  ])
  expect([...why]).toEqual([['plain', ABSENT]])
})

it('before it is published, a definition is told that a session goes without a tool marked optional, and cannot start without one that is not', async () => {
  const { fixture } = await adopting([tool('Files')], { loaded: ['Files'], held: 'nothing' })
  const text = (optional: boolean) =>
    `---\nname: helper\nsummary: Helps.\nreferences:\n  - { category: tool, name: Fax, resident: true, optional: ${String(optional)} }\n---\nHelp.\n`
  const { impact } = definitionEffectOf(fixture.root)
  const told = async (optional: boolean) => {
    const bytes = new TextEncoder().encode(text(optional))
    const entry = { path: 'AGENT.md', bytes: bytes.byteLength, digest: digestBytes(bytes) }
    const from: PackageReader = {
      manifest: async () => ({ ok: { entries: [entry] } }),
      open: async () => ({ ok: bytes }),
    }
    const tenant = tenantCodec.encode(access.tenant)
    if (!tenant.ok) throw new Error('the tenant has no text')
    const answer = await impact.of({
      tenant: tenant.value,
      capability: { category: 'AgentDefinition', name: 'helper' },
      change: 'publish',
      content: { kind: 'directory', from },
    } as never)
    return answer.kind === 'changes' ? answer.lines.at(-1)?.says : answer
  }
  expect(await told(true)).toContain('Fax is not there now: a session with it starts without it')
  expect(await told(false)).toContain('Fax is not there now: a session with it cannot start')
})

it('a definition that writes nothing optional is what it was before there was such a mark, to the byte', async () => {
  const judged = await judgeAgentDefinition(WRITTEN)
  if (judged.kind !== 'accepted') throw new Error(JSON.stringify(judged))
  const candidate = { owner: 'o', name: 'plain', revision: '1', digest: 'd' }
  const held = [{ category: 'tool', name: 'Held' }]
  const { entry, side } = definitionEntry({ runtime: {} as never }, candidate, judged.value, held)
  expect([judged.value, entry, side].map(contentDigest)).toEqual([
    'sha256:38070e6ad58d28a645d6f8602c02f43f3e0c9ca2d2476838726a82b5e46b8172',
    'sha256:010bbb7a7d26c4cbcd9691b672db71e81121e8a00cc197bbfd77bd69d17a3bf7',
    'sha256:341266b0c56f22b96ccfcbf95f3e8dbcee512f2952365460f382eca3b9ee8cb2',
  ])
})
