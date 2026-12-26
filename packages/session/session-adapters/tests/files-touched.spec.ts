import { expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import { memoryAccess, operationId } from '@omne-harness/session-contract/testing'
import type { ToolInvocationRef, ToolResultVersion } from '@omne-harness/tool-contract'
import {
  createFilesTouched,
  sessionFileTouches,
  type FilesTouchedInput,
} from '../src/files-touched.ts'

type Receive = NonNullable<ReturnType<FilesTouchedInput<string>['receive']>>
const { tenant } = memoryAccess('tester')
const given = (result: string) => ({
  principal: 'work',
  tenant,
  reference: 'call-child' as ToolInvocationRef,
  result: result as ToolResultVersion,
  touches: {
    instances: [
      {
        workspace: 'wsp_1',
        instance: 'wsi_1',
        files: [
          { kind: 'read', atMs: 5, path: 'a', version: null, stamp: null },
          { kind: 'removed', atMs: 6, path: 'b', isDirectory: false, before: null },
        ],
      },
      {
        workspace: 'wsp_1',
        instance: 'wsi_2',
        files: [{ kind: 'read', atMs: 7, path: 'a', version: null, stamp: null }],
      },
    ],
    isWhole: true,
  } as const,
})

function world(over: Partial<FilesTouchedInput<string>> = {}) {
  const received: Parameters<Receive>[0][] = []
  const warned: string[] = []
  const answers: Awaited<ReturnType<Receive>>[] = []
  const tell = createFilesTouched<string>({
    sessionOf: () => 'session-1' as SessionId,
    receive: () => async input => {
      received.push(input)
      return answers.shift() ?? succeed({} as never)
    },
    warn: line => void warned.push(line),
    ...over,
  })
  return { tell, received, warned, answers }
}

it('gives the session one fact of all instances for each version of the result, the same when it is told again', async () => {
  const w = world()
  expect(await w.tell(given('result-1'))).toBe(true)
  expect(await w.tell(given('result-1'))).toBe(true)
  expect(await w.tell(given('result-2'))).toBe(true)
  expect(w.received[0]).toMatchObject({
    principal: 'work',
    session: 'session-1',
    fact: {
      kind: 'files-touched',
      producer: { kind: 'tool', call: 'call-child' },
      fileTouches: [
        {
          workspace: 'wsp_1',
          instance: 'wsi_1',
          files: [
            { kind: 'seen', atMs: 5, path: 'a' },
            { kind: 'gone', atMs: 6, path: 'b' },
          ],
        },
        { instance: 'wsi_2', files: [{ kind: 'seen', atMs: 7, path: 'a' }] },
      ],
    },
  })
  const [first, again, later] = w.received.map(({ operation }) => operation)
  expect(again).toBe(first)
  expect(later).not.toBe(first)
})

it.each([
  { kind: 'unavailable', owner: 'store', diagnostic: 'elsewhere' },
  { kind: 'commit-unknown', operation: operationId('op') },
] as const)('is not settled while the session answers $kind', async failure => {
  const w = world()
  w.answers.push(fail(failure))
  expect(await w.tell(given('result-1'))).toBe(false)
  expect(w.warned).toEqual([])
  expect(await w.tell(given('result-1'))).toBe(true)
})

it('is not settled while there is no session service', async () => {
  expect(await world({ receive: () => undefined }).tell(given('result-1'))).toBe(false)
})

it('is settled where no session will take it, saying so, and where it tells of no file', async () => {
  const gone = world()
  gone.answers.push(fail({ kind: 'denied', action: 'receive' }))
  expect(await gone.tell(given('result-1'))).toBe(true)
  expect(gone.warned).toHaveLength(1)
  const empty = world()
  const touches = { instances: [], isWhole: false }
  expect(await empty.tell({ ...given('result-1'), touches })).toBe(true)
  expect(empty.received).toEqual([])
  const none = world({ sessionOf: () => undefined })
  expect(await none.tell(given('result-1'))).toBe(true)
  expect(none.received).toEqual([])
})

it('knows the version of a file it wrote only when all that is in it was shown to it', () => {
  const version = `sha256:${'a'.repeat(64)}` as const
  const written = {
    kind: 'written',
    atMs: 1,
    before: null,
    version,
    stamp: null,
    lines: null,
  } as const
  const files = [
    { ...written, path: 'whole' },
    { ...written, path: 'part', isPartlySeen: true },
  ] as const
  const place = { workspace: 'wsp_1', instance: 'wsi_1' }
  const [touches] = sessionFileTouches({ instances: [{ ...place, files }], isWhole: true })
  expect(touches?.files).toMatchObject([
    { path: 'whole', version },
    { path: 'part', version: null },
  ])
})
