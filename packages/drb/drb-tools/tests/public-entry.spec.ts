import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/drb-tools')

it('exports the tool, its call port, its parameters, the release card and the official Skill', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DRB_GATES',
    'OFFICIAL_SKILLS',
    'answerDrb',
    'attachDrbReleaseSource',
    'attachDrbSource',
    'createDrbAuthor',
    'describeClosing',
    'drbAdoption',
    'drbCommandNames',
    'drbContract',
    'drbExecutor',
    'drbParameterCodec',
    'drbSourceOf',
    'drbSummaries',
    'drbToolModule',
  ])
})
