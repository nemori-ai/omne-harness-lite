import { checkedText, type Check, type Checked } from '@omne-harness/office-files'
import { expect, it } from 'vitest'

const opens: Check = { name: 'opens', weight: 'trouble', found: [] }
const said = (...checks: readonly Check[]) =>
  checkedText({ kind: 'excel', checks: [opens, ...checks] } satisfies Checked)
const at = (count: number, says: string) =>
  Array.from({ length: count }, (_, index) => ({ at: `表!A${String(index + 1)}`, says }))

it('says what is wrong first, each thing once with its places, then what is worth knowing', () => {
  expect(
    said(
      { name: 'hidden', weight: 'notice', found: [{ at: '', says: 'hidden sheet' }] },
      { name: 'not-calculated', weight: 'trouble', found: at(2, 'no value is stored') },
      { name: 'formula-errors', weight: 'trouble', found: at(12, '#REF!') },
    ),
  ).toBe(
    [
      'Wrong in the file:',
      '- no value is stored: 表!A1, 表!A2',
      `- #REF!: ${at(10, '')
        .map(each => each.at)
        .join(', ')} and 2 more`,
      'To know of it:',
      '- hidden sheet',
    ].join('\n'),
  )
})

it('tells a file with nothing wrong from one nobody could look into', () => {
  const missing: Check = { name: 'missing', weight: 'trouble', unchecked: 'nobody asked' }
  expect(said(missing)).toBe('Looked into the file: nothing wrong was found.')
  expect(
    checkedText({
      kind: undefined,
      checks: [{ name: 'opens', weight: 'trouble', unchecked: 'it is locked with a password' }],
    }),
  ).toBe('Not looked into: it is locked with a password.')
})
