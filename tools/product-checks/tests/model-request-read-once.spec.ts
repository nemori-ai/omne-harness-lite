import { expect, test } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { RAW_REQUEST_READERS } from '../src/rules/model-request-read-once.baseline.ts'
import { modelRequestReadOnce } from '../src/rules/model-request-read-once.ts'

const listed = Object.keys(RAW_REQUEST_READERS).map(path => ({ path, text: 'request.rawBody\n' }))
const check = (path: string, text: string) =>
  modelRequestReadOnce.check([...listed, { path, text }])

test('runs over the repository', () => expect(REPOSITORY_RULES).toContain(modelRequestReadOnce))

test.each([
  ['apps/harness-server/tests/rows/a.spec.ts', 'const sent = JSON.parse(request.rawBody)'],
  ['apps/harness-server/acceptance/a.acceptance.ts', 'script: ({ rawBody }) => answer(rawBody)'],
  ['apps/desktop/demo/a.mjs', 'const chat = chatRequestOf(path, raw)'],
])('reports a test that reads the bytes itself: %s', (path, line) =>
  expect(check(path, `\n${line}\n`)).toEqual([
    expect.objectContaining({ rule: 'model-request-read-once', path, line: 2 }),
  ]),
)

test.each([
  ['apps/harness-server/tests/rows/a.spec.ts', 'request.asked.mentions("rawBody")'],
  ['apps/harness-server/src/lab/model-gateway/gateway.ts', 'const rawBody = text'],
])('lets a test ask the conversation, and the gateway read the bytes: %s', (path, line) =>
  expect(check(path, line)).toEqual([]),
)

test('reports a listed file that no longer reads the bytes', () => {
  const [gone] = listed
  if (gone === undefined) return
  expect(modelRequestReadOnce.check(listed.slice(1))).toEqual([
    expect.objectContaining({ message: expect.stringContaining(gone.path) }),
  ])
})
