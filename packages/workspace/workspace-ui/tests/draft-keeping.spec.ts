import type { WorkspaceRecordedChangeBody } from '@omne-harness/workspace-protocol'
import { describe, expect, it } from 'vitest'
import { DraftKeeping } from '../src/model/draft-keeping.ts'
import { fileOf, identityOf } from '../src/model/file-identity.ts'
import { FileMarks } from '../src/model/file-marks.ts'
import type { FileAt, FileReads } from '../src/model/file-reads.ts'
import { FileSeeking } from '../src/model/file-seeking.ts'
import { FileTrails } from '../src/model/file-trails.ts'
import { settle, tenant } from './fixtures/fake-files.ts'

const AT = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
type Recorded = WorkspaceRecordedChangeBody['files'][number]

/** A disk of files by their marks, the record of what the service did there, and a draft of each file, by its name. */
async function world(...files: readonly string[]) {
  const disk = new Map(files.map(file => [file, `mark of ${file}`]))
  const drafts = new Map(files.map(file => [identityOf({ at: AT, path: file }), file]))
  const listeners = new Set<() => void>()
  let who: typeof tenant | undefined = tenant
  const unheard: Recorded[] = []
  let position = 0
  const trails = new FileTrails(async () => {
    const told = unheard.splice(0)
    position += 1
    if (told.length > 0)
      trails.recorded(AT, [{ position, by: { kind: 'person' }, files: told }], false)
  })
  const reads: Pick<FileReads, 'look' | 'seek'> = {
    async look({ path }: FileAt) {
      const mark = disk.get(path)
      return mark === undefined
        ? { kind: 'gone' }
        : { kind: 'read', value: { kind: 'file', bytes: 1, modifiedMs: 1, ignored: false, mark } }
    },
    async seek(_file, mark) {
      const [path = null] = [...disk].find(([, each]) => each === mark) ?? []
      return { kind: 'read', value: { path, isWhole: true } }
    },
  }
  const keeping = new DraftKeeping({
    drafts: {
      read: () => new Map(drafts),
      watch(listener: () => void) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      async relocate(from: string, to: string) {
        const draft = drafts.get(from)
        if (draft === undefined || drafts.has(to)) return
        drafts.delete(from)
        drafts.set(to, draft)
        for (const listener of listeners) listener()
      },
    } as never,
    trails,
    reads,
    marks: new FileMarks(),
    seeking: new FileSeeking(reads, trails),
    tenant: () => who,
  })
  keeping.start()
  const lists = async () => {
    await keeping.readThrough({ at: AT, path: '.', names: [...disk.keys()] } as never)
    await keeping.settle()
    await settle()
  }
  await lists()
  const types = (path: string) => {
    drafts.set(identityOf({ at: AT, path }), `typed at ${path}`)
    for (const listener of listeners) listener()
  }
  return {
    lists,
    types,
    opens: (path: string) => keeping.opened(identityOf({ at: AT, path })),
    signs(isIn: boolean) {
      who = isIn ? tenant : undefined
      for (const listener of listeners) listener()
    },
    hears: async () => {
      await trails.readOn(AT)
      await keeping.settle()
    },
    moves(from: string, to: string) {
      disk.set(to, disk.get(from)!)
      disk.delete(from)
      unheard.push({ kind: 'moved', from, path: to })
    },
    writes(path: string) {
      disk.set(path, `${disk.get(path)!}, written`)
      unheard.push({ kind: 'written', path, version: null })
    },
    vanishes: (path: string) => void disk.delete(path),
    makes: (path: string) => void disk.set(path, 'mark of another'),
    where: () =>
      [...drafts]
        .map(([identity, file]) => {
          const { path, apart } = fileOf(identity)!
          return `${file} at ${path}${apart === null ? '' : ' (apart)'}`
        })
        .toSorted(),
  }
}

it('a draft that went where another file had been does not follow that one', async () => {
  const { moves, writes, hears, vanishes, lists, where } = await world('a', 'b')
  moves('a', 'c')
  moves('b', 'a')
  writes('a')
  await hears()
  vanishes('a')
  await lists()
  expect(where()).toEqual(['a at c', 'b at a'])
})

it('a draft is not taken for another file that is seen where its own was, before the record is read', async () => {
  const { moves, writes, hears, makes, lists, where } = await world('a')
  writes('a')
  await hears()
  moves('a', 'c')
  makes('a')
  await lists()
  expect(where()).toEqual(['a at c'])
})

describe('what is typed in a file that had been given its name while it was open', () => {
  async function renamed() {
    const here = await world()
    here.makes('old')
    here.moves('old', 'new')
    await here.hears()
    return here
  }

  it('stays with it, though it is put away only once its tab is closed', async () => {
    const { opens, types, lists, where } = await renamed()
    opens('new')()
    types('new')
    await lists()
    expect(where()).toEqual(['typed at new at new'])
  })

  it('goes where that file went between', async () => {
    const { opens, types, moves, hears, lists, where } = await renamed()
    opens('new')()
    moves('new', 'newer')
    types('new')
    await hears()
    await lists()
    expect(where()).toEqual(['typed at new at newer'])
  })

  it('stays with it, though nobody was signed in for a while as it was closed', async () => {
    const { opens, types, signs, lists, where } = await renamed()
    const close = opens('new')
    types('new')
    signs(false)
    close()
    signs(true)
    await lists()
    expect(where()).toEqual(['typed at new at new'])
  })
})
