import { describe, expect, it } from 'vitest'
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import { createRuntimeContext } from '@omne-harness/runtime-context'
import { decodeScopeRef, type ScopeRef } from '@omne-harness/runtime-context-contract'
import { createTestAuthorityPorts } from '@omne-harness/runtime-context-contract/testing'
import {
  deriveSessionOperation,
  type DeclarationChange,
  type SessionId,
} from '@omne-harness/session-contract'
import { heldBlock } from '../src/cordis/context-records.ts'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import { SESSION_WORKING_DIRECTORY } from '../src/working-directory-schema.ts'
import type { CarriedMark, DrbPlace, WorkingDirectory } from '../src/working-directory-schema.ts'
import {
  contextStepCommit,
  decodeStep,
  encodeContextRegistrationChange,
  encodeInitialContextRegistration,
  type SessionContextDefinitions,
} from '../src/cordis/context-input.ts'
import {
  workingDirectoryBindings,
  workingDirectoryCallBinding,
  workingDirectoryDescriptor,
  workingDirectoryModelBinding,
} from '../src/cordis/working-directory-block.ts'
import {
  workingDirectoryCommand,
  workingDirectoryStep,
} from '../src/cordis/working-directory-commit.ts'
import {
  createStepDirectory,
  heldNow,
  type DrbDirectoryTargets,
  type StepDirectoryInput,
  type WorkingDirectoryTargets,
} from '../src/cordis/working-directory-step.ts'

type Check = Awaited<ReturnType<WorkingDirectoryTargets<string>['check']>>
type Snapshot = StepDirectoryInput<string>['snapshot']
type Records = NonNullable<Snapshot['contextRecords']>

const access = memoryAccess('directory-a')
const DEFAULT = '/srv/default'
const NOT_VERIFIED = 'the owner could not verify the selected instance'
const KEY = workingDirectoryDescriptor.key
const EVIDENCE = { owner: 'test', record: 'registration', revision: '1', digest: 'sha256:0' }

function workspace(index: number): WorkspaceId {
  const parsed = workspaceCodec.parse(`wsp_${String(index).padStart(26, '0')}`)
  if (!parsed.ok) throw new Error('invalid workspace')
  return parsed.value
}
const textOf = (id: WorkspaceId) => (workspaceCodec.encode(id) as { value: string }).value
const blog = { workspace: workspace(1), instance: 'wsi_blog' }
const shop = { workspace: workspace(2), instance: 'wsi_shop' }
type Reach = Readonly<{ read?: string | readonly string[]; write?: string | readonly string[] }>
const inside = (directory: string): Reach => ({ read: directory, write: directory })
const attached = (
  at: typeof blog,
  directory: string,
  files: Reach = inside(directory),
): WorkingDirectory => ({
  state: 'attached',
  workspace: textOf(at.workspace),
  instance: at.instance,
  directory,
  files,
})
const attachable = (directory: string, files: Reach = inside(directory)): Check => ({
  kind: 'attachable',
  directory,
  files,
})

function scopeOf(ref: string): ScopeRef {
  const scope = decodeScopeRef({ ref })
  if ('failure' in scope) throw new Error('invalid scope')
  return scope.ok
}
const SCOPE = scopeOf('directory-scope-a')
/** A session revision for the commit of a step: tests name it after the step or give a number. */
const revisionOf = (value: number | string) => String(value) as never

const definitions: SessionContextDefinitions = {
  binding: ref =>
    workingDirectoryBindings.find(item => item.need.name === ref.need && item.key === ref.key),
  declaration: ref => (ref.key === KEY ? workingDirectoryDescriptor : undefined),
}

/** The registration a session log holds for the block: with its declaration, or as runs 1 and 2 left it. */
function registration(declared: boolean): Records[number] {
  const encoded = encodeInitialContextRegistration(
    {
      definition: SESSION_WORKING_DIRECTORY,
      key: KEY,
      bindings: workingDirectoryBindings,
      parameters: undefined,
      ...(declared ? { declaration: workingDirectoryDescriptor } : {}),
    },
    definitions,
  )
  if ('failure' in encoded) throw new Error(encoded.failure)
  const declaration: DeclarationChange = {
    kind: 'context-registration',
    registration: EVIDENCE,
    ...encoded.ok,
  }
  return { scope: SCOPE.ref, declaration }
}

/** A later registration of the block in the scope: its bindings again, or its removal. */
function changed(kind: 'update' | 'remove'): Records[number] {
  const head = { scope: SCOPE, tenant: access.tenant, key: KEY, basedOn: 1, creating: false }
  const change =
    kind === 'update'
      ? { ...head, kind, bindings: [...workingDirectoryBindings], parameters: undefined }
      : { ...head, kind }
  const encoded = encodeContextRegistrationChange(
    { change, definition: SESSION_WORKING_DIRECTORY, operation: `op-${kind}` as never },
    definitions,
  )
  if ('failure' in encoded) throw new Error(encoded.failure)
  return {
    scope: SCOPE.ref,
    declaration: { kind: 'context-registration', registration: EVIDENCE, ...encoded.ok },
  }
}

function committed(step: string, value: WorkingDirectory): Records[number] {
  const command = workingDirectoryCommand({
    ...access,
    scope: SCOPE,
    step,
    at: revisionOf(step),
    value,
  })
  return { scope: SCOPE.ref, declaration: command.input.declaration }
}

/** A session that stands at `selected`, with the context records its log holds. */
function standing(
  selected: Readonly<{ workspace: WorkspaceId; instance: string }> | null,
  contextRecords: Records,
): Snapshot {
  const attachment = selected === null ? null : { instance: selected.instance, basis: 'unpinned' }
  return {
    creation: { workspace: selected?.workspace ?? null, workspaceAttachment: attachment },
    changes: [],
    contextRecords,
  } as unknown as Snapshot
}

function boundary(
  check: () => Check | Promise<Check> = () => ({ kind: 'unavailable', diagnostic: NOT_VERIFIED }),
  recovered: 'ready' | 'absent' | 'unavailable' = 'ready',
) {
  const asked: unknown[] = []
  const step = createStepDirectory<string>({
    defaultDirectory: DEFAULT,
    targets: () => ({
      check: async input => {
        asked.push(input)
        return check()
      },
    }),
    recover: async () => ({ kind: recovered }),
  })
  const at = (snapshot: Snapshot) => step.refresh({ ...access, scope: SCOPE, snapshot })
  return { at, asked }
}

type Places = Awaited<ReturnType<DrbDirectoryTargets<string>['places']>>
type Withhold = DrbDirectoryTargets<string>['withhold']
/** A DRB owner that has no mark to take out. */
const nothingWithheld: Withhold = async ({ since, standing }) => ({
  kind: 'settled',
  carried: since.carried,
  standing,
})

/** A session that stands at a DRB, and a boundary whose DRB owner answers `places`. */
function drbBoundary(places: (() => Places | Promise<Places>) | undefined) {
  const asked: unknown[] = []
  const step = createStepDirectory<string>({
    defaultDirectory: DEFAULT,
    targets: () => undefined,
    ...(places === undefined
      ? {}
      : {
          drbTargets: () => ({
            places: async input => {
              asked.push(input)
              return places()
            },
            withhold: nothingWithheld,
          }),
        }),
    recover: async () => ({ kind: 'ready' }),
  })
  const at = (drb: string, contextRecords: Records) =>
    step.refresh({
      ...access,
      scope: SCOPE,
      snapshot: {
        creation: { workspace: null, workspaceAttachment: null, drb: { drb, basis: 'in-use@1' } },
        changes: [],
        contextRecords,
      } as unknown as Snapshot,
    })
  return { at, asked }
}

describe('the working directory of a session that selected a DRB', () => {
  const HELD = [registration(true)]
  const place = (member: string, name: string, main: boolean): DrbPlace => ({
    member,
    name,
    purpose: '',
    main,
    writable: true,
    state: 'usable',
    directory: `/srv/${name}`,
    files: inside(`/srv/${name}`),
    ref: { kind: 'workspace', identity: name, scope: { instance: `of ${name}` } },
  })
  const both: Reach = { read: ['/srv/notes', '/srv/blog'], write: ['/srv/notes', '/srv/blog'] }
  const places = [place('m1', 'notes', true), place('m2', 'blog', false)]
  const usable: Places = { kind: 'usable', places, unanswered: [], files: both }
  const value: WorkingDirectory = {
    state: 'drb',
    drb: 'drb_1',
    places,
    directory: '/srv/notes',
    files: both,
  }

  it('commits the places in their order with what they reach together, the main one the directory', async () => {
    const b = drbBoundary(() => usable)
    expect(await b.at('drb_1', HELD)).toEqual({ kind: 'commit', value })
    const { principal, tenant } = access
    expect(b.asked).toEqual([{ principal, tenant, drb: 'drb_1', before: [] }])
    expect(await b.at('drb_1', [...HELD, committed('step-1', value)])).toEqual({
      kind: 'refreshed',
    })
  })

  it('commits the new value when the order of the places changed', async () => {
    const swapped = [place('m2', 'blog', true), place('m1', 'notes', false)]
    const b = drbBoundary(() => ({ ...usable, places: swapped }))
    expect(await b.at('drb_1', [...HELD, committed('step-1', value)])).toEqual({
      kind: 'commit',
      value: { ...value, places: swapped, directory: '/srv/blog' },
    })
  })

  it('has no directory while the main place cannot be used, tells who did not answer', async () => {
    const lost: DrbPlace = {
      member: 'm1',
      name: 'notes',
      purpose: '',
      main: true,
      writable: false,
      state: 'missing',
      reason: 'it is not checked out',
    }
    const answered = {
      places: [lost, place('m2', 'blog', false)],
      unanswered: [{ member: 'm3', name: 'style', reason: 'its owner is away' }],
      files: { read: ['/srv/blog'], write: [] },
    }
    const b = drbBoundary(() => ({ kind: 'usable', ...answered }))
    const told = { kind: 'commit', value: { state: 'drb', drb: 'drb_1', ...answered } }
    expect(await b.at('drb_1', HELD)).toEqual(told)
    expect(workingDirectoryDescriptor.schema.parse(told.value)).toEqual(told.value)
  })

  it('gives the owner the places the step before had, of the same DRB only', async () => {
    const b = drbBoundary(() => usable)
    const before = async (held: WorkingDirectory) => {
      await b.at('drb_1', [...HELD, committed('step-1', held)])
      return (b.asked.at(-1) as { before: unknown }).before
    }
    expect(await before(value)).toEqual(places)
    expect(await before({ ...value, drb: 'drb_2' })).toEqual([])
    expect(await before(attached(blog, '/srv/blog'))).toEqual([])
  })

  it('starts commands at the server default when no member gives a directory, with the reach the owner answered', async () => {
    const files = { read: [], write: [] }
    const b = drbBoundary(() => ({ kind: 'usable', places: [], unanswered: [], files }))
    expect(await b.at('drb_1', HELD)).toEqual({
      kind: 'commit',
      value: {
        state: 'drb',
        drb: 'drb_1',
        places: [],
        directory: DEFAULT,
        files,
      },
    })
  })

  it('is selected but unusable, with the DRB and the reason, when the DRB is not in use', async () => {
    const b = drbBoundary(() => ({ kind: 'refused', reason: 'released' }))
    expect(await b.at('drb_1', HELD)).toEqual({
      kind: 'commit',
      value: { state: 'unusable', drb: 'drb_1', reason: 'released' },
    })
  })

  it('fails the step when the owner cannot answer or is not installed, and never falls to the default', async () => {
    const down = drbBoundary(() => ({ kind: 'unavailable', diagnostic: 'the DRB store is down' }))
    expect(await down.at('drb_1', HELD)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the DRB store is down',
    })
    expect(await drbBoundary(undefined).at('drb_1', HELD)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the DRB owner is not installed',
    })
  })

  it('admits each of its values into the block and refuses a mix of the two unusable shapes', () => {
    const { schema } = workingDirectoryDescriptor
    expect(schema.parse(value)).toEqual(value)
    expect(schema.parse({ state: 'unusable', drb: 'drb_1', reason: 'released' })).toEqual({
      state: 'unusable',
      drb: 'drb_1',
      reason: 'released',
    })
    for (const bad of [
      { state: 'unusable', drb: 'drb_1', workspace: 'w', instance: 'i', reason: 'r' },
      {
        state: 'drb',
        drb: 'drb_1',
        places: [{ member: 'm1', directory: '/a' }],
        directory: '/a',
        files: {},
      },
    ])
      expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    expect(SESSION_WORKING_DIRECTORY.revision).toBe('5')
  })

  it('reads what revision 4 wrote of a DRB: the directories that answered then, the first the main one', () => {
    const files = inside('/a')
    const root = (member: string, directory: string) => ({ member, directory, files })
    const roots = [root('m1', '/a'), root('m2', '/b')]
    const old = { state: 'drb', drb: 'drb_1', roots, directory: '/a', files }
    expect(workingDirectoryDescriptor.schema.parse(old)).toMatchObject({
      state: 'drb',
      directory: '/a',
      files,
      places: [
        { member: 'm1', main: true, state: 'usable', directory: '/a' },
        { member: 'm2', main: false, state: 'usable', directory: '/b' },
      ],
    })
    const read = workingDirectoryDescriptor.schema.parse(old)
    const places = read.state === 'drb' ? read.places : []
    expect(places).toHaveLength(2)
    for (const place of places) expect(place).not.toHaveProperty('ref')
  })
})

describe('the working directory decided at a step boundary', () => {
  const HELD = [registration(true)]

  it.each<[string, Check, WorkingDirectory]>([
    [
      'the root of the instance and the reach of its file requests when it can be attached',
      attachable('/srv/blog', { write: '/srv/blog' }),
      attached(blog, '/srv/blog', { write: '/srv/blog' }),
    ],
    [
      'selected but unusable, with the reason, when the tenant is not permitted',
      { kind: 'refused', reason: 'not-permitted' },
      {
        state: 'unusable',
        workspace: textOf(blog.workspace),
        instance: 'wsi_blog',
        reason: 'not-permitted',
      },
    ],
    [
      'selected but unusable, with the reason, when the instance is not there',
      { kind: 'refused', reason: 'instance-unavailable' },
      {
        state: 'unusable',
        workspace: textOf(blog.workspace),
        instance: 'wsi_blog',
        reason: 'instance-unavailable',
      },
    ],
  ])('commits %s when the block holds no value yet', async (_name, answer, value) => {
    const b = boundary(() => answer)
    expect(await b.at(standing(blog, HELD))).toEqual({ kind: 'commit', value })
    const { principal, tenant } = access
    expect(b.asked).toEqual([{ principal, tenant, ...blog }])
  })

  it('commits the server default, reaching everywhere, asked of nobody, when the session selected no workspace', async () => {
    const b = boundary()
    expect(await b.at(standing(null, HELD))).toEqual({
      kind: 'commit',
      value: { state: 'default', directory: DEFAULT, files: {} },
    })
    expect(b.asked).toEqual([])
  })

  it('reaches nothing, asked of nobody, once all that was attached was taken away: at creation or since; a person who then works without one reaches everywhere', async () => {
    const b = boundary(() => attachable('/srv/blog'))
    const nothing = { workspace: null, workspaceAttachment: null } as const
    const emptied = { ...nothing, emptied: true } as const
    const change = (declared: object) => ({ kind: 'workspace', value: null, ...declared }) as never
    const at = async (creation: object, ...changes: readonly object[]) =>
      b.at({
        ...standing(null, HELD),
        creation: { ...standing(null, HELD).creation, ...creation },
        changes: changes.map(change),
      })
    const reaching = (files: object, selections?: string) => ({
      kind: 'commit',
      value: {
        state: 'default',
        directory: DEFAULT,
        files,
        ...(selections === undefined ? {} : { selections }),
      },
    })
    const NOTHING = { read: [], write: [] }
    expect(await at(emptied)).toEqual(reaching(NOTHING))
    expect(await at(nothing, emptied)).toEqual(reaching(NOTHING, '1'))
    expect(await at(emptied, nothing)).toEqual(reaching({}, '1'))
    expect(b.asked).toEqual([])
  })

  it('commits nothing when the last commit of the scope holds the same value', async () => {
    const b = boundary(() => attachable('/srv/blog'))
    const records = [...HELD, committed('step-1', attached(blog, '/srv/blog'))]
    expect(await b.at(standing(blog, records))).toEqual({ kind: 'refreshed' })
  })

  it('commits the new value when the selection changed since the last commit', async () => {
    const b = boundary(() => attachable('/srv/shop'))
    const records = [...HELD, committed('step-1', attached(blog, '/srv/blog'))]
    expect(await b.at(standing(shop, records))).toEqual({
      kind: 'commit',
      value: attached(shop, '/srv/shop'),
    })
  })

  it('commits the new value when only the reach changed since the last commit', async () => {
    const b = boundary(() => attachable('/srv/blog', {}))
    const records = [...HELD, committed('step-1', attached(blog, '/srv/blog'))]
    expect(await b.at(standing(blog, records))).toEqual({
      kind: 'commit',
      value: attached(blog, '/srv/blog', {}),
    })
  })

  it('reads the last commit of its own scope only', async () => {
    const b = boundary(() => attachable('/srv/blog'))
    const other = { ...committed('step-1', attached(blog, '/srv/blog')), scope: 'another-scope' }
    expect(await b.at(standing(blog, [...HELD, other]))).toEqual({
      kind: 'commit',
      value: attached(blog, '/srv/blog'),
    })
  })

  it('commits nothing and asks nobody in a scope that never registered the block', async () => {
    const b = boundary(() => attachable('/srv/blog'))
    expect(await b.at(standing(blog, []))).toEqual({ kind: 'refreshed' })
    expect(b.asked).toEqual([])
  })

  it('commits in a scope registered before the block was declared: recovery reads it as declared now', async () => {
    const b = boundary(() => attachable('/srv/blog'))
    expect(await b.at(standing(blog, [registration(false)]))).toEqual({
      kind: 'commit',
      value: attached(blog, '/srv/blog'),
    })
  })

  it('keeps the committed value over a registration that updates the block, and holds none once it is removed', async () => {
    const b = boundary(() => attachable('/srv/blog'))
    const records = [...HELD, committed('step-1', attached(blog, '/srv/blog')), changed('update')]
    expect(await b.at(standing(blog, records))).toEqual({ kind: 'refreshed' })
    expect(b.asked).toHaveLength(1)
    expect(await b.at(standing(blog, [...records, changed('remove')]))).toEqual({
      kind: 'refreshed',
    })
    expect(b.asked).toHaveLength(1)
  })

  it('fails the boundary with the diagnostic of its targets when they cannot answer, or throw, and commits nothing', async () => {
    let answer: Check | Error = { kind: 'unavailable', diagnostic: NOT_VERIFIED }
    const b = boundary(() => {
      if (answer instanceof Error) throw answer
      return answer
    })
    expect(await b.at(standing(blog, HELD))).toEqual({
      kind: 'unavailable',
      diagnostic: NOT_VERIFIED,
    })
    answer = new Error('the owner threw')
    expect(await b.at(standing(blog, HELD))).toEqual({
      kind: 'unavailable',
      diagnostic: 'the working directory refresh threw: Error: the owner threw',
    })
  })

  it('fails the boundary when the scope of the session cannot be restored', async () => {
    for (const recovered of ['absent', 'unavailable'] as const)
      expect(await boundary(undefined, recovered).at(standing(null, HELD))).toEqual({
        kind: 'unavailable',
        diagnostic: `the context scope of the session is ${recovered}`,
      })
  })

  it('settles the blocks of the scope before it is restored, and changes no registration while it cannot be', async () => {
    const change = { kind: 'remove', key: 'notes.focus' } as never
    for (const recovered of ['ready', 'absent'] as const) {
      const asked: string[] = []
      const step = createStepDirectory<string>({
        defaultDirectory: DEFAULT,
        targets: () => undefined,
        settle: async () => (asked.push('settle'), [change]),
        recover: async () => (asked.push('recover'), { kind: recovered }),
      })
      const at = { ...access, scope: SCOPE, snapshot: standing(null, HELD) }
      expect(await step.refresh(at)).toMatchObject(
        recovered === 'ready'
          ? { kind: 'registration', changes: [change] }
          : { kind: 'unavailable' },
      )
      expect(asked).toEqual(['settle', 'recover'])
    }
  })

  it('fails the boundary when the workspace owner is not installed', async () => {
    const step = createStepDirectory<string>({
      defaultDirectory: DEFAULT,
      targets: () => undefined,
      recover: async () => ({ kind: 'ready' }),
    })
    expect(await step.refresh({ ...access, scope: SCOPE, snapshot: standing(blog, HELD) })).toEqual(
      {
        kind: 'unavailable',
        diagnostic: 'the workspace owner is not installed',
      },
    )
  })
})

describe('the marks for reading only a session carries from step to step', () => {
  const HELD = [registration(true)]
  const markOf = (mark: string): CarriedMark => ({
    mark,
    name: 'ref',
    roots: [{ root: '/srv/ref' }],
  })
  const [OLD, NEW] = [markOf('drb_1/m1#1'), markOf('drb_2/m1#1')]
  type Asked = Parameters<Withhold>[0]

  /** A session in a workspace by itself, after these selections; its DRB owner adds `NEW` and leaves nothing to write. */
  function carrying(changes: readonly object[], records: Records, creation: object = {}) {
    const asked: Asked[] = []
    const ports = {
      defaultDirectory: DEFAULT,
      targets: () => ({ check: async () => attachable('/srv/blog') }),
      drbTargets: () => ({
        places: async () => ({ kind: 'refused', reason: 'released' }) as const,
        withhold: async (input: Asked) => {
          asked.push(input)
          const standing = input.standing && { ...input.standing, files: { read: '/x', write: [] } }
          return { kind: 'settled', carried: [...input.since.carried, NEW], standing } as const
        },
      }),
      recover: async () => ({ kind: 'ready' }) as const,
    }
    const stood = standing(blog, records)
    const snapshot = {
      ...stood,
      creation: { ...stood.creation, ...creation },
      changes: changes.map(each => ({ kind: 'workspace', ...each })),
    } as unknown as Snapshot
    const at = { ...access, scope: SCOPE, snapshot }
    return {
      asked,
      at,
      ports,
      refresh: () => createStepDirectory<string>(ports).refresh(at),
      held: () => heldNow<string>(ports, at),
    }
  }
  const toBlog = {
    value: blog.workspace,
    workspaceAttachment: { instance: blog.instance, basis: 'unpinned' },
  }
  const toDrb = (drb: string) => ({
    value: null,
    workspaceAttachment: null,
    drb: { drb, basis: 'in-use' },
  })
  const last = (more: Partial<WorkingDirectory>) =>
    committed('step-1', { ...attached(blog, '/srv/blog'), ...more } as WorkingDirectory)

  it('are asked after for every DRB it went through since the last step, the one it stood at then too, with what a person let go of', async () => {
    const frees = [{ mark: OLD.mark, allows: '/srv/ref/docs' }]
    const changes = [toDrb('drb_0'), toDrb('drb_1'), { ...toDrb('drb_2'), frees }, toBlog]
    const w = carrying(changes, [...HELD, last({ readonlyMarks: [OLD], selections: '2' })])
    expect(await w.refresh()).toEqual({
      kind: 'commit',
      value: {
        ...attached(blog, '/srv/blog', { read: '/x', write: [] }),
        readonlyMarks: [OLD, NEW],
        selections: '4',
      },
    })
    expect(w.asked[0]).toMatchObject({
      drb: null,
      since: {
        carried: [OLD],
        passed: ['drb_1', 'drb_2'],
        moves: [
          { drb: 'drb_2', entered: true, frees },
          { drb: null, entered: false, frees: [] },
        ],
      },
      standing: { files: inside('/srv/blog'), writes: ['/srv/blog'] },
    })
  })

  it('tell a DRB it came to from elsewhere from one selected again as it is, and from the one it was made with', async () => {
    const frees = [{ mark: OLD.mark, allows: null }]
    const again = { ...toDrb('drb_1'), frees }
    const w = carrying([toDrb('drb_1'), again, toBlog, toDrb('drb_1')], HELD)
    await w.refresh()
    expect(w.asked[0]?.since.moves).toEqual([
      { drb: null, entered: false, frees: [] },
      { drb: 'drb_1', entered: true, frees: [] },
      { drb: 'drb_1', entered: false, frees },
      { drb: null, entered: false, frees: [] },
      { drb: 'drb_1', entered: true, frees: [] },
    ])
  })

  it('come from the session it was started from until its first step, and are read whatever scope wrote them last', async () => {
    const born = carrying([], HELD, { carried: [OLD] })
    expect(await born.held()).toEqual({ kind: 'read', value: [OLD, NEW] })
    const other = { ...last({ readonlyMarks: [NEW] }), scope: 'the scope before' }
    const renewed = carrying([], [other, ...HELD], { carried: [OLD] })
    await renewed.refresh()
    expect(renewed.asked[0]?.since.carried).toEqual([NEW])
  })

  it('are written down again once it selected since, though nothing else came of it', async () => {
    const same = last({
      files: { read: '/x', write: [] },
      readonlyMarks: [OLD, NEW],
      selections: '1',
    })
    const settled = async (changes: readonly object[]) => {
      const w = carrying(changes, [...HELD, same])
      Object.assign(w.ports, {
        drbTargets: () => ({
          withhold: async ({ since, standing }: Asked) => ({
            kind: 'settled',
            carried: since.carried,
            standing: standing && { ...standing, files: { read: '/x', write: [] } },
          }),
        }),
      })
      return (await w.refresh()).kind
    }
    expect(await settled([toBlog])).toBe('refreshed')
    expect(await settled([toBlog, toBlog])).toBe('commit')
  })

  it('stay with a DRB that cannot be used, which reaches nothing', async () => {
    const w = carrying([toDrb('drb_1')], HELD)
    expect(await w.refresh()).toEqual({
      kind: 'commit',
      value: {
        state: 'unusable',
        drb: 'drb_1',
        reason: 'released',
        readonlyMarks: [NEW],
        selections: '1',
      },
    })
    expect(w.asked[0]).toMatchObject({ drb: 'drb_1', standing: null })
  })

  it('ask nobody while there can be none, and fail the step when they cannot be told', async () => {
    const none = carrying([], HELD)
    await none.refresh()
    expect(none.asked).toEqual([])
    const down = carrying([], HELD, { carried: [OLD] })
    Object.assign(down.ports, {
      drbTargets: () => ({
        withhold: async () => ({ kind: 'unavailable', diagnostic: 'the store is down' }),
      }),
    })
    const failure = { kind: 'unavailable', diagnostic: 'the store is down' }
    expect([await down.refresh(), await down.held()]).toEqual([failure, failure])
  })
})

async function holder() {
  const trust = createTestAuthorityPorts<string>()
  const runtime = createRuntimeContext({
    trust: { authority: trust.authority, bindings: trust.bindings },
  })
  trust.bind(SCOPE, access.tenant)
  const registered = {
    commit: { commit: 'directory-registration' },
    change: {
      kind: 'add' as const,
      creating: true,
      scope: SCOPE,
      tenant: access.tenant,
      key: KEY,
      basedOn: 0,
      required: true,
      parameters: undefined,
      bindings: [...workingDirectoryBindings],
      declaration: workingDirectoryDescriptor,
    },
  }
  /** The holder restores the scope from what the session log holds, as a starting process does. */
  async function restore(checkpoint: Readonly<{ step: string; value: WorkingDirectory }> | null) {
    const step = checkpoint === null ? null : stepOf(checkpoint.step, checkpoint.value)
    const begun = await runtime.beginReplay('holder', {
      scope: SCOPE,
      tenant: access.tenant,
      through: step?.commit ?? registered.commit,
      supersedes: null,
    })
    if (begun.kind !== 'replaying') throw new Error(JSON.stringify(begun))
    const finished = await runtime.finishReplay('holder', {
      replay: begun.replay,
      material: {
        registrations: [registered],
        checkpoints:
          step === null
            ? []
            : [
                {
                  commit: step.commit,
                  step: step.stepCommit.step,
                  blocks: [{ key: KEY, value: checkpoint!.value, updates: [] }],
                },
              ],
        end: null,
      },
    })
    if (finished.kind !== 'ready') throw new Error(JSON.stringify(finished))
  }
  async function apply(step: string, value: WorkingDirectory, after: { commit: string }) {
    const made = stepOf(step, value)
    return runtime.applyCommit('holder', {
      kind: 'step',
      commit: made.commit,
      after,
      tenant: access.tenant,
      stepCommit: made.stepCommit,
      executionEnded: false,
    })
  }
  async function read() {
    const issued = await runtime.issueEligibility('holder', {
      supersedes: null,
      scope: SCOPE,
      tenant: access.tenant,
      consumer: 'coordinator',
      principal: access.principal,
      keys: [KEY],
      bindings: [],
      registrationRevision: 1,
    })
    if (issued.kind !== 'issued') throw new Error(JSON.stringify(issued))
    const bound = await runtime.bind(issued.eligibility.id)
    if (bound.kind !== 'bound') throw new Error(JSON.stringify(bound))
    try {
      const result = await bound.reader.read([
        { need: workingDirectoryCallBinding.need.name, key: KEY },
      ])
      if (result.kind === 'missing') return `missing:${String(result.items[0]?.cause)}`
      if (result.kind !== 'success') return result.kind
      const [item] = result.value
      return item?.kind === 'value' ? item.value : item?.kind
    } finally {
      await bound.reader.end()
    }
  }
  return { runtime, restore, apply, read, registered }
}

function stepOf(step: string, value: WorkingDirectory) {
  const made = workingDirectoryStep({ ...access, scope: SCOPE, step, at: revisionOf(step), value })
  return { ...made, commit: contextStepCommit({ scope: SCOPE, operation: made.operation }) }
}

describe('the commit of a boundary in the holder (C1)', () => {
  it('is accepted from the coordinator, and the block reads its value', async () => {
    const h = await holder()
    try {
      await h.restore(null)
      expect(await h.read()).toBe('missing:no-value')
      const applied = await h.apply('step-1', attached(blog, '/srv/blog'), h.registered.commit)
      expect(applied.kind).toBe('applied')
      expect(await h.read()).toEqual(attached(blog, '/srv/blog'))
    } finally {
      await h.runtime.close()
    }
  })

  it('a rebuilt process reads the value of the last commit, not the selection made since', async () => {
    // The model's bad-recover-latest: recovery that takes the newest selection breaks ToldDirectory.
    const h = await holder()
    try {
      await h.restore({ step: 'step-1', value: attached(blog, '/srv/blog') })
      expect(await h.read()).toEqual(attached(blog, '/srv/blog'))
    } finally {
      await h.runtime.close()
    }
  })

  it('derives one operation for one value on one session revision, and another for anything else', () => {
    const at = (revision: number, value = attached(blog, '/a'), step = 'step-1') =>
      workingDirectoryStep({ ...access, scope: SCOPE, step, at: revisionOf(revision), value })
        .operation
    // An answer that was lost is taken back by the same operation on the same revision.
    expect(at(4)).toBe(at(4))
    expect(at(4, attached(blog, '/b'))).not.toBe(at(4))
    // Step numbers start again in each execution: a later run's first step is another boundary.
    expect(at(9)).not.toBe(at(4))
    const elsewhere = workingDirectoryStep({
      ...access,
      session: 'another-session' as SessionId,
      scope: SCOPE,
      step: 'step-1',
      at: revisionOf(4),
      value: attached(blog, '/a'),
    })
    expect(elsewhere.operation).not.toBe(at(4))
  })
})

describe('what the session log holds of the block', () => {
  const other = (records: Records[number]): Records[number] => {
    const text = JSON.stringify(records).replaceAll(KEY, 'session.other-block')
    return JSON.parse(text) as Records[number]
  }

  it('holds the block of its own key only, and its last commit only', () => {
    const value = attached(blog, '/srv/blog')
    expect(heldBlock([registration(true)], SCOPE, KEY)).toEqual({ kind: 'held', committed: null })
    expect(heldBlock([other(registration(true))], SCOPE, KEY)).toEqual({ kind: 'not-held' })
    const records = [registration(true), committed('step-1', value)]
    expect(
      heldBlock([...records, other(committed('step-2', attached(shop, '/x')))], SCOPE, KEY),
    ).toEqual({
      kind: 'held',
      committed: { value },
    })
    expect(heldBlock([...records, other(registration(false))], SCOPE, KEY)).toEqual({
      kind: 'held',
      committed: { value },
    })
  })

  it('commits the value at the boundary of a session whose log has no context records yet', async () => {
    const b = boundary()
    const none = { creation: { workspace: null, workspaceAttachment: null }, changes: [] } as never
    expect(await b.at(none)).toEqual({ kind: 'refreshed' })
  })
})

describe('the step commit a boundary writes', () => {
  it('is the coordinator writing the whole value, at a revision, with its basis, not ending the execution', () => {
    const value = attached(blog, '/srv/blog')
    const command = workingDirectoryCommand({
      ...access,
      scope: SCOPE,
      step: 'step-3',
      at: revisionOf(7),
      value,
    })
    const operation = deriveSessionOperation({
      kind: 'context-step',
      session: access.session,
      scope: SCOPE.ref,
      at: '7',
      value:
        command.input.declaration.kind === 'context-step-commit'
          ? command.input.declaration.basis.digest
          : '',
    })
    expect(command.input.expected).toBe(revisionOf(7))
    expect(command.input.operation).toBe(operation)
    const { declaration } = command.input
    if (declaration.kind !== 'context-step-commit') throw new Error(declaration.kind)
    expect(declaration.basis.digest).toMatch(/^sha256:[0-9a-f]{64}$/u)
    const step = decodeStep(declaration.updates)
    expect(step.commit).toEqual(contextStepCommit({ scope: SCOPE, operation }))
    expect(step.executionEnded).toBe(false)
    expect(step.stepCommit.step).toEqual({ step: 'step-3' })
    expect(step.stepCommit.committed).toEqual([
      {
        key: KEY,
        value,
        updates: [
          {
            origin: { origin: expect.any(String) },
            key: KEY,
            update: value,
            writer: 'coordinator',
          },
        ],
      },
    ])
  })
})

describe('the declaration of the working directory block', () => {
  it('is a required stateful block the coordinator writes at step boundaries, checkpointed', () => {
    expect(workingDirectoryDescriptor).toMatchObject({
      key: 'session.working-directory',
      consumers: ['model', 'coordinator', 'extension'],
      required: true,
      disclosure: 'eligibility-checked',
      carriesPrevious: true,
      volatility: 'per-step',
      kind: 'stateful',
      writers: ['coordinator'],
      persistence: 'checkpointed',
      singleWriterPerStep: true,
    })
    const value = attached(blog, '/srv/blog')
    expect(workingDirectoryDescriptor.reduce(undefined, value)).toEqual(value)
    expect(() => workingDirectoryDescriptor.reduce(undefined, { state: 'elsewhere' })).toThrow()
    // A value that does not say how far file requests reach is not a value of this block.
    expect(() =>
      workingDirectoryDescriptor.reduce(undefined, { state: 'default', directory: '/srv' }),
    ).toThrow()
    expect(workingDirectoryBindings).toEqual([
      workingDirectoryModelBinding,
      workingDirectoryCallBinding,
    ])
  })
})
