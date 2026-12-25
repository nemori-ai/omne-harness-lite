import { readFileSync } from 'node:fs'
import { officialAgents } from '@omne-harness/official-agents/cordis'
import { expect, it } from 'vitest'

const written = (name: string): string =>
  readFileSync(new URL(`../agents/${name}/AGENT.md`, import.meta.url), 'utf8')
const NAMES = ['general-purpose', 'coding']

it('is the Plugin of the two agents a person can start with, and brings nothing else', () => {
  const { manifest } = officialAgents
  expect(manifest).toMatchObject({ schema: 1, name: 'official-agents' })
  expect(manifest.server?.members.map(({ point, key }) => [point, key])).toEqual(
    NAMES.map(name => ['agent.definitions', name]),
  )
  for (const name of NAMES) expect(written(name)).toContain('"type": "master"')
})

it('both guard secrets by the same words, and in every case', () => {
  const guarding = NAMES.map(name =>
    written(name)
      .split('\n')
      .filter(line => /\bsecrets?\b/iu.test(line)),
  )
  expect(guarding[0]).toEqual(guarding[1])
  expect(guarding[0]).toHaveLength(4)
  for (const line of guarding[0]!) expect(line).toMatch(/^- Guardrail: /u)
})

it('both keep the headings by which a live opening leaves out how a worker works', () => {
  const headings = (name: string) => written(name).match(/^# .+$/gmu)
  const around = (...work: readonly string[]) =>
    ['Role', 'Following the request', ...work, 'Communication', 'Safety'].map(each => `# ${each}`)
  const last = ['Working with tools and skills', 'Evidence']
  expect(headings('general-purpose')).toEqual(
    around('Understanding the task', 'Doing the work', ...last),
  )
  expect(headings('coding')).toEqual(around('Understanding the code', 'Changing the code', ...last))
})
