import { Context } from '@deepseek-ai/cordis'
import { parseLoopGraph } from '@omne-harness/agent-contract'
import {
  assetCategoriesPlugin,
  IndependentSettingsService,
} from '@omne-harness/assets-cordis-contract/cordis'
import { deepResearch, reportSettings, WEB_PAGE } from '@omne-harness/deep-research-plugin/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import {
  SessionContextBlocksService,
  sessionContextBlocksKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { loopExtensionBuiltinsPlugin } from '@omne-harness/loop-extension-cordis-contract/cordis'
import { createSettingsRegistry, defineSettings } from '@omne-harness/settings'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

async function standing(settingOf: () => Promise<unknown> = async () => null) {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(assetCategoriesPlugin)
  await ctx.plugin(loopExtensionBuiltinsPlugin, { scopeOf: () => ({ kind: 'deployment' }) })
  await ctx.plugin({
    name: 'points',
    inject: ['dynamis'],
    apply(at: Context) {
      new IndependentSettingsService(at, createSettingsRegistry({ capacity: 4 }), () => [])
      new SessionContextBlocksService(at, () => [])
    },
  })
  const asked: unknown[] = []
  const { plugin } = deepResearch({
    needs: [],
    workOf: async () => undefined,
    settingOf: (_ctx, setting) => {
      asked.push(setting)
      return settingOf()
    },
  })
  await ctx.plugin(plugin, {})
  return { ctx, asked }
}

it('every member passes the check of its category and stands on its point', async () => {
  const { ctx } = await standing()
  const { placed } = (ctx.get('dynamis') as DynamisService).registry()
  expect(
    placed
      .filter(({ point }) => point !== 'dynamis.points')
      .map(({ point, key }) => `${point}/${key}`)
      .sort(),
  ).toEqual([
    'agent.definitions/deep-research',
    'agent.definitions/research-designer',
    'agent.definitions/research-reader',
    'loop-extension.builtins/research-second-reader',
    'loop-extension.builtins/research-second-reader-say',
    'loop-extension.builtins/research-write-first',
    'plugin.plugins/deep-research',
    'session.context-blocks/deep-research.web-page',
    'settings.independent/["deep-research","report"]',
    'skill.skills/deep-research',
    'skill.skills/research-check',
    'skill.skills/research-coverage',
    'skill.skills/research-design',
    'skill.skills/research-evidence',
    'skill.skills/research-judgment',
    'skill.skills/research-question',
    'skill.skills/research-report',
    'skill.skills/research-sources',
    'slash-command.prompts/deep-research',
  ])
})

describe('the page of a report', () => {
  it('is a switch that is on until a person turns it off, for the sessions they lead with the researcher', () => {
    expect(defineSettings(reportSettings).kind).toBe('defined')
    const [item, ...others] = reportSettings.items
    expect(others).toEqual([])
    expect(item).toMatchObject({
      id: WEB_PAGE.itemId,
      default: { kind: 'value', value: true },
      perSession: true,
      sessionsOf: ['deep-research'],
      presentation: { opening: expect.stringContaining('多花') },
    })
  })

  it.each([
    [true, { wanted: true }],
    [false, { wanted: false }],
    [null, null],
    [undefined, undefined],
    ['on', undefined],
  ])('with the setting at %j the researcher is told %j', async (value, told) => {
    const { ctx, asked } = await standing(async () => value)
    const blocks = ctx.get(sessionContextBlocksKey) as SessionContextBlocksService
    const [each] = blocks.current('tenant' as never) ?? []
    if (each === undefined || each.block === 'conflict') throw new Error('no block')
    expect(await each.block.read({} as never, {} as never)).toEqual(told)
    expect(asked).toEqual([WEB_PAGE])
  })
})

const SKILLS = new URL('../skills/', import.meta.url)
const page = (path: string) => readFileSync(new URL(path, SKILLS), 'utf8')

it.each(readdirSync(SKILLS))(
  'the skill %s names every page and script it carries, and carries every one it names',
  skill => {
    const named = [...page(`${skill}/SKILL.md`).matchAll(/((?:references|scripts)\/[\w-]+\.\w+)/gu)]
    const carried = ['references', 'scripts'].flatMap(folder => {
      const at = new URL(`${skill}/${folder}/`, SKILLS)
      return existsSync(at) ? readdirSync(at).map(name => `${folder}/${name}`) : []
    })
    // research-design builds with the script that research-report carries.
    const own = named
      .map(([, path]) => path)
      .filter(path => skill !== 'research-design' || path !== 'scripts/report.mjs')
    expect([...new Set(own)].sort()).toEqual(carried.sort())
  },
)

it('the agent and the map name only skills and agents that the plugin carries, and every one of them', () => {
  const agent = readFileSync(new URL('../agents/deep-research/AGENT.md', import.meta.url), 'utf8')
  const told = [
    ...`${agent}${page('deep-research/SKILL.md')}`.matchAll(/`((?:deep-)?research(?:-[a-z]+)?)`/gu),
  ]
  const carried = [...readdirSync(SKILLS), 'research-designer', 'research-reader']
  expect([...new Set(told.map(([, name]) => name))].sort()).toEqual(carried.sort())
})

it.each(['research-designer', 'research-reader'])('%s cannot hand its work on', name => {
  const written = readFileSync(new URL(`../agents/${name}/AGENT.md`, import.meta.url), 'utf8')
  const { inherit, references } = JSON.parse(written.split('---\n')[1] ?? '') as {
    inherit: { categories: string[] }
    references: { category: string; name: string }[]
  }
  expect(inherit.categories).not.toContain('tool')
  expect(references.map(each => each.name)).not.toEqual(
    expect.arrayContaining([expect.stringMatching(/^(Agents|DynamicWorkflow|Tools)$/u)]),
  )
})

it('the workflow that the map shows as an example is one that runs', () => {
  const [, shown = ''] =
    /```json\n([\s\S]+?)```/u.exec(page('deep-research/references/together.md')) ?? []
  const read = parseLoopGraph(JSON.parse(shown), WORKFLOW_DEFINITION_RULES.catalog)
  expect('ok' in read ? WORKFLOW_DEFINITION_RULES.graphDefects(read.ok) : read.failure).toEqual([])
})
