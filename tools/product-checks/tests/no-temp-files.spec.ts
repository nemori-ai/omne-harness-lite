import { expect, test } from 'vitest'
import { noTempFiles } from '../src/rules/no-temp-files.ts'

const reported = (path: string, text = '') => noTempFiles.check([{ path, text }])

test('a file named after the process that left it is reported, empty or not', () => {
  const path = 'packages/dispatch/dispatch-local/_tmp_23489_27b04358'
  expect(reported(path)).toEqual([
    expect.objectContaining({ rule: 'no-temp-files', path, line: 1 }),
  ])
  expect(reported('_tmp_1_a', 'left')).toHaveLength(1)
})

test.each([
  'packages/a/b/tests/_tmp_.spec.ts',
  'packages/a/b/_tmp_23489_27b04358/kept.ts',
  'packages/a/b/src/msg_tmp_1_a',
  'docs/_tmp_notes',
])('%s is left alone', path => expect(reported(path)).toEqual([]))
