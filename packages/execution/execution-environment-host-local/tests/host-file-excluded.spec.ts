import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  originRef,
  type ExcludedRoot,
  type FacilityResult,
  type FileRequest,
  type FileSearchPattern,
  type FilesScope,
  type FileSystemFacility,
  type ObjectToken,
} from '@omne-harness/execution-environment-contract'
import { hostObjectToken as token } from '@omne-harness/execution-environment-host-local'
import {
  canonicalHostPath,
  excludedObjects,
  excludedOnHost,
  withoutExcludedRoots,
} from '../src/excluded-paths.ts'
import { createHostFilesEngine } from '../src/host-files.ts'

const bases: string[] = []

beforeEach(({ skip }) => {
  skip(process.platform !== 'linux' && process.platform !== 'darwin')
})

afterEach(async () => {
  await Promise.all(bases.splice(0).map(base => rm(base, { recursive: true, force: true })))
})

const tenant = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_0123456789abcdefghjkmnpqrs',
      account: 'acc_0123456789abcdefghjkmnpqrs',
    }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
})()

const text = (value: string) => new TextEncoder().encode(value)
const common = {
  access: { principal: 'subject-a', tenant },
  origin: originRef('call-1'),
  binding: { kind: 'host_machine' },
} as const
const request = (
  path: string,
  named: ObjectToken | null,
  requestId: string,
): FileRequest<string> => ({ requestId, ...common, path, named })

type Files = FileSystemFacility<unknown>
type Place = Readonly<{ dir: string; file: string }>
type Operation = (f: Files, from: Place, to: Place) => Promise<FacilityResult<unknown>>

async function place(dir: string): Promise<Place> {
  await mkdir(join(dir, 'sub'), { recursive: true })
  await writeFile(join(dir, 'file.txt'), 'bytes')
  await writeFile(join(dir, 'sub', 'inner.txt'), 'inner')
  return { dir, file: join(dir, 'file.txt') }
}

/** `work` holds `ref`, which holds `draft`; `away` lies beside `work`. */
async function world(
  scopeOf: (at: Readonly<Record<'work' | 'ref' | 'draft', string>>) => FilesScope,
) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'omne-exec-excluded-')))
  bases.push(base)
  const work = await place(join(base, 'work'))
  const ref = await place(join(work.dir, 'ref'))
  const draft = await place(join(ref.dir, 'draft'))
  const away = await place(join(base, 'away'))
  const state = join(base, 'state')
  await mkdir(state)
  const scope = scopeOf({ work: work.dir, ref: ref.dir, draft: draft.dir })
  const engine = createHostFilesEngine({ scope, stateDirectory: state })
  return { base, work, ref, draft, away, files: engine.facilityFor('excluded') }
}

const nested = (root: string): ExcludedRoot => ({ root, below: 'deepest' })
const whole = (root: string): ExcludedRoot => ({ root, below: 'all' })

const reads: Readonly<Record<string, Operation>> = {
  read: async (f, from) => f.read(request(from.file, await token(from.file), 'read')),
  stat: async (f, from) => f.stat(request(from.file, await token(from.file), 'stat')),
  list: async (f, from) => f.list(request(from.dir, await token(from.dir), 'list')),
  search: async (f, from) =>
    f.search({
      ...request(join(from.dir, 'sub'), await token(join(from.dir, 'sub')), 'search'),
      pattern: { by: 'text', text: 'inner' },
      recursive: true,
    }),
}

const batch = async (requestId: string, paths: readonly (readonly [string, string])[]) => ({
  requestId,
  ...common,
  entries: await Promise.all(
    paths.map(async ([dir, name]) => ({
      path: join(dir, name),
      named: await token(dir),
      bytes: text(requestId),
      expectedVersion: null,
    })),
  ),
})

const writes: Readonly<Record<string, Operation>> = {
  replace: async (f, from) =>
    f.write({
      ...request(from.file, await token(from.file), 'replace'),
      bytes: text('replaced'),
      mode: 'replace',
    }),
  create: async (f, from) =>
    f.write({
      ...request(join(from.dir, 'created.txt'), await token(from.dir), 'create'),
      bytes: text('created'),
      mode: 'create',
    }),
  mkdir: async (f, from) =>
    f.mkdir({ ...request(join(from.dir, 'made'), await token(from.dir), 'mkdir'), parents: false }),
  chain: async (f, from) =>
    f.mkdir({
      ...request(join(from.dir, 'x', 'y'), await token(from.dir), 'chain'),
      parents: true,
    }),
  patch: async (f, from) => f.commitBatch(await batch('patch', [[from.dir, 'patched.txt']])),
  remove: async (f, from) =>
    f.remove({ ...request(from.file, await token(from.file), 'remove'), recursive: false }),
}

const transfer = async (requestId: string, from: Place, to: Place) => ({
  ...request(from.file, await token(from.file), requestId),
  target: { path: join(to.dir, `${requestId}.txt`), named: await token(to.dir) },
  replace: false,
})
const move: Operation = async (f, from, to) => f.move(await transfer('move', from, to))
const copy: Operation = async (f, from, to) => f.copy(await transfer('copy', from, to))

const refused = (requestId: string, reason = 'notAuthorized') => ({
  kind: 'rejected',
  requestId,
  reason,
})
const done = { kind: 'done' }

async function snapshot(dir: string): Promise<string> {
  const entries = (await readdir(dir, { recursive: true })).sort()
  const files = entries.map(
    async entry => `${entry}=${await readFile(join(dir, entry), 'utf8').catch(() => '<dir>')}`,
  )
  return (await Promise.all(files)).join('\n')
}

type At = Readonly<{ work: string; ref: string; draft: string }>
const shapes: Readonly<Record<string, (at: At) => FilesScope>> = {
  'inside a writable root': at => ({ write: at.work, except: { write: [nested(at.ref)] } }),
  'with writes not limited': at => ({ except: { write: [nested(at.ref)] } }),
  'among several roots, one of them the same directory': at => ({
    write: [at.work, at.ref],
    except: { write: [nested(at.ref)] },
  }),
}

for (const [shape, scopeOf] of Object.entries(shapes))
  describe(`a root left out of the writes ${shape}`, () => {
    for (const [name, operation] of Object.entries(writes))
      it(`refuses ${name} in it and leaves no trace, and carries it out beside it`, async () => {
        const w = await world(scopeOf)
        const before = await snapshot(w.ref.dir)
        expect(await operation(w.files, w.ref, w.ref)).toEqual(refused(name))
        expect(await snapshot(w.ref.dir)).toBe(before)
        expect(await operation(w.files, w.work, w.work)).toMatchObject(done)
      })

    for (const [name, operation] of Object.entries(reads))
      it(`still carries out ${name} in it`, async () => {
        const w = await world(scopeOf)
        expect(await operation(w.files, w.ref, w.ref)).toMatchObject(done)
      })

    it('judges both ends of a move and only the target of a copy', async () => {
      const w = await world(scopeOf)
      const before = await snapshot(w.base)
      expect(await move(w.files, w.work, w.ref)).toEqual(refused('move'))
      expect(await move(w.files, w.ref, w.work)).toEqual(refused('move'))
      expect(await copy(w.files, w.work, w.ref)).toEqual(refused('copy'))
      expect(await snapshot(w.base)).toBe(before)
      expect(await copy(w.files, w.ref, w.work)).toMatchObject(done)
    })

    it('writes nothing of a batch with one entry in it', async () => {
      const w = await world(scopeOf)
      const before = await snapshot(w.base)
      const entries = [[w.work.dir, 'a.txt'] as const, [w.ref.dir, 'b.txt'] as const]
      expect(await w.files.commitBatch(await batch('mixed', entries))).toEqual(refused('mixed'))
      expect(await snapshot(w.base)).toBe(before)
    })

    it('refuses to move or remove a directory that holds it, whole', async () => {
      const w = await world(scopeOf)
      const before = await snapshot(w.work.dir)
      const outer = join(w.work.dir, 'outer')
      const inner = join(outer, 'kept')
      await mkdir(inner, { recursive: true })
      const scope = scopeOf({ work: w.work.dir, ref: inner, draft: w.draft.dir })
      const files = createHostFilesEngine({ scope }).facilityFor('outer')
      expect(
        await files.remove({
          ...request(outer, await token(outer), 'remove'),
          recursive: true,
        }),
      ).toEqual(refused('remove'))
      expect(
        await files.move({
          ...request(outer, await token(outer), 'move'),
          target: { path: join(w.work.dir, 'renamed'), named: await token(w.work.dir) },
          replace: false,
        }),
      ).toEqual(refused('move'))
      expect(await readdir(outer)).toEqual(['kept'])
      await rm(outer, { recursive: true })
      expect(await snapshot(w.work.dir)).toBe(before)
    })
  })

describe('a root allowed below a root left out', () => {
  const scopeOf = (by: (root: string) => ExcludedRoot) => (at: At) => ({
    write: [at.work, at.draft],
    except: { write: [by(at.ref)] },
  })
  for (const [name, operation] of Object.entries(writes))
    it(`gives ${name} back under an ordinary one, and not under one that takes out all below it`, async () => {
      const ordinary = await world(scopeOf(nested))
      expect(await operation(ordinary.files, ordinary.draft, ordinary.draft)).toMatchObject(done)
      expect(await operation(ordinary.files, ordinary.ref, ordinary.ref)).toEqual(refused(name))
      const source = await world(scopeOf(whole))
      expect(await operation(source.files, source.draft, source.draft)).toEqual(refused(name))
    })
})

describe('a directory named back below a root left out of writes that are not limited', () => {
  for (const [name, operation] of Object.entries(writes))
    it(`gives ${name} back in it, and not beside it below that root`, async () => {
      const w = await world(at => ({
        except: { write: [{ ...nested(at.ref), but: [at.draft] }] },
      }))
      expect(await operation(w.files, w.draft, w.draft)).toMatchObject(done)
      expect(await operation(w.files, w.ref, w.ref)).toEqual(refused(name))
    })
})

const search = async (f: Files, dir: string, pattern: FileSearchPattern) =>
  f.search({ ...request(dir, await token(dir), 'search'), pattern, recursive: true })
const INNER = { by: 'text', text: 'inner' } as const

describe('a root left out of the reads', () => {
  for (const limited of [true, false])
    for (const [name, operation] of Object.entries(reads))
      it(`refuses ${name} in it when reads are ${limited ? '' : 'not '}limited, and carries it out beside it`, async () => {
        const w = await world(at => ({
          ...(limited ? { read: at.work } : {}),
          except: { read: [whole(at.ref)] },
        }))
        expect(await operation(w.files, w.ref, w.ref)).toEqual(refused(name))
        expect(await operation(w.files, w.work, w.work)).toMatchObject(done)
      })

  it('refuses the source of a copy', async () => {
    const w = await world(at => ({ except: { read: [nested(at.ref)] } }))
    expect(await copy(w.files, w.ref, w.work)).toEqual(refused('copy'))
  })

  for (const limited of [true, false])
    describe(`when reads are ${limited ? '' : 'not '}limited`, () => {
      const scopeOf = (at: At): FilesScope => ({
        ...(limited ? { read: at.work } : {}),
        except: { read: [nested(at.ref)] },
      })

      it('a list of what holds it goes on without it, and says it is out of the scope', async () => {
        const w = await world(scopeOf)
        const listed = await w.files.list(request(w.work.dir, await token(w.work.dir), 'list'))
        expect(listed).toMatchObject({
          kind: 'done',
          value: {
            entries: [{ name: 'file.txt' }, { name: 'sub' }],
            skipped: [{ why: 'outsideScope', count: 1, first: [w.ref.dir] }],
          },
        })
      })

      it('a search of what holds it goes round it, by name and by text, and says so', async () => {
        const w = await world(scopeOf)
        for (const [pattern, path] of [
          [INNER, 'sub/inner.txt'],
          [{ by: 'name', glob: 'file.txt' }, 'file.txt'],
        ] as const) {
          const found = await search(w.files, w.work.dir, pattern)
          expect(found).toMatchObject({
            kind: 'done',
            value: {
              hits: [{ path: join(w.work.dir, path) }],
              skipped: [{ why: 'outsideScope', count: 1, first: [w.ref.dir] }],
              end: { kind: 'complete' },
            },
          })
          expect('value' in found && found.value.hits).toHaveLength(1)
        }
      })

      it('a search by text leaves out a file with a second name, which may be one in it', async () => {
        const w = await world(scopeOf)
        const twin = join(w.work.dir, 'sub', 'twin.txt')
        await link(join(w.ref.dir, 'sub', 'inner.txt'), twin)
        const sub = join(w.work.dir, 'sub')
        expect(await search(w.files, sub, INNER)).toMatchObject({
          kind: 'done',
          value: {
            hits: [{ path: join(sub, 'inner.txt') }],
            skipped: [{ why: 'shared', first: [twin] }],
          },
        })
      })
    })

  it('goes round it too from a path that does not tell where it lies', async () => {
    const w = await world(at => ({ except: { read: [nested(at.ref)] } }))
    const door = join(w.away.dir, 'door')
    await symlink(w.base, door)
    const work = join(door, 'work')
    const goneRound = { why: 'outsideScope', count: 1, first: [join(work, 'ref')] }
    const found = await search(w.files, work, INNER)
    expect(found).toMatchObject({
      kind: 'done',
      value: { hits: [{ path: join(work, 'sub', 'inner.txt') }], skipped: [goneRound] },
    })
    expect('value' in found && found.value.hits).toHaveLength(1)
    const listed = await w.files.list(request(work, await token(w.work.dir), 'list'))
    expect(listed).toMatchObject({
      kind: 'done',
      value: { entries: [{ name: 'file.txt' }, { name: 'sub' }], skipped: [goneRound] },
    })
  })
})

describe('a root left out of the reads by another name than the disk has for it', () => {
  type Named = Readonly<{ disk: readonly string[]; scope: readonly string[]; folded?: true }>
  const names: Readonly<Record<string, Named>> = {
    'another case': { disk: ['priv'], scope: ['Priv'], folded: true },
    'another Unicode form': {
      disk: ['caf\u00e9'],
      scope: ['cafe\u0301'],
      folded: true,
    },
    'a link on the way': { disk: ['real', 'secret'], scope: ['link', 'secret'] },
  }
  const ways: Readonly<Record<string, (own: string, work: string) => FilesScope>> = {
    'reads not limited': own => ({ except: { read: [whole(own)] } }),
    'reads limited to what holds it': (own, work) => ({
      read: work,
      except: { read: [nested(own)] },
    }),
  }

  for (const [name, { disk, scope, folded }] of Object.entries(names))
    for (const [way, scopeOf] of Object.entries(ways))
      it(`${name}, ${way}: a list, a search and a direct request all keep out of it, and the first two say so`, async ({
        skip,
      }) => {
        const w = await world(() => ({}))
        const secret = join(w.work.dir, ...disk)
        await place(secret)
        await symlink(join(w.work.dir, 'real'), join(w.work.dir, 'link'))
        const own = join(w.work.dir, ...scope)
        if (folded === true) {
          const same = await stat(own).catch(() => undefined)
          skip(same === undefined, 'this volume holds the two names apart')
        }
        const files = createHostFilesEngine({ scope: scopeOf(own, w.work.dir) }).facilityFor('own')
        const goneRound = { why: 'outsideScope', count: 1, first: [secret] }

        const above = dirname(secret)
        const listed = await files.list(request(above, await token(above), 'list'))
        if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
        expect(listed.value.entries.map(entry => entry.name)).not.toContain(basename(secret))
        expect(listed.value.skipped).toEqual([goneRound])

        for (const pattern of [INNER, { by: 'name', glob: 'inner.txt' }] as const) {
          const found = await search(files, w.work.dir, pattern)
          if (found.kind !== 'done') throw new Error(JSON.stringify(found))
          const inside = found.value.hits.filter(hit => hit.path.startsWith(`${secret}/`))
          expect(inside).toEqual([])
          expect(found.value.hits).not.toEqual([])
          expect(found.value.skipped).toContainEqual(goneRound)
        }
        for (const operation of Object.values(reads)) {
          const at = { dir: secret, file: join(secret, 'file.txt') }
          expect(await operation(files, at, at)).toMatchObject({ reason: 'notAuthorized' })
        }
      })
})

it('tells once of all a list goes round, by the name the scope has and by another', async () => {
  const w = await world(() => ({}))
  const [real, link] = [join(w.work.dir, 'real'), join(w.base, 'link')]
  await place(real)
  await symlink(w.work.dir, link)
  const scope: FilesScope = {
    except: { read: [nested(w.ref.dir), nested(join(link, 'real')), nested(join(w.base, 'gone'))] },
  }
  const files = createHostFilesEngine({ scope }).facilityFor('two')
  const listed = await files.list(request(w.work.dir, await token(w.work.dir), 'list'))
  expect(listed).toMatchObject({
    kind: 'done',
    value: {
      entries: [{ name: 'file.txt' }, { name: 'sub' }],
      skipped: [{ why: 'outsideScope', count: 2, first: [w.ref.dir, real] }],
    },
  })
})

describe('another way into a root left out while writes are not limited', () => {
  const open = (at: At): FilesScope => ({ except: { write: [nested(at.ref)] } })
  const create = async (f: Files, dir: string, real: string) =>
    f.write({
      ...request(join(dir, 'new.txt'), await token(real), 'create'),
      bytes: text('x'),
      mode: 'create',
    })

  it('refuses a write through a link to it, or through `..`', async () => {
    const w = await world(open)
    const door = join(w.away.dir, 'door')
    await symlink(w.ref.dir, door)
    const before = await snapshot(w.ref.dir)
    expect(await create(w.files, door, w.ref.dir)).toEqual(refused('create'))
    expect(await create(w.files, `${w.work.dir}/sub/../ref`, w.ref.dir)).toEqual(refused('create'))
    expect(
      await w.files.mkdir({
        ...request(join(door, 'x', 'y'), await token(w.ref.dir), 'mkdir'),
        parents: true,
      }),
    ).toEqual(refused('mkdir'))
    expect(await snapshot(w.ref.dir)).toBe(before)
    // The link itself is no part of it.
    expect(
      await w.files.remove({ ...request(door, await token(door), 'remove'), recursive: false }),
    ).toMatchObject(done)
  })

  it('refuses it by its real place when it was named through a link', async () => {
    const w = await world(open)
    const door = join(w.base, 'door')
    await symlink(w.ref.dir, door)
    const files = createHostFilesEngine({
      scope: { except: { write: [nested(door)] } },
    }).facilityFor('named-by-link')
    expect(await create(files, w.ref.dir, w.ref.dir)).toEqual(refused('create'))
    expect(await create(files, w.work.dir, w.work.dir)).toMatchObject(done)
  })

  it('refuses to write the bytes of a file with a second name in it', async () => {
    const w = await world(open)
    const twin = join(w.away.dir, 'twin.txt')
    await link(w.ref.file, twin)
    const twins = { dir: w.away.dir, file: twin }
    expect(await writes['replace']!(w.files, twins, twins)).toEqual(refused('replace'))
    expect(await readFile(w.ref.file, 'utf8')).toBe('bytes')
    expect(await reads['read']!(w.files, twins, twins)).toMatchObject(done)
  })
})

it('keeps out of a root left out of the reads and the writes alike', async () => {
  const w = await world(at => ({
    except: { read: [nested(at.ref)], write: [nested(at.ref)] },
  }))
  expect(await reads['read']!(w.files, w.ref, w.ref)).toEqual(refused('read'))
  expect(await writes['create']!(w.files, w.ref, w.ref)).toEqual(refused('create'))
})

it('removes a directory that holds no root left out, whole', async () => {
  const w = await world(at => ({ except: { write: [nested(at.ref)] } }))
  const sub = join(w.work.dir, 'sub')
  expect(
    await w.files.remove({ ...request(sub, await token(sub), 'remove'), recursive: true }),
  ).toMatchObject(done)
})

it('takes the target of a move and the bytes of a batch as they were when they were asked for', async () => {
  const w = await world(at => ({ write: at.work, except: { write: [nested(at.ref)] } }))
  const asked = await transfer('move', w.work, { dir: join(w.work.dir, 'sub'), file: '' })
  const target = { ...asked.target, named: { ...asked.target.named } }
  const moving = w.files.move({ ...asked, target })
  Object.assign(target.named, { token: '0:0' })
  expect(await moving).toMatchObject(done)
  const entries = await batch('patch', [[w.work.dir, 'patched.txt']])
  const writing = w.files.commitBatch(entries)
  entries.entries[0]!.bytes.fill(0)
  expect(await writing).toMatchObject(done)
  expect(await readFile(join(w.work.dir, 'patched.txt'), 'utf8')).toBe('patch')
})

it('adds what it leaves out of a list to what the list went round itself, and keeps the rest', async () => {
  const w = await world(() => ({}))
  const [out, kept] = [await token(w.ref.dir), await token(w.away.dir)]
  const unreadable = { why: 'unreadable', count: 1, first: ['/u'] }
  const listed = {
    kind: 'done',
    value: {
      entries: [{ name: 'away', object: kept }, { object: out }, { name: 'ref', object: out }],
      skipped: [unreadable, { why: 'outsideScope', count: 2, first: ['/o'] }],
    },
  }
  const scope: FilesScope = { except: { read: [nested(w.ref.dir)] } }
  const files = withoutExcludedRoots({ list: async () => listed } as never, {
    scope,
    pathStyle: 'posix',
    objectOf: token,
  })
  expect(await files.list(request(w.work.dir, await token(w.work.dir), 'list'))).toEqual({
    kind: 'done',
    value: {
      entries: [{ name: 'away', object: kept }],
      skipped: [
        unreadable,
        { why: 'outsideScope', count: 4, first: ['/o', w.work.dir, w.ref.dir] },
      ],
    },
  })
})

it('takes the bytes of a write as they were when it was asked for', async () => {
  const w = await world(at => ({ write: at.work, except: { write: [nested(at.ref)] } }))
  const bytes = text('first')
  const asked = {
    ...request(join(w.work.dir, 'new.txt'), await token(w.work.dir), 'create'),
    bytes,
    mode: 'create' as const,
  }
  const writing = w.files.write(asked)
  bytes.fill(0)
  expect(await writing).toMatchObject(done)
  expect(await readFile(join(w.work.dir, 'new.txt'), 'utf8')).toBe('first')
})

it('leaves a malformed path to the operation, which says so', async () => {
  const w = await world(at => ({ except: { write: [nested(at.ref)] } }))
  expect(
    await w.files.mkdir({ ...request('ref/x', { token: '1:1' }, 'mkdir'), parents: false }),
  ).toEqual(refused('mkdir', 'invalidInput'))
})

it('takes no excluded root that is not an absolute path', () => {
  expect(() => createHostFilesEngine({ scope: { except: { write: [nested('ref')] } } })).toThrow(
    TypeError,
  )
})

describe('where a host path stands to the roots left out', () => {
  it('follows a link the path itself is only when the use does', async () => {
    const w = await world(() => ({}))
    const door = join(w.away.dir, 'door')
    await symlink(w.ref.dir, door)
    const scope: FilesScope = { except: { write: [nested(w.ref.dir)] } }
    expect(await excludedOnHost(scope, 'write', door, { style: 'posix' })).toBe('free')
    expect(await excludedOnHost(scope, 'write', door, { style: 'posix', follow: true })).toBe(
      'excluded',
    )
    expect(await excludedOnHost(scope, 'read', w.ref.dir, { style: 'posix' })).toBe('free')
    expect(await canonicalHostPath(door, false)).toBe(door)
    expect(await canonicalHostPath(join(door, 'none', 'x'), false)).toBe(
      join(w.ref.dir, 'none', 'x'),
    )
  })

  it('answers unknown for a link that leads round to itself, and the operation is not supported', async () => {
    const w = await world(at => ({ except: { write: [nested(at.ref)] } }))
    const loop = join(w.away.dir, 'loop')
    await symlink(loop, loop)
    const scope: FilesScope = { except: { write: [nested(w.ref.dir)] } }
    expect(await excludedOnHost(scope, 'write', join(loop, 'x'), { style: 'posix' })).toBe(
      'unknown',
    )
    expect(
      await excludedOnHost({ ...scope, write: w.base }, 'write', join(loop, 'x'), {
        style: 'posix',
      }),
    ).toBe('unknown')
    expect(
      await w.files.mkdir({
        ...request(join(loop, 'x'), await token(w.away.dir), 'mkdir'),
        parents: false,
      }),
    ).toEqual(refused('mkdir', 'unsupported'))
  })

  it('takes every object for one left out while a root cannot be told, and none for a root that is not there', async () => {
    const w = await world(() => ({}))
    const loop = join(w.away.dir, 'loop')
    await symlink(loop, loop)
    const object = await token(w.work.dir)
    const isOut = async (root: string) =>
      (await excludedObjects({ except: { read: [nested(root)] } }, 'read', token))(object)
    expect(await isOut(loop)).toBe(true)
    expect(await isOut(join(w.away.dir, 'gone'))).toBe(false)
  })
})
