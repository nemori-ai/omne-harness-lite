import { Context } from '@deepseek-ai/cordis'
import { parseLoopGraph } from '@omne-harness/agent-contract'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { deepResearch } from '@omne-harness/deep-research/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import { readdirSync, readFileSync } from 'node:fs'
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
    'skill.skills/research-visuals',
    'slash-command.prompts/deep-research',
  ])
})

const SKILL = new URL('../skills/deep-research/', import.meta.url)
const page = (name: string) => readFileSync(new URL(name, SKILL), 'utf8')

it('the skill names every page it carries, and carries every page it names', () => {
  const named = [...page('SKILL.md').matchAll(/`(references\/[\w-]+\.md)`/gu)].map(
    ([, name]) => name,
  )
  expect([...new Set(named)].sort()).toEqual(
    readdirSync(new URL('references/', SKILL))
      .map(name => `references/${name}`)
      .sort(),
  )
})

it('the workflow that the skill shows as an example is one that runs', () => {
  const [, shown = ''] = /```json\n([\s\S]+?)```/u.exec(page('references/together.md')) ?? []
  const read = parseLoopGraph(JSON.parse(shown), WORKFLOW_DEFINITION_RULES.catalog)
  expect('ok' in read ? WORKFLOW_DEFINITION_RULES.graphDefects(read.ok) : read.failure).toEqual([])
})
