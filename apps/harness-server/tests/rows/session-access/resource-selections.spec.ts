import { describe, expect, it } from 'vitest'
import {
  accountCodec,
  organizationCodec,
  tenant,
  workspaceCodec,
} from '@omne-harness/legal-identity'
import { directoryInForce } from '@omne-harness/session-adapters/cordis'
import { drbAttachedOf, drbDirectoryTargetsOf } from '../../../src/rows/drb-session/targets.ts'
import {
  heldOf,
  selectionsOf,
  type SelectionPorts,
} from '../../../src/rows/session-access/resource-selections.ts'

const organization = organizationCodec.parse(`org_${'1'.repeat(26)}`)
const account = accountCodec.parse(`acc_${'1'.repeat(26)}`)
const workspace = workspaceCodec.parse(`wsp_${'1'.repeat(26)}`)
if (!organization.ok || !account.ok || !workspace.ok) throw new Error('fixture did not parse')
const TENANT = tenant(organization.value, account.value)
const WORKSPACE = workspace.value
const ATTACHMENT = { instance: `wsi_${'1'.repeat(26)}`, basis: 'unpinned' }
const ACCESS = { principal: 'login' as never, tenant: TENANT, session: 'ses_a' as never }
const SNAPSHOT = {
  creation: { workspace: WORKSPACE, workspaceAttachment: ATTACHMENT },
  changes: [],
  revision: 7,
}
const ATTACHED = {
  state: 'attached',
  directory: '/srv/blog',
  files: { read: ['/'], write: ['/srv/blog'] },
} as const

const written = (name: string) => ({
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  name,
  writable: true,
})

type InForce = Awaited<
  ReturnType<NonNullable<ReturnType<SelectionPorts['directories']>>['inForce']>
>

function ports(
  work: unknown,
  held: InForce | 'absent' = ATTACHED as never,
  drbAttached: Awaited<ReturnType<SelectionPorts['drbAttached']>> = { attached: [] },
) {
  const asked: unknown[] = []
  const selections = selectionsOf({
    readWork: async () => work as never,
    directories: () =>
      held === 'absent'
        ? undefined
        : {
            inForce: async input => {
              asked.push(input)
              return held
            },
          },
    drbAttached: async (_access, drb) => {
      asked.push(drb)
      return drbAttached
    },
  })
  return { asked, read: () => selections.read(ACCESS) }
}

describe('the selection of a session that stands at a DRB', () => {
  const drb = { drb: 'drb_00000001', basis: 'in-use@2' }
  const work = {
    ok: { creation: { workspace: null, workspaceAttachment: null, drb }, changes: [], revision: 3 },
  }

  const MARK = { mark: 'drb_00000002/m1#3', name: 'ref', roots: [{ root: '/srv/ref' }] }
  it('is the DRB, with the directories it gives in their order and the main one as the directory, and what keeps the session from writing until a person lets go of it', async () => {
    const files = { read: ['/srv/notes', '/srv/blog'], write: ['/srv/notes', '/srv/blog'] }
    const places = ['notes', 'blog'].map((name, index) => ({
      member: `m${String(index + 1)}`,
      name,
      purpose: '',
      main: index === 0,
      writable: true,
      state: 'usable',
      directory: `/srv/${name}`,
      files: { read: `/srv/${name}`, write: `/srv/${name}` },
    }))
    const held = {
      state: 'drb',
      drb: 'drb_00000001',
      places,
      directory: '/srv/notes',
      files,
      readonlyMarks: [MARK, { ...MARK, mark: 'drb_00000002/m2#1', freed: true }],
    } as const
    const attached = [
      { workspace: written('notes'), standing: { state: 'usable', directory: '/srv/notes' } },
      { workspace: written('blog'), standing: { state: 'usable', directory: '/srv/blog' } },
    ] as const
    const now = ports(work, held as never, { attached })
    expect(await now.read()).toEqual({
      kind: 'read',
      attached,
      selection: { kind: 'drb', ...drb },
      directory: {
        state: 'drb',
        directory: '/srv/notes',
        roots: [
          { member: 'm1', directory: '/srv/notes' },
          { member: 'm2', directory: '/srv/blog' },
        ],
        reason: null,
      },
      held: [{ mark: MARK.mark, name: 'ref', directories: ['/srv/ref'], attached: false }],
      revision: '3',
    })
    expect(now.asked.at(-1)).toBe('drb_00000001')
  })

  it('says of each workspace whether the step may write in it, not whether a member marks it', async () => {
    const attached = ['notes', 'blog'].map(name => ({
      workspace: { ...written(name), writable: name === 'notes' },
      standing: { state: 'usable', directory: `/srv/${name}` } as const,
    }))
    const files = { write: ['/srv/blog'] }
    const held = { state: 'drb', drb: 'drb_00000001', places: [], directory: '/srv', files }
    const read = await ports(work, held as never, { attached }).read()
    expect(
      read.kind === 'read' && read.attached?.map(({ workspace }) => workspace.writable),
    ).toEqual([false, true])
  })

  it('says why nothing can be written, wherever the session stands', async () => {
    const untold = { mark: MARK.mark, name: 'ref' }
    const unwritable = { why: 'untold', name: 'ref' }
    const held = [{ mark: MARK.mark, name: 'ref', directories: [], attached: false }]
    const files = { write: [] }
    const emptied = { creation: { workspace: null, emptied: true }, changes: [], revision: 3 }
    for (const [at, value] of [
      [{ ok: emptied }, { state: 'default', directory: '/srv' }],
      [{ ok: SNAPSHOT }, ATTACHED],
      [work, { state: 'drb', drb: 'drb_00000001', places: [], directory: '/srv' }],
    ] as const) {
      const now = ports(at, { ...value, files, readonlyMarks: [untold] } as never)
      expect(await now.read()).toMatchObject({ held, unwritable })
    }
  })

  describe('of a DRB some of whose members do not answer', () => {
    const id = (n: number) => String(n).repeat(26)
    type Member = Readonly<{ ref: unknown; directory?: true; gave: unknown }>
    const AWAY = { state: 'unread', reason: 'its owner is away' }
    const at = (n: number, answers = true): Member => ({
      ref: { kind: 'workspace', identity: `wsp_${id(n)}`, scope: { instance: `wsi_${id(n)}` } },
      directory: true,
      gave: answers ? { state: 'given', roots: [rootAt(`m${String(n)}`)] } : AWAY,
    })
    const other = (gave: unknown): Member => ({
      ref: { kind: 'canvas-pile', identity: 'pile', scope: null },
      gave,
    })
    const rootAt = (name: string) => ({
      directory: `/srv/${name}`,
      name,
      writable: true,
      scope: { read: `/srv/${name}`, write: `/srv/${name}` },
    })
    const answers = async (...given: readonly Member[]) => {
      const members = given.map((each, index) => ({
        ...each,
        from: [`m${String(index + 1)}`],
        role: { name: `role ${String(index + 1)}`, purpose: '' },
      }))
      const value = { state: 'usable', revision: 2, members }
      const of = async () => ({ kind: 'done', value })
      const marks = async () => ({ kind: 'done', value: [] })
      const services = { selection: { of, marks } } as never
      return selectionsOf({
        readWork: async () => work as never,
        directories: () => ({
          inForce: input =>
            directoryInForce(
              {
                defaultDirectory: '/srv/default',
                targets: () => undefined,
                drbTargets: () => drbDirectoryTargetsOf(() => services),
              },
              input,
            ),
        }),
        drbAttached: ({ principal, tenant }, drb) =>
          drbAttachedOf(() => services, { principal, tenant, drb }),
      }).read(ACCESS)
    }
    const usable = (n: number) => ({
      workspace: { workspace: `wsp_${id(n)}`, name: `m${String(n)}`, writable: true },
      standing: { state: 'usable', directory: `/srv/m${String(n)}` },
    })
    const unread = (n: number) => ({
      workspace: { workspace: `wsp_${id(n)}`, name: `role ${String(n)}`, unread: true },
      standing: { state: 'unread', reason: 'no-answer' },
    })

    it('lists every workspace it has attached, and gives no directory only when the main one is away', async () => {
      expect(await answers(at(1), at(2, false), at(3))).toMatchObject({
        kind: 'read',
        selection: { kind: 'drb', ...drb },
        directory: { state: 'drb', directory: '/srv/m1', reason: null },
        attached: [usable(1), unread(2), usable(3)],
        silent: [],
        revision: '3',
      })
      expect(await answers(at(1, false), at(2))).toMatchObject({
        directory: {
          state: 'drb',
          directory: null,
          roots: [{ member: 'm2', directory: '/srv/m2' }],
          reason: 'its owner is away',
        },
        attached: [unread(1), usable(2)],
        silent: [],
      })
    })

    it('names by its role the one that is no workspace, and the workspaces can be used all the same', async () => {
      expect(await answers(at(1), other(AWAY))).toMatchObject({
        directory: { state: 'drb', directory: '/srv/m1' },
        attached: [usable(1)],
        silent: [{ member: 'm2', name: 'role 2' }],
      })
      expect(await answers(at(1), other({ state: 'nothing' }))).toMatchObject({
        directory: { state: 'drb', directory: '/srv/m1' },
        silent: [],
      })
    })

    it('names a workspace listed as one that can be used when another way to it did not answer', async () => {
      expect(await answers(at(1), at(1, false))).toMatchObject({
        directory: { state: 'drb', directory: '/srv/m1' },
        attached: [usable(1)],
        silent: [{ member: 'm2', name: 'role 2' }],
      })
    })
  })

  it('is unavailable while DRB cannot tell what it has attached: that is not none', async () => {
    const held = {
      state: 'drb',
      drb: 'drb_00000001',
      places: [],
      directory: '/srv/notes',
      files: {},
    }
    for (const now of [held, { unavailable: 'the DRB provider is not installed' }]) {
      const silent = selectionsOf({
        readWork: async () => work as never,
        directories: () => ({ inForce: async () => now as never }),
        drbAttached: async () => undefined,
      })
      expect(await silent.read(ACCESS)).toEqual({ kind: 'unavailable' })
    }
  })

  it('is selected but unusable, with the reason, when the DRB is not in use: what it had attached is what was last written down', async () => {
    const held = { state: 'unusable', drb: 'drb_00000001', reason: 'released' } as const
    const creation = { ...work.ok.creation, attached: [written('notes')] }
    expect(await ports({ ok: { ...work.ok, creation } }, held as never).read()).toEqual({
      kind: 'read',
      attached: [
        { workspace: written('notes'), standing: { state: 'unusable', reason: 'released' } },
      ],
      selection: { kind: 'drb', ...drb },
      directory: { state: 'unusable', reason: 'released' },
      held: [],
      revision: '3',
    })
  })
})

describe('the workspace selection a session access reads', () => {
  it('is the selection of the work it read, with the directory a step beginning now works in', async () => {
    const { asked, read } = ports({ ok: SNAPSHOT })
    expect(await read()).toEqual({
      kind: 'read',
      selection: { kind: 'workspace', workspace: WORKSPACE, attachment: ATTACHMENT },
      directory: { state: 'attached', directory: '/srv/blog' },
      attached: [
        {
          workspace: {
            workspace: `wsp_${'1'.repeat(26)}`,
            instance: ATTACHMENT.instance,
            name: 'blog',
            writable: true,
          },
          standing: { state: 'usable', directory: '/srv/blog' },
        },
      ],
      held: [],
      revision: '7',
    })
    expect(asked).toEqual([{ principal: 'login', tenant: TENANT, snapshot: SNAPSHOT }])
  })

  it('of an instance that cannot be used keeps the name last written down, with the reason', async () => {
    const creation = { ...SNAPSHOT.creation, attached: [written('blog')] }
    const held = { state: 'unusable', workspace: 'w', instance: 'i', reason: 'not-permitted' }
    const read = await ports({ ok: { ...SNAPSHOT, creation } }, held as never).read()
    expect(read).toMatchObject({
      attached: [
        {
          workspace: { name: 'blog', instance: ATTACHMENT.instance },
          standing: { state: 'unusable', reason: 'not-permitted' },
        },
      ],
    })
    const unnamed = await ports({ ok: SNAPSHOT }, held as never).read()
    expect(unnamed).toMatchObject({ attached: [{ workspace: { name: ATTACHMENT.instance } }] })
  })

  it('of a session that selects nothing has nothing attached', async () => {
    const creation = { workspace: null, workspaceAttachment: null }
    const held = { state: 'default', directory: '/srv/default', files: {} }
    const read = await ports({ ok: { ...SNAPSHOT, creation } }, held as never).read()
    expect(read).toMatchObject({ selection: { kind: 'none' }, attached: [] })
  })

  it('answers what Session refuses as Session does', async () => {
    const failure = { kind: 'not-found' }
    expect(await ports({ failure }).read()).toEqual({ kind: 'refused', failure })
  })

  it('is unavailable without the work, without the directory publisher, or when the step cannot tell', async () => {
    expect(await ports(undefined).read()).toEqual({ kind: 'unavailable' })
    expect(await ports({ ok: SNAPSHOT }, 'absent').read()).toEqual({ kind: 'unavailable' })
    const unknown = { unavailable: 'the workspace owner is not installed' } as never
    expect(await ports({ ok: SNAPSHOT }, unknown).read()).toEqual({ kind: 'unavailable' })
  })

  it('puts the block in the words of the selection', () => {
    expect(heldOf({ state: 'default', directory: '/srv/default' } as never)).toEqual({
      state: 'default',
      directory: '/srv/default',
    })
    const unusable = { state: 'unusable', reason: 'not-permitted', instance: 'i', workspace: 'w' }
    expect(heldOf(unusable as never)).toEqual({ state: 'unusable', reason: 'not-permitted' })
  })
})
