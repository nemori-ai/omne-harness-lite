import { judgeFileComparison } from '@omne-harness/tool-contract/provider'
import { expect, it } from 'vitest'

const FOUND = { changed: [], followed: [], notices: [], unknown: [] }

it.each<[unknown, boolean]>([
  [{ kind: 'same' }, true],
  [{ kind: 'within', ...FOUND }, true],
  [{ kind: 'within', ...FOUND, changed: [1] }, false],
  [{ kind: 'beyond', ...FOUND, beyond: [] }, false],
  [{ kind: 'beyond', ...FOUND, beyond: [{ at: 'x', says: 'y' }] }, false],
  [{ kind: 'beyond', beyond: [{ at: 'x', says: 'y', mayBeMeant: true }] }, false],
  [{ kind: 'beyond', ...FOUND, beyond: [{ at: 'x', says: 'y', mayBeMeant: true }] }, true],
  [{ kind: 'beyond', ...FOUND, beyond: [{ at: 1, says: 'y', mayBeMeant: true }] }, false],
  [{ kind: 'beyond', ...FOUND, beyond: [{ at: 'x', says: 1, mayBeMeant: true }] }, false],
  [{ kind: 'beyond', ...FOUND, beyond: [null] }, false],
  [{ kind: 'beyond', ...FOUND, beyond: 'x' }, false],
  [{ kind: 'within', ...FOUND, followed: 'x' }, false],
  [{ kind: 'within', ...FOUND, unknown: undefined }, false],
  [{ kind: 'broken' }, false],
  [{ kind: 'broken', faults: [] }, true],
  [{ kind: 'new', created: '2027' }, true],
  [{ kind: 'needs-base', because: 'x' }, true],
  [{ kind: 'not-compared' }, false],
  [{ kind: 1 }, false],
  [undefined, false],
  [{ kind: 'new', created: 7 }, false],
  [{ kind: 'new' }, true],
  [{ kind: 'needs-base' }, false],
  [{ kind: 'not-compared', why: 'x' }, true],
  [{ kind: 'toString' }, false],
  [null, false],
  ['same', false],
])('takes %j for an answer: %s', (answer, isOne) => {
  expect(judgeFileComparison(answer) !== undefined).toBe(isOne)
})
