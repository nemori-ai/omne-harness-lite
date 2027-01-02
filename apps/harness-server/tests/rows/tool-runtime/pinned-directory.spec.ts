import { noSandbox } from '../../support/tool-places.ts'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { workingDirectorySchema } from '@omne-harness/session-adapters'
import type { ToolCallDirectory } from '@omne-harness/tool-contract'
import type { Verification } from '@omne-harness/workspace-contract'
import type { ReleaseToolIdentity } from '../../../src/rows/tool-runtime/access.ts'
import type { Contribution, ResourceKind } from '@omne-harness/drb-contract'
import { withinScope, type FilesScope } from '@omne-harness/execution-environment-contract'
import { pinnedFiles, type ToolCallRoot } from '@omne-harness/tool-contract'
import { directoryInDrb } from '../../../src/entry/tool-requests.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { admittedDirectory } from '../../../src/rows/tool-runtime/call-standing.ts'
import { callOfFiles } from '../../support/files-request.ts'
import { createReleaseEnvironment } from '../../../src/rows/tool-runtime/environment.ts'
import { callKeyOf, toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const base = realpathSync(mkdtempSync(join(tmpdir(), 'pinned-directory-')))
afterAll(() => rmSync(base, { recursive: true, force: true }))
const rootOf = (name: string) => {
  const root = join(base, name)
  mkdirSync(root, { recursive: true })
  return root
}
const [BLOG, SHOP] = [rootOf('blog'), rootOf('shop')] as [string, string]

const parsed = workspaceCodec.parse('wsp_00000000000000000000000001')
if (!parsed.ok) throw new Error('fixture workspace')
const INSTANCE = `wsi_${'0'.repeat(26)}`
const attachedTo = (path: string): Extract<ToolCallDirectory, { path: string }> => ({
  path,
  roots: [{ path, workspace: { id: parsed.value, instance: INSTANCE, root: path } }],
})
const attachable = (directory: string): Verification =>
  ({ kind: 'attachable', directory }) as Verification

function asking(answer: Verification | 'absent') {
  const asked: unknown[] = []
  const workspaces = () =>
    answer === 'absent'
      ? undefined
      : {
          verify: async (...input: unknown[]) => {
            asked.push(input)
            return answer
          },
        }
  const admitted = (directory?: ToolCallDirectory) =>
    admittedDirectory(
      { workspaces: workspaces as never, kinds: () => undefined },
      {
        principal: 'work',
        tenant: TENANT,
        request: directory === undefined ? {} : { directory },
      },
    )
  return { admitted, asked, workspaces }
}

type Admitted = Awaited<ReturnType<typeof admittedDirectory>>
const into = (directory: ToolCallDirectory) => ({
  ok: { directory, standing: directory.roots },
})
/** Which of these paths a call may write, and which roots stand; a failure as it is. */
function reachOf(admitted: Admitted, ...paths: readonly string[]) {
  if ('failure' in admitted) return admitted
  const files: FilesScope = pinnedFiles(admitted.ok.directory)
  return {
    standing: admitted.ok.standing.map(({ path }) => path),
    writes: paths.filter(path => withinScope(files, 'write', path, 'posix')),
  }
}

const down = (dependency: string, diagnostic: string) => ({
  failure: { kind: 'unavailable', dependency, diagnostic },
})

describe('the directory a call is admitted into before its placement', () => {
  it('is the pinned directory, asked of nobody, when the call belongs to no workspace', async () => {
    const w = asking('absent')
    const plain = { path: BLOG, roots: [] }
    expect(await w.admitted(plain)).toEqual(into(plain))
    for (const files of [{}, { read: [], write: [] }, { except: [{ root: SHOP }] }]) {
      const none = { ...plain, files: files as FilesScope }
      expect(await w.admitted(none)).toEqual(into(none))
    }
    expect(w.asked).toEqual([])
  })

  it('cannot be told when an earlier version wrote the call down with the directories of its DRB and not with what gave them', async () => {
    const both = [BLOG, SHOP]
    const w = asking(attachable(BLOG))
    for (const files of [{ read: both, write: both }, { read: both, write: [] }, { read: BLOG }])
      expect(await w.admitted({ path: BLOG, roots: [], files })).toEqual(
        down('workspace', 'the call does not say what its directories were attached from'),
      )
  })

  it('is the pinned directory when the workspace owner says the tenant can still work there', async () => {
    const w = asking(attachable(BLOG))
    expect(await w.admitted(attachedTo(BLOG))).toEqual(into(attachedTo(BLOG)))
    expect(w.asked).toEqual([
      [
        { principal: 'work', tenant: TENANT },
        { workspace: parsed.value, instance: INSTANCE },
      ],
    ])
  })

  it.each<[string, Verification]>([
    [
      'the tenant is no longer permitted in the workspace',
      { kind: 'not-permitted' } as Verification,
    ],
    ['the instance now stands in another directory than the pinned one', attachable(SHOP)],
  ])('is let into nothing when %s', async (_name, answer) => {
    const admitted = await asking(answer).admitted(attachedTo(BLOG))
    expect(reachOf(admitted, BLOG, join(BLOG, 'a'), SHOP)).toEqual({ standing: [], writes: [] })
  })

  it.each<[string, Verification | 'absent', ToolCallDirectory | undefined, unknown]>([
    [
      'unavailable when the request pins no directory',
      attachable(BLOG),
      undefined,
      down('working-directory', 'the request pins no working directory'),
    ],
    [
      'unavailable, with the reason, when the instance is unavailable',
      { kind: 'instance-unavailable', reason: 'not-found' } as Verification,
      attachedTo(BLOG),
      down('workspace', 'the instance of the call is unavailable: not-found'),
    ],
    [
      'unavailable when the workspace owner cannot verify',
      { kind: 'unavailable' } as Verification,
      attachedTo(BLOG),
      down('workspace', 'the workspace owner could not verify the call'),
    ],
    [
      'unavailable when the workspace owner is not installed',
      'absent',
      attachedTo(BLOG),
      down('workspace', 'the workspace of the call cannot be asked about'),
    ],
    [
      'unavailable when the pinned instance is not an instance identity',
      attachable(BLOG),
      {
        path: BLOG,
        roots: [{ path: BLOG, workspace: { id: parsed.value, instance: 'nope', root: BLOG } }],
      },
      down('workspace', 'the workspace of the call cannot be asked about'),
    ],
  ])('is %s', async (_name, answer, directory, expected) => {
    expect(await asking(answer).admitted(directory)).toEqual(expected)
  })
})

describe('a call with several roots', () => {
  const [ONE, TWO] = [1, 2].map(n => `wsi_${String(n).padStart(26, '0')}`) as [string, string]
  const rootOf = (instance: string, root: string, path = root) => ({
    path,
    workspace: { id: parsed.value, instance, root },
  })
  const lets = (path: string) => ({ files: { read: path, write: path } })
  const both = {
    path: BLOG,
    roots: [
      { ...rootOf(ONE, BLOG), ...lets(BLOG) },
      { ...rootOf(TWO, SHOP), ...lets(SHOP) },
    ],
    files: { read: [BLOG, SHOP], write: [BLOG, SHOP] },
  }
  const answering = (answers: Record<string, Verification>) => {
    const asked: string[] = []
    const verify = async (_: unknown, { instance }: { instance: string }) => {
      asked.push(instance)
      return answers[instance]
    }
    const admitted = (directory: ToolCallDirectory) =>
      admittedDirectory(
        { workspaces: (() => ({ verify })) as never, kinds: () => undefined },
        { principal: 'work', tenant: TENANT, request: { directory } },
      )
    return { asked, admitted }
  }
  const denied = { kind: 'not-permitted' } as Verification

  it('is asked of each, and let in when every one stands', async () => {
    const w = answering({ [ONE]: attachable(BLOG), [TWO]: attachable(SHOP) })
    expect(await w.admitted(both)).toEqual(into(both))
    expect(w.asked).toEqual([ONE, TWO])
  })

  const away = { kind: 'unavailable' } as Verification
  it.each([
    ['the first is not permitted', { [ONE]: denied, [TWO]: attachable(SHOP) }, SHOP],
    ['the second is not permitted', { [ONE]: attachable(BLOG), [TWO]: denied }, BLOG],
    ['the second stands elsewhere', { [ONE]: attachable(BLOG), [TWO]: attachable(BLOG) }, BLOG],
    ['the second cannot be told', { [ONE]: attachable(BLOG), [TWO]: away }, BLOG],
  ])('is let into the others alone when %s', async (_, answers, left) => {
    const admitted = await answering(answers).admitted(both)
    expect(reachOf(admitted, BLOG, SHOP)).toEqual({ standing: [left], writes: [left] })
  })

  it('is let into nothing when none stands, and cannot be answered when one of those could not be told', async () => {
    const none = await answering({ [ONE]: denied, [TWO]: denied }).admitted(both)
    expect(reachOf(none, BLOG, SHOP)).toEqual({ standing: [], writes: [] })
    expect(await answering({ [ONE]: denied, [TWO]: away }).admitted(both)).toEqual(
      down('workspace', 'the workspace owner could not verify the call'),
    )
  })

  it('is asked for the root of the instance when only a part of it is attached', async () => {
    const part = { path: BLOG, roots: [rootOf(ONE, base, BLOG)] }
    expect(await answering({ [ONE]: attachable(base) }).admitted(part)).toEqual(into(part))
    const moved = await answering({ [ONE]: attachable(BLOG) }).admitted(part)
    expect(reachOf(moved, BLOG)).toEqual({ standing: [], writes: [] })
  })

  it('asks the kind of what is no workspace whether it still gives the directory, and takes no answer for one it could not get', async () => {
    const root: ToolCallRoot = {
      path: SHOP,
      workspace: null,
      ...lets(SHOP),
      source: JSON.stringify({ kind: 'test.page', identity: 'p1' }),
    }
    const pinned = { ...both, roots: [both.roots[0]!, root] }
    const gives = (directory: string): Contribution => ({
      roots: [{ directory, name: 'p', writable: true, scope: null }],
      layer: [],
    })
    const asked: unknown[] = []
    const admitted = (contributes?: () => Promise<Contribution>) =>
      admittedDirectory(
        {
          workspaces: () => ({ verify: async () => attachable(BLOG) }) as never,
          kinds: () => ({
            lookup: name =>
              contributes === undefined
                ? { kind: 'absent' }
                : {
                    kind: 'registered',
                    resource: {
                      contributes: async (ref: unknown, asker: unknown) => {
                        asked.push([name, ref, asker])
                        return contributes()
                      },
                    } as unknown as ResourceKind,
                  },
          }),
        },
        { principal: 'work', tenant: TENANT, request: { directory: pinned } },
      )
    expect(await admitted(async () => gives(SHOP))).toEqual(into(pinned))
    expect(asked).toEqual([
      [
        'test.page',
        { kind: 'test.page', identity: 'p1' },
        { tenant: drbTenantOf(TENANT), principal: 'work' },
      ],
    ])
    for (const answer of [
      async () => gives(join(base, 'elsewhere')),
      async () => ({ roots: [], layer: [] }),
      () => Promise.reject(new Error('gone')),
      undefined,
    ])
      expect(reachOf(await admitted(answer), BLOG, SHOP)).toEqual({
        standing: [BLOG],
        writes: [BLOG],
      })
    // One that never answers is not waited for, nor taken to have said yes.
    vi.useFakeTimers()
    try {
      const late = admitted(() => new Promise(() => {}))
      await vi.advanceTimersByTimeAsync(10_000)
      expect(reachOf(await late, BLOG, SHOP)).toEqual({ standing: [BLOG], writes: [BLOG] })
    } finally {
      vi.useRealTimers()
    }
  })

  it('is never let into a directory of a block written before a place said what it is: nobody can be asked, whatever the owners would say', async () => {
    const at = (member: string, directory: string) => ({
      member,
      directory,
      files: { read: directory, write: directory },
    })
    // As revision 4 commits a DRB of two workspaces.
    const written = {
      state: 'drb',
      drb: 'drb_1',
      roots: [at('m1', BLOG), at('m2', SHOP)],
      directory: BLOG,
      files: both.files,
    }
    const value = workingDirectorySchema.parse(written)
    if (value.state !== 'drb') throw new Error('not read')
    const pinned = directoryInDrb(value)
    expect(pinned.roots.map(({ path }) => path)).toEqual([BLOG, SHOP])
    const w = answering({ [ONE]: attachable(BLOG), [TWO]: attachable(SHOP) })
    expect(await w.admitted(pinned)).toEqual(
      down('workspace', `what is attached at ${BLOG} cannot be asked about`),
    )
  })

  it.each([null, { id: parsed.value, instance: ONE }])(
    'cannot be answered for a directory of a form that is not read: %o',
    async workspace => {
      const earlier = { path: BLOG, workspace, files: {} } as unknown as ToolCallDirectory
      const w = answering({ [ONE]: attachable(BLOG) })
      expect(await w.admitted(earlier)).toMatchObject({
        failure: { kind: 'unavailable', dependency: 'working-directory' },
      })
      expect(w.asked).toEqual([])
    },
  )
})

describe('the fence of a call is the directory pinned in its own request', () => {
  const decoded = decodeScopeRef({ ref: 'session-scope:pinned-directory' })
  if ('failure' in decoded) throw new Error('fixture scope')
  const scope = decoded.ok

  function world(answer: Verification | 'absent' = 'absent') {
    const holder = toolRuntimeHolder({ root: {} } as unknown as Context)
    // A principal named `stranger` is verified and is not the work principal of a session.
    const identity = {
      caller: async (principal: unknown) => ({
        kind: principal === 'stranger' ? 'denied' : 'session',
      }),
    } as never
    const { workspaces, asked } = asking(answer)
    const settled: unknown[] = []
    const { input } = createReleaseEnvironment(holder, identity as ReleaseToolIdentity, {
      places: noSandbox,
      checkArguments: async () => ({ kind: 'valid' }),
      workspaces: workspaces as never,
      kinds: () => undefined,
      commitAttempts: 1,
      schemaProvider: () => null,
      settledIn: instance => settled.push(instance),
    })
    const bind = (
      call: string,
      directory: ToolCallDirectory | undefined,
      environment?: object | null,
    ) =>
      input.plan.binding({
        principal: 'work',
        tenant: TENANT,
        call,
        preparation: { tenant: TENANT, call, operation: `prepare-${call}` },
        request: {
          requesterScope: scope,
          ...callOfFiles(environment),
          ...(directory === undefined ? {} : { directory }),
        },
      } as never)
    const read = (origin: unknown, path: string, principal = 'work') =>
      input.plan.guard.authorize('files', 'read', {
        requestId: 'r',
        access: { principal, tenant: TENANT },
        origin,
        path,
      } as never)
    const name = (origin: unknown, path: string, principal = 'work') =>
      input.naming.name({
        principal,
        tenant: TENANT,
        origin,
        binding: { kind: 'host_machine' },
        operation: 'read',
        path,
        role: 'object',
      } as never)
    return { bind, read, name, asked, holder, settled }
  }

  it('keeps two calls apart: each reads under its own directory and not under the other', async () => {
    const w = world()
    const blog = await w.bind('call-blog', { path: BLOG, roots: [] })
    const shop = await w.bind('call-shop', { path: SHOP, roots: [] })
    if ('failure' in blog || 'failure' in shop) throw new Error('binding')
    expect(await w.read(blog.ok.origin, join(BLOG, 'a.txt'))).toBe('authorized')
    expect(await w.read(shop.ok.origin, join(SHOP, 'a.txt'))).toBe('authorized')
    expect(await w.read(blog.ok.origin, join(SHOP, 'a.txt'))).toBe('notAuthorized')
    expect(await w.read(shop.ok.origin, join(BLOG, 'a.txt'))).toBe('notAuthorized')
    // A settled call leaves no fence behind: its origin authorizes nothing, the other call's still does.
    for (const settle of w.holder.settled) settle(callKeyOf(TENANT, 'call-blog'))
    expect(await w.read(blog.ok.origin, join(BLOG, 'a.txt'))).toBe('notAuthorized')
    expect(await w.read(shop.ok.origin, join(SHOP, 'a.txt'))).toBe('authorized')
  })

  it('says once that a call settled in the instance it is pinned to, and nothing of one in no workspace', async () => {
    const w = world(attachable(BLOG))
    const pinned = attachedTo(BLOG)
    await w.bind('call-blog', pinned)
    await w.bind('call-shop', { path: SHOP, roots: [] })
    await w.bind('call-idle', pinned, null as never)
    expect(w.settled).toEqual([])
    for (const call of ['call-blog', 'call-blog', 'call-shop', 'call-idle'])
      for (const settle of w.holder.settled) settle(callKeyOf(TENANT, call))
    expect(w.settled).toEqual([INSTANCE])
  })

  it('names a host object only inside the directory of its call, and only for the work principal of a session', async () => {
    const w = world()
    const blog = await w.bind('call-blog', { path: BLOG, roots: [] })
    if ('failure' in blog) throw new Error('binding')
    const denied = { failure: { kind: 'denied', action: 'name-host-object' } }
    expect(await w.name(blog.ok.origin, BLOG)).toHaveProperty('ok')
    expect(await w.name(blog.ok.origin, '.')).toHaveProperty('ok')
    expect(await w.name(blog.ok.origin, SHOP)).toEqual(denied)
    expect(await w.name(blog.ok.origin, join(BLOG, '..', 'shop'))).toEqual(denied)
    expect(await w.name(blog.ok.origin, BLOG, 'stranger')).toEqual(denied)
    expect(await w.name('tool:unknown:origin', BLOG)).toEqual(denied)
    // A link is named as the object it is, in the directory; what it points to is not followed.
    symlinkSync(SHOP, join(BLOG, 'to-shop'))
    expect(await w.name(blog.ok.origin, join(BLOG, 'to-shop'))).toHaveProperty('ok')
    // The guard refuses the same stranger a path the call itself may read.
    expect(await w.read(blog.ok.origin, join(BLOG, 'a.txt'), 'stranger')).toBe('notAuthorized')
  })

  it('binds a call whose tenant is no longer permitted, and fences it into nothing: the plan does not fail', async () => {
    const refused = world({ kind: 'not-permitted' } as Verification)
    const bound = await refused.bind('call-refused', attachedTo(BLOG))
    if ('failure' in bound) throw new Error(JSON.stringify(bound.failure))
    expect(await refused.read(bound.ok.origin, join(BLOG, 'a.txt'))).toBe('notAuthorized')
    expect(await refused.name(bound.ok.origin, BLOG)).toEqual({
      failure: { kind: 'denied', action: 'name-host-object' },
    })
    expect(refused.asked).toHaveLength(1)
    const moved = world(attachable(SHOP))
    const elsewhere = await moved.bind('call-moved', attachedTo(BLOG))
    if ('failure' in elsewhere) throw new Error(JSON.stringify(elsewhere.failure))
    for (const directory of [BLOG, SHOP])
      expect(await moved.read(elsewhere.ok.origin, join(directory, 'a.txt'))).toBe('notAuthorized')
  })

  it('binds nothing for a call that works in an environment and pins no directory', async () => {
    expect(await world().bind('call-bare', undefined)).toEqual(
      down('working-directory', 'the request pins no working directory'),
    )
  })

  it('asks the workspace owner once for a placement, which gives back what it was let into, and again for the next one', async () => {
    const w = world(attachable(BLOG))
    const first = await w.bind('call-1', attachedTo(BLOG))
    expect(first).toMatchObject({ ok: { admitted: into(attachedTo(BLOG)).ok } })
    expect(await w.bind('call-1', attachedTo(BLOG))).toEqual(first)
    expect(w.asked).toHaveLength(1)
    await w.bind('call-2', attachedTo(BLOG))
    expect(w.asked).toHaveLength(2)
  })

  it('needs no directory for a tool that works in no environment, and fences it into nothing', async () => {
    const w = world()
    const bound = await w.bind('call-plain', undefined, null as never)
    if ('failure' in bound) throw new Error(JSON.stringify(bound.failure))
    expect(await w.read(bound.ok.origin, join(BLOG, 'a.txt'))).toBe('notAuthorized')
  })
})
