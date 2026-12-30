import { describe, expect, it } from 'vitest'
import { createCommitAnswerToldApart } from '../src/rules/commit-answer-told-apart.ts'

const path = 'goal/goal-local/src/storage/store.ts'
const written = (rest: string) => `
async function commit(options, request) {
  const result = await options.storage.commit(request)
${rest}
}
`
const reported = (text: string, known: Readonly<Record<string, number>> = {}, at = path) =>
  createCommitAnswerToldApart(known).check([{ path: at, text }])

// As the members that arrived in November had it: unknown was told, a refusal was not.
const AS_IT_WAS = written(`  if (result.kind === 'unknown') return { kind: 'unknown' }
  if (result.kind !== 'committed') return { kind: 'rolled-back' }
  return { kind: 'committed', value: result.responses[0].reply.response }`)

describe('what a storage commit answered', () => {
  it('is reported where it is only asked whether it stood', () => {
    expect(reported(AS_IT_WAS)).toEqual([
      expect.objectContaining({ rule: 'commit-answer-told-apart', path, line: 5 }),
    ])
    expect(reported(written("  return result.kind === 'committed'"))).toHaveLength(1)
    const direct = "const stood = async s => (await s.storage.commit({})).kind === 'committed'\n"
    expect(reported(direct)).toHaveLength(1)
  })

  it.each([
    [
      'handed to the translation',
      `  const answer = soleReply(result)
  return answer.kind === 'replied' ? answer.response : undefined`,
    ],
    [
      'handed on after a look',
      `  if (result.kind === 'committed') noted()
  return ledgerAnswer(result)`,
    ],
    [
      'switched on',
      `  switch (result.kind) { case 'committed': return 1 }
  return result.kind === 'committed'`,
    ],
    [
      'asked whether it was refused',
      `  if (result.kind === 'rejected_before_accept') return refused(result.reason)
  if (result.kind !== 'committed') throw new Error('unknown')`,
    ],
  ])('is left alone where it is %s', (_how, rest) => {
    expect(reported(written(rest))).toEqual([])
  })

  it('leaves alone an answer of a domain, a test and a testing entry', () => {
    const domain = `
async function f(store) {
  const answer = await store.commit({})
  return answer.kind === 'committed'
}`
    expect(reported(domain)).toEqual([])
    expect(reported(AS_IT_WAS, {}, 'goal/goal-local/tests/a.spec.ts')).toEqual([])
    expect(reported(AS_IT_WAS, {}, 'storage/sql-contract/src/testing/conformance.ts')).toEqual([])
  })

  it('passes what the baseline holds, and asks to tighten it once some are gone', () => {
    expect(reported(AS_IT_WAS, { [path]: 1 })).toEqual([])
    expect(reported(written('  return soleReply(result)'), { [path]: 1 })).toEqual([
      expect.objectContaining({ line: 1, message: expect.stringContaining('基线过宽') }),
    ])
  })
})
