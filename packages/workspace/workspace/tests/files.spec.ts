import {
  FILE_PAGES,
  loadBasis,
  reason,
  type ContentsAnswer,
  type FileMark,
  type InstanceId,
  type Verification,
  type WorkspaceContents,
  type WorkspaceFileWrites,
} from '@omne-harness/workspace-contract'
import { createFiles } from '@omne-harness/workspace'
import { fakeAccess, fakeWorkspaceId } from '@omne-harness/workspace/testing'
import { describe, expect, it } from 'vitest'

const ALICE = fakeAccess(1)
const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const at = (path: string) => ({ workspace: fakeWorkspaceId(1), instance: INSTANCE, path })
const ATTACHABLE: Verification = {
  kind: 'attachable',
  directory: '/shop',
  rootIdentity: '1:2',
  attachment: { instance: INSTANCE, basis: loadBasis('unpinned') },
  evidence: { owner: 'workspace', record: 'r', revision: '1', digest: 'd' },
}

const MARK = '7:9' as FileMark

function setup(verification: Verification = ATTACHABLE, answer?: ContentsAnswer<never>) {
  const verified: unknown[] = []
  const asked: unknown[][] = []
  const said =
    (name: string) =>
    async (...args: unknown[]) => {
      asked.push([name, ...args])
      return answer ?? { kind: 'read', value: name }
    }
  const files = createFiles<string>({
    instances: {
      async verify(_access, input) {
        verified.push(input)
        return verification
      },
    },
    contents: {
      list: said('list'),
      look: said('look'),
      seek: said('seek'),
      read: said('read'),
      find: said('find'),
      overwrittenSince: said('overwrittenSince'),
      readOverwritten: said('readOverwritten'),
    } as unknown as WorkspaceContents,
    writes: {} as WorkspaceFileWrites<string>,
  })
  const every = (path = 'src') => [
    files.list(ALICE, at(path)),
    files.look(ALICE, at(path)),
    files.seek(ALICE, at(path), MARK),
    files.read(ALICE, at(path)),
    files.find(ALICE, at(path), { pattern: { by: 'name', name: 'a' } }),
  ]
  return { files, every, verified, asked }
}

describe('the attachment', () => {
  it.each([
    [{ kind: 'not-permitted' }],
    [{ kind: 'instance-unavailable', reason: reason('replaced') }],
    [{ kind: 'unavailable', diagnostic: 'store' }],
  ] as const)('%j answers every operation, and no file is looked at', async verification => {
    const { every, asked } = setup(verification)
    expect(await Promise.all(every())).toEqual(Array(5).fill(verification))
    expect(await Promise.all(every('../out'))).toEqual(Array(5).fill(verification))
    expect(asked).toEqual([])
  })

  it('is verified again at every call', async () => {
    const { every, verified } = setup()
    await Promise.all([...every(), ...every()])
    expect(verified).toEqual(Array(10).fill({ workspace: at('').workspace, instance: INSTANCE }))
  })

  it('without the identity of the root reads nothing', async () => {
    const { rootIdentity: _, ...unnamed } = ATTACHABLE
    const { every, asked } = setup(unnamed as Verification)
    expect(await Promise.all(every())).toEqual(
      Array(5).fill({ kind: 'unavailable', diagnostic: 'root-identity' }),
    )
    expect(asked).toEqual([])
  })
})

describe('what is asked of the contents', () => {
  it('is the root, its identity and the path, and the most one answer holds unless less is asked', async () => {
    const { files, every, asked } = setup()
    const place = { tenant: ALICE.tenant, root: '/shop', rootIdentity: '1:2', path: 'src' }
    const pattern = { by: 'name', name: 'a' } as const
    await Promise.all(every())
    await files.list(ALICE, at('src'), { after: 'b', limit: 3 })
    await files.list(ALICE, at('src'), { limit: 1_000_000 })
    await files.read(ALICE, at('src'), { from: 5, bytes: 7 })
    await files.read(ALICE, at('src'), { bytes: 1_000_000_000 })
    await files.find(ALICE, at('src'), { pattern, everything: true, limit: 2 })
    expect(asked).toEqual([
      ['list', place, { limit: FILE_PAGES.entries }],
      ['look', place],
      ['seek', place, MARK],
      ['read', place, { from: 0, bytes: FILE_PAGES.partBytes }, undefined],
      ['find', place, { pattern, limit: FILE_PAGES.hits }],
      ['list', place, { after: 'b', limit: 3 }],
      ['list', place, { limit: FILE_PAGES.entries }],
      ['read', place, { from: 5, bytes: 7 }, undefined],
      ['read', place, { from: 0, bytes: FILE_PAGES.partBytes }, undefined],
      ['find', place, { pattern, everything: true, limit: 2 }],
    ])
  })

  it('is nothing for a path that is not below the root, or a number of nothing', async () => {
    const { files, every, asked } = setup()
    for (const path of ['', '/etc', '../out', 'a/../../b'])
      expect(await Promise.all(every(path))).toEqual(
        Array(5).fill({ kind: 'refused', reason: 'bad-path' }),
      )
    const pattern = { by: 'name', name: 'a' } as const
    for (const limit of [0, -1, 1.5, Number.NaN])
      expect([
        await files.list(ALICE, at('.'), { limit }),
        await files.find(ALICE, at('.'), { pattern, limit }),
        await files.read(ALICE, at('.'), { bytes: limit }),
      ]).toEqual(Array(3).fill({ kind: 'refused', reason: 'bad-request' }))
    expect(await files.read(ALICE, at('.'), { from: -1 })).toEqual({
      kind: 'refused',
      reason: 'bad-request',
    })
    expect(asked).toEqual([])
  })
})

it('reads what a write put aside, by its name, where the instance is now', async () => {
  const { files, asked } = setup()
  const { path: _, ...instance } = at('')
  await files.readOverwritten(ALICE, instance, 'aside', { from: 3 })
  const root = { tenant: ALICE.tenant, root: '/shop', rootIdentity: '1:2' }
  expect(asked).toEqual([
    ['readOverwritten', root, 'aside', { from: 3, bytes: FILE_PAGES.partBytes }],
  ])
  const denied = setup({ kind: 'not-permitted' })
  expect(await denied.files.readOverwritten(ALICE, instance, 'aside')).toEqual({
    kind: 'not-permitted',
  })
  expect(denied.asked).toEqual([])
})

describe('what the contents answer', () => {
  it.each([
    [{ kind: 'absent' }],
    [{ kind: 'refused', reason: 'shared' }],
    [{ kind: 'unavailable', diagnostic: 'changing' }],
  ] as const)('%j is the answer', async answer => {
    expect(await Promise.all(setup(ATTACHABLE, answer).every())).toEqual(Array(5).fill(answer))
  })

  it('says of another directory in the place of the root that the instance is unavailable', async () => {
    expect(await Promise.all(setup(ATTACHABLE, { kind: 'replaced' }).every())).toEqual(
      Array(5).fill({ kind: 'instance-unavailable', reason: 'replaced' }),
    )
  })

  it('is unavailable when they throw', async () => {
    const files = createFiles<string>({
      instances: { verify: async () => ATTACHABLE },
      contents: {
        look: async () => {
          throw new Error('/secret/path')
        },
      } as unknown as WorkspaceContents,
      writes: {} as WorkspaceFileWrites<string>,
    })
    expect(await files.look(ALICE, at('.'))).toEqual({
      kind: 'unavailable',
      diagnostic: 'contents',
    })
  })
})
