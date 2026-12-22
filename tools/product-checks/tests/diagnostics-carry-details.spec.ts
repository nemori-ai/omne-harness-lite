import { describe, expect, it } from 'vitest'
import { createDiagnosticsCarryDetails } from '../src/rules/diagnostics-carry-details.ts'

const KIND_ONLY =
  "  return { kind: 'unavailable', diagnostic: `the session answered ${read.failure.kind}` }"
const CALL_KIND_ONLY =
  '    return unavailable(`the Session snapshot cannot be read (${failure.kind})`)'
const CARRIED = '  return unavailable(`the session answered ${failureWords(read.failure)}`)'

describe('a diagnostic made of a failure kind alone', () => {
  it('is reported where it is new, in a diagnostic field and in unavailable(…), line by line', () => {
    const rule = createDiagnosticsCarryDetails({})
    const text = ['const a = 1', KIND_ONLY, CALL_KIND_ONLY, CARRIED].join('\n')
    expect(rule.check([{ path: 'packages/x/x/src/a.ts', text }])).toEqual([
      expect.objectContaining({ rule: 'diagnostics-carry-details', line: 2 }),
      expect.objectContaining({ rule: 'diagnostics-carry-details', line: 3 }),
    ])
  })

  it('passes what the baseline holds, and asks to tighten it once some are gone', () => {
    const rule = createDiagnosticsCarryDetails({ 'packages/x/x/src/a.ts': 2 })
    expect(
      rule.check([{ path: 'packages/x/x/src/a.ts', text: [KIND_ONLY, CALL_KIND_ONLY].join('\n') }]),
    ).toEqual([])
    expect(rule.check([{ path: 'packages/x/x/src/a.ts', text: KIND_ONLY }])).toEqual([
      expect.objectContaining({ line: 1, message: expect.stringContaining('基线过宽') }),
    ])
  })

  it('leaves alone a kind used as a code, a comment and a test', () => {
    const rule = createDiagnosticsCarryDetails({})
    const code =
      '  return refused(`session-${answer.failure.kind}`)\n  // diagnostic: `x ${failure.kind}`'
    expect(rule.check([{ path: 'packages/x/x/src/a.ts', text: code }])).toEqual([])
    expect(rule.check([{ path: 'packages/x/x/tests/a.spec.ts', text: KIND_ONLY }])).toEqual([])
  })
})
