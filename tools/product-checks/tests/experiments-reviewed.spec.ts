import { describe, expect, it } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { checkExperiments, experimentsReviewed } from '../src/rules/experiments-reviewed.ts'

const PATH = 'packages/session/session-contract/src/settings.ts'
const declared = (review: string, path = PATH) => ({
  path,
  text: `const items = [{\n  presentation: {\n    experiment: { consequence: 'c', owner: 'o', review: ${review} },\n  },\n}]\n`,
})
const release = (version: string) => ({
  path: 'apps/harness-server/package.json',
  text: JSON.stringify({ version }),
})
const lines = (files: Parameters<typeof checkExperiments>[0], version: string) =>
  checkExperiments(files, version).map(({ path, line, message }) => [path, line, message])

describe('experiments-reviewed', () => {
  it('is one of the rules of the repository', () => {
    expect(REPOSITORY_RULES).toContain(experimentsReviewed)
  })

  it('passes an experiment until the release it is looked at again, and none from there on', () => {
    for (const before of ['0.0.0', '0.1.9', '0.1.10'])
      expect(lines([declared("'0.2.0'")], before)).toEqual([])
    for (const from of ['0.2.0', '0.2.1', '0.10.0', '1.0.0'])
      expect(lines([declared("'0.2.0'")], from)).toEqual([
        [PATH, 3, expect.stringContaining(`发行版本 ${from} 到了实验项的复核版本 0.2.0`)],
      ])
  })

  it('wants the release written out where the experiment is declared', () => {
    for (const review of ['NEXT', "'next'", "'0.2'", '`0.2.0`'])
      expect(lines([declared(review)], '0.0.0')).toEqual([
        [PATH, 3, expect.stringContaining('就地写成 x.y.z')],
      ])
  })

  it('is of declarations, not of a protocol or a view that carries what one may lead to', () => {
    const text = (literal: string) => ({
      path: PATH,
      text: `const it = { experiment: ${literal} }\n`,
    })
    for (const carried of [
      '{ rule: object({ consequence }) }',
      '{ consequence: view.consequence }',
    ])
      expect(lines([text(carried)], '9.0.0')).toEqual([])
    expect(lines([text("{ consequence: 'c', owner: 'o' }")], '0.0.0')).toHaveLength(1)
  })

  it('looks at what the release is built from, not at its tests', () => {
    const test = declared("'0.0.0'", 'packages/assets/settings/tests/experiment.spec.ts')
    expect(lines([test], '1.0.0')).toEqual([])
  })

  it('compares with the release of the server, and says so where that cannot be read', () => {
    const check = (version: string) =>
      experimentsReviewed.check([declared("'0.2.0'"), release(version)])
    expect(check('0.1.0')).toEqual([])
    expect(check('0.2.0')).toHaveLength(1)
    expect(check('soon')).toMatchObject([{ message: expect.stringContaining('读不出发行版本') }])
    expect(experimentsReviewed.check([release('soon')])).toEqual([])
  })
})
