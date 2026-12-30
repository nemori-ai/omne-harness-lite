import { expect, it } from 'vitest'
import { watchDirectory, MOVES_KNOWN } from '../src/model/convention-watch.ts'
import { FileTrails } from '../src/model/file-trails.ts'
import type { FileWatchListener } from '../src/model/file-watch.ts'
import { tenant } from './fixtures/fake-files.ts'

const AT = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }

it('tells a move once whether it is heard or recorded, and keeps only so many of them in mind', () => {
  let heard: FileWatchListener['heard'] = () => undefined
  const steps: object[] = []
  const listeners = new Set<() => void>()
  const trails = {
    count: () => steps.length,
    since: (_at: unknown, count: number) => steps.slice(count),
    subscribe: (listener: () => void) => (listeners.add(listener), () => undefined),
  } as unknown as FileTrails
  const moves: string[] = []
  watchDirectory(
    {
      watch: (_at, given) => ((heard = given.heard), () => undefined),
      trails,
      settled: async () => undefined,
    },
    AT,
    '.',
    {
      changed: () => undefined,
      moved: from => void moves.push(from),
    },
  )
  const move = (at: number) => ({ from: `a${String(at)}`, to: `b${String(at)}` })
  const record = (at: number) => {
    steps.push({ kind: 'moved', ...move(at), name: '', isPast: false })
    for (const each of listeners) each()
  }
  for (let at = 0; at <= MOVES_KNOWN; at += 1) heard({ files: [], moved: [move(at)] } as never)
  expect(moves).toHaveLength(MOVES_KNOWN + 1)
  record(MOVES_KNOWN)
  expect(moves).toHaveLength(MOVES_KNOWN + 1)
  record(1)
  expect(moves).toHaveLength(MOVES_KNOWN + 1)
  record(0)
  expect(moves).toHaveLength(MOVES_KNOWN + 2)
})
