import type { WorkspaceRecordedChangeBody } from '@omne-harness/workspace-protocol'
import fc from 'fast-check'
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
  const looks: string[] = []
  const spellings = new Map<string, string>()
  let position = 0
  const trails = new FileTrails(async () => {
    const told = unheard.splice(0)
    position += 1
    if (told.length > 0)
      trails.recorded(AT, [{ position, by: { kind: 'person' }, files: told }], false)
  })
  const reads: Pick<FileReads, 'look' | 'seek'> = {
    async look({ path }: FileAt) {
      looks.push(path)
      const mark = disk.get(path)
      const spelled = spellings.get(path)
      const as = spelled === undefined ? {} : { spelled }
      return mark === undefined
        ? { kind: 'gone' }
        : {
            kind: 'read',
            value: { kind: 'file', bytes: 1, modifiedMs: 1, ignored: false, mark, ...as },
          }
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
    comesTo: (path: string) => keeping.catchUp({ at: AT, path }),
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
    slips(from: string, to: string) {
      disk.set(to, disk.get(from)!)
      disk.delete(from)
    },
    has: (path: string) => disk.has(path),
    looked: () => looks.splice(0),
    spells: (path: string, as: string) => void spellings.set(path, as),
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

it('a listing looks for what is missing once, and at nothing it knows', async () => {
  const { vanishes, lists, looked, where } = await world('a', 'b')
  looked()
  await lists()
  expect(looked()).toEqual([])
  vanishes('a')
  await lists()
  expect(looked()).toContain('a')
  await lists()
  expect(looked()).toEqual([])
  expect(where()).toEqual(['a at a', 'b at b'])
})

it('a draft goes by the name as the file has it, where that is written another way', async () => {
  const { spells, comesTo, where } = await world('a')
  spells('a', 'A')
  expect(await comesTo('a')).toMatchObject({ path: 'A' })
  expect(where()).toEqual(['a at A'])
})

it('what comes back where a missing file had been is not taken for it', async () => {
  const { vanishes, lists, makes, where } = await world('a')
  vanishes('a')
  await lists()
  makes('a')
  await lists()
  expect(where()).toEqual(['a at a (apart)'])
})

it('a draft goes on to where others took its file after the record, before anybody comes to it', async () => {
  const { moves, slips, makes, hears, where } = await world('a')
  moves('a', 'c')
  slips('c', 'd')
  makes('c')
  await hears()
  expect(where()).toEqual(['a at d'])
})

it('two drafts whose files change names are both left, one of them set apart to make room', async () => {
  const { moves, hears, lists, where } = await world('a', 'b')
  moves('a', 'c')
  moves('b', 'a')
  moves('c', 'b')
  await hears()
  await lists()
  expect(where()).toEqual(['a at b (apart)', 'b at a'])
})

it('a file written anew in its place is its own from then on, wherever that goes', async () => {
  const { vanishes, makes, comesTo, slips, lists, where } = await world('a')
  vanishes('a')
  makes('a')
  await comesTo('a')
  slips('a', 'd')
  await lists()
  expect(where()).toEqual(['a at d'])
})

it('where nothing is known of its file yet, the record is asked before what stands there is taken for it', async () => {
  const { makes, types, moves, lists, where } = await world()
  makes('a')
  types('a')
  moves('a', 'c')
  makes('a')
  await lists()
  expect(where()).toEqual(['typed at a at c'])
})

it('whoever comes to a file without a draft has nothing looked at for that', async () => {
  const { makes, comesTo, looked } = await world('a')
  makes('b')
  looked()
  expect(await comesTo('b')).toMatchObject({ path: 'b' })
  expect(looked()).toEqual([])
})

it.each([
  [199, 'typed at new at new'],
  [200, 'typed at new at new (apart)'],
])('after %d others were closed, what is typed late in one is at: %s', async (others, at) => {
  const { makes, moves, hears, opens, types, lists, where } = await world()
  makes('old')
  moves('old', 'new')
  await hears()
  opens('new')()
  for (let other = 0; other < others; other += 1) opens(`other ${other}`)()
  types('new')
  await lists()
  expect(where()).toEqual([at])
})

describe('files that move, are written, go and are replaced, by the service or by others, in any order', () => {
  const PATHS = ['a', 'b', 'c', 'd']
  const path = fc.constantFrom(...PATHS)
  const step = fc.oneof(
    fc.record({ do: fc.constantFrom('moves', 'slips'), from: path, to: path }),
    fc.record({ do: fc.constantFrom('writes', 'vanishes', 'makes'), from: path, to: path }),
    fc.record({ do: fc.constantFrom('hears', 'lists'), from: path, to: path }),
  )

  it('whoever comes to a file finds its own draft there, and no other', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 9 }), async steps => {
        const here = await world('a', 'b')
        // Where the file of each draft is. One that nobody could tell again by its name or its mark is taken out.
        const own = new Map([
          ['a', 'a'],
          ['b', 'b'],
        ])
        const gone = new Set<string>()
        const slipped = new Set<string>()
        const unseen = new Set<string>()
        let isHeard = true
        const touched = new Set<string>()
        const at = (path: string) =>
          [...own].find(([each, where]) => where === path && !gone.has(each))?.[0]
        const standsIn = (path: string) => {
          for (const each of gone) if (own.get(each) === path) own.delete(each)
        }
        for (const { do: act, from, to } of steps) {
          const draft = at(from)
          if (draft !== undefined) touched.add(draft)
          if (act === 'hears') {
            await here.hears()
            isHeard = true
          } else if (act === 'lists') {
            await here.lists()
            if (isHeard) unseen.clear()
          } else if (act === 'makes') {
            if (here.has(from)) continue
            here.makes(from)
            standsIn(from)
          } else if (!here.has(from)) continue
          else if (act === 'writes') {
            if (slipped.size > 0) continue
            here.writes(from)
            isHeard = false
            if (draft !== undefined) unseen.add(draft)
          } else if (act === 'vanishes') {
            here.vanishes(from)
            if (draft === undefined) continue
            if (slipped.has(draft)) own.delete(draft)
            else gone.add(draft)
          } else if (!here.has(to)) {
            if (act === 'slips' && draft !== undefined && unseen.has(draft)) continue
            here[act](from, to)
            if (act === 'slips') standsIn(to)
            else isHeard = false
            if (draft !== undefined) own.set(draft, to)
            if (draft !== undefined && act === 'slips') slipped.add(draft)
          }
        }
        await here.hears()
        await here.lists()
        for (const path of PATHS) if (here.has(path)) await here.comesTo(path)
        for (const line of here.where()) {
          const [draft, , path] = line.split(' ') as [string, string, string]
          const where = own.get(draft)
          // Where two of them change places, one is set apart to make room.
          if (line.endsWith('(apart)'))
            expect(
              touched.size > 1 || gone.has(draft) || slipped.has(draft) || !own.has(draft),
            ).toBe(true)
          else if (where !== undefined) expect(path, here.where().join(', ')).toBe(where)
        }
      }),
      { numRuns: 500 },
    )
  })
})
