import { readFileSync } from 'node:fs'
import { officialAgents } from '@omne-harness/official-agents/cordis'
import { expect, it } from 'vitest'

const written = (name: string): string =>
  readFileSync(new URL(`../agents/${name}/AGENT.md`, import.meta.url), 'utf8')
const NAMES = ['general-purpose', 'coding']
const headOf = (name: string) =>
  JSON.parse(written(name).split(/^---$/mu)[1] ?? '') as Record<string, unknown>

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

it('both say a call leaves out how a worker works, and no guardrail stands under those headings', () => {
  const headings = (name: string) => written(name).match(/^# .+$/gmu)
  const around = (...work: readonly string[]) =>
    ['Role', 'Following the request', ...work, 'Evidence', 'Communication', 'Safety'].map(
      each => `# ${each}`,
    )
  const mechanics = {
    'general-purpose': [
      'Understanding the task',
      'Doing the work',
      'Working with tools and skills',
    ],
    coding: ['Understanding the code', 'Changing the code', 'Working with tools and skills'],
  }
  for (const [name, work] of Object.entries(mechanics)) {
    expect(headings(name)).toEqual(around(...work))
    expect(headOf(name)['notInCalls']).toEqual(work)
    for (const part of written(name).split(/^# /mu))
      if (work.some(heading => part.startsWith(`${heading}\n`)))
        expect(part).not.toContain('Guardrail:')
  }
})
