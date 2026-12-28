import { Context } from '@deepseek-ai/cordis'
import { parseLoopGraph } from '@omne-harness/agent-contract'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { deepResearch } from '@omne-harness/deep-research/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('every member passes the check of its category and stands on its point', async () => {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(assetCategoriesPlugin)
  await ctx.plugin(deepResearch.plugin, {})
  const { placed } = (ctx.get('dynamis') as DynamisService).registry()
  expect(
    placed
      .filter(({ point }) => point !== 'dynamis.points')
      .map(({ point, key }) => `${point}/${key}`)
      .sort(),
  ).toEqual([
    'agent.definitions/deep-research',
    'dispatch.workflows/deep-research',
    'plugin.plugins/deep-research',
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

it('the agent and the map name only skills that the plugin carries', () => {
  const agent = readFileSync(new URL('../agents/deep-research/AGENT.md', import.meta.url), 'utf8')
  const told = [
    ...`${agent}${page('deep-research/SKILL.md')}`.matchAll(/`((?:deep-)?research(?:-[a-z]+)?)`/gu),
  ]
  expect([...new Set(told.map(([, name]) => name))].sort()).toEqual(readdirSync(SKILLS).sort())
})

it('the workflow that the map shows as an example is one that runs', () => {
  const [, shown = ''] =
    /```json\n([\s\S]+?)```/u.exec(page('deep-research/references/together.md')) ?? []
  const read = parseLoopGraph(JSON.parse(shown), WORKFLOW_DEFINITION_RULES.catalog)
  expect('ok' in read ? WORKFLOW_DEFINITION_RULES.graphDefects(read.ok) : read.failure).toEqual([])
})
