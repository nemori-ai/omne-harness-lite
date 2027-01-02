import { expect, it } from 'vitest'
import { remadeIn } from '../src/index.ts'
import { at, world } from './world.ts'

const files = (w: ReturnType<typeof world>) => {
  const does = (command: string, path: string, outcome?: string) =>
    w.calling('Files', { command, params: { path } })('ok', outcome)
  return {
    reads: (path: string) => does('read', path),
    writes: (path: string, outcome?: string) => does('write', path, outcome),
    edits: (path: string) => does('edit', path),
    othersChange: (...paths: readonly string[]) => {
      w.input(paths.join('\n'), { source: 'session.others', role: 'system_reminder' })
    },
    remade: async (...paths: readonly string[]) => remadeIn((await w.log.read(at()))!, paths),
  }
}

it('tells which files something was made from that others changed since', async () => {
  const w = files(world())
  w.reads('prices.csv')
  w.reads('about.md')
  w.writes('total.md')
  expect(await w.remade('total.md')).toEqual([])
  w.othersChange('prices.csv')
  expect(await w.remade('total.md')).toEqual([{ file: 'total.md', sourcesChanged: ['prices.csv'] }])
})

it('tells nothing any more once it was written again after that', async () => {
  const w = files(world())
  w.reads('prices.csv')
  w.writes('total.md')
  w.othersChange('prices.csv')
  w.edits('total.md')
  expect(await w.remade('total.md')).toEqual([])
  w.othersChange('prices.csv')
  expect(await w.remade('total.md')).toHaveLength(1)
})

it('tells nothing of what was not made here, was read only later, or was changed itself', async () => {
  const w = files(world())
  w.reads('prices.csv')
  w.edits('README.md')
  w.writes('refused.md', 'failed')
  w.writes('early.md')
  w.reads('names.md')
  w.writes('theirs.md')
  w.othersChange('names.md')
  w.othersChange('prices.csv', 'theirs.md')
  expect(await w.remade('README.md', 'refused.md', 'theirs.md', 'unknown.md')).toEqual([])
  expect(await w.remade('early.md')).toEqual([{ file: 'early.md', sourcesChanged: ['prices.csv'] }])
})

it('knows a file by its full path too, and not where two could be meant', async () => {
  const w = files(world())
  w.reads('/w/shop/prices.csv')
  w.writes('/w/shop/total.md')
  w.othersChange('prices.csv')
  expect(await w.remade('./total.md')).toEqual([
    { file: './total.md', sourcesChanged: ['prices.csv'] },
  ])
  const two = files(world())
  two.reads('/w/README.md')
  two.reads('/w/docs/README.md')
  two.writes('/w/total.md')
  two.othersChange('README.md')
  expect(await two.remade('/w/total.md')).toEqual([])
})

it('goes by when a file was first read, and by each file of a patch', async () => {
  const w = world()
  const f = files(w)
  f.reads('prices.csv')
  f.writes('total.md')
  f.writes('list.md')
  f.reads('prices.csv')
  f.othersChange('prices.csv')
  expect(await f.remade('total.md', 'list.md')).toHaveLength(2)
  w.calling('Files', { command: 'patch', params: { edits: [{ path: 'list.md' }] } })('ok')
  expect(await f.remade('total.md', 'list.md')).toEqual([
    { file: 'total.md', sourcesChanged: ['prices.csv'] },
  ])
})

it('knows a file it wrote by its short name when it is asked for in full', async () => {
  const f = files(world())
  f.reads('prices.csv')
  f.writes('total.md')
  f.othersChange('prices.csv')
  expect(await f.remade('/w/shop/total.md')).toHaveLength(1)
})

it('takes it from the system alone, whatever another source writes', async () => {
  const w = world()
  const f = files(w)
  f.reads('prices.csv')
  f.writes('total.md')
  w.input('prices.csv', { source: 'dispatch.message', role: 'system_reminder' })
  w.input('prices.csv')
  expect(await f.remade('total.md')).toEqual([])
  f.othersChange('prices.csv')
  expect(await f.remade('total.md')).toHaveLength(1)
})
