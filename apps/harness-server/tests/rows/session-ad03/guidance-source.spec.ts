import { lstat, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { DrbPlace } from '@omne-harness/session-adapters'
import type { InstanceStanding } from '@omne-harness/session-adapters/cordis'
import { creation, sessionId, testingWorkspace } from '@omne-harness/session-contract/testing'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { fixtureTenant } from '../../entry/support.ts'
import { readWorkspaceGuidance } from '../../../src/rows/session-ad03/workspace-guidance.ts'

const WORKSPACE = 'wsp_c0nf0rmance000000000000000'
const visitTo = (instance: string, ...directories: readonly string[]) => ({
  workspace: WORKSPACE,
  instance,
  generation: '0',
  directories,
})

it('distinguishes a missing rule in a verified directory from an unverified parent', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'guidance-path-')))
  onTestFinished(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'workspace')
  const peer = join(base, 'peer')
  const child = join(root, 'visited')
  await mkdir(root)
  await mkdir(child)
  await mkdir(peer)
  const scope = decodeScopeRef({ ref: 'session-scope:guidance' })
  if ('failure' in scope) throw new Error('fixture scope')
  const binding = {
    state: 'attached' as const,
    workspace: WORKSPACE,
    instance: 'instance',
    directory: root,
    files: { read: root, write: root },
  }
  const input = {
    tenant: fixtureTenant('a'),
    principal: 'reader',
    session: sessionId('scope'),
    scope: scope.ok,
    snapshot: {
      creation: creation({
        workspace: testingWorkspace(WORKSPACE),
        workspaceAttachment: { instance: 'instance', basis: 'b' },
      }),
      changes: [],
      contextRecords: [],
      workspaceVisits: [visitTo('instance', child)],
    },
  }
  const stat = await lstat(root, { bigint: true })
  const rootIdentity = `${stat.dev}:${stat.ino}`
  const foreign = await lstat(peer, { bigint: true })
  const read = async (from = input, identity = rootIdentity) => {
    const stands = async () => ({ kind: 'stands', root, rootIdentity: identity }) as const
    const { workspaces } = await readWorkspaceGuidance(from, binding, stands)
    const [only, ...rest] = workspaces
    expect(rest).toEqual([])
    if (only?.state !== 'attached') throw new Error('the only workspace is not told of')
    return only
  }
  expect((await read(input, `${foreign.dev}:${foreign.ino}`)).unread?.[0]?.path).toBe('AGENTS.md')
  const none = await read()
  expect(none).toMatchObject({ absent: ['AGENTS.md', 'visited/AGENTS.md'], sources: [] })
  expect(none.unread).toBeUndefined()
  const alias = join(root, 'VISITED')
  const aliasStat = await lstat(alias, { bigint: true }).catch(() => null)
  const registeredStat = await lstat(child, { bigint: true })
  if (aliasStat?.ino === registeredStat.ino && aliasStat.dev === registeredStat.dev) {
    await writeFile(join(child, 'AGENTS.md'), 'case-preserved source')
    const visitedAs = (directories: string[]) => ({
      ...input,
      snapshot: {
        ...input.snapshot,
        workspaceVisits: [visitTo('instance', ...directories)],
      },
    })
    for (const directories of [[alias, child], [alias]]) {
      const { sources } = await read(visitedAs(directories))
      expect(sources.map(source => source.path)).toEqual(['visited/AGENTS.md'])
    }
  }
  await rm(child, { recursive: true })
  await symlink(peer, child, 'dir')
  const beyond = [{ path: 'visited/AGENTS.md', reason: 'denied' }]
  expect((await read()).unread).toMatchObject(beyond)
  await writeFile(join(peer, 'AGENTS.md'), 'other workspace')
  expect((await read()).unread).toMatchObject(beyond)
})

describe('a directory that was entered and is there no more', () => {
  const setup = async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'guidance-gone-')))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    await writeFile(join(root, 'AGENTS.md'), 'of the root')
    const entered = join(root, '.work', 'draft')
    await mkdir(entered, { recursive: true })
    const { dev, ino } = await lstat(root, { bigint: true })
    const scope = decodeScopeRef({ ref: 'session-scope:guidance' })
    if ('failure' in scope) throw new Error('fixture scope')
    const input = {
      tenant: fixtureTenant('a'),
      principal: 'reader',
      session: sessionId('scope'),
      scope: scope.ok,
      snapshot: {
        creation: creation({
          workspace: testingWorkspace(WORKSPACE),
          workspaceAttachment: { instance: 'instance', basis: 'b' },
        }),
        changes: [],
        contextRecords: [],
        workspaceVisits: [visitTo('instance', entered)],
      },
    }
    const binding = {
      state: 'attached' as const,
      workspace: WORKSPACE,
      instance: 'instance',
      directory: root,
      files: { read: root, write: root },
    }
    const read = async () => {
      const stands = async () => ({ kind: 'stands', root, rootIdentity: `${dev}:${ino}` }) as const
      const { workspaces } = await readWorkspaceGuidance(input, binding, stands)
      const [only] = workspaces
      if (only?.state !== 'attached') throw new Error('the only workspace is not told of')
      return only
    }
    return { root, read }
  }
  const paths = ['.work/AGENTS.md', '.work/draft/AGENTS.md']

  it('has no rules: that is not a file nobody can read', async () => {
    const { root, read } = await setup()
    await rm(join(root, '.work'), { recursive: true })
    const gone = await read()
    expect(gone.unread).toBeUndefined()
    expect(gone.absent).toEqual(paths)
    expect(gone.sources.map(({ text }) => text)).toEqual(['of the root'])
  })

  it('has none either where a file took its place', async () => {
    const { root, read } = await setup()
    await rm(join(root, '.work'), { recursive: true })
    await writeFile(join(root, '.work'), 'a file now')
    const gone = await read()
    expect(gone.unread).toBeUndefined()
    expect(gone.absent).toEqual(paths)
  })

  it('says nothing is absent once the workspace itself is gone', async () => {
    const { root, read } = await setup()
    await rm(root, { recursive: true })
    const { absent, unread } = await read()
    expect(absent).toEqual([])
    expect(unread?.length).toBeGreaterThan(0)
  })
})

describe('several workspaces', () => {
  type Standing = Awaited<ReturnType<InstanceStanding>>
  /** Directories under one base, each a workspace of its own; `rules` writes an AGENTS.md in one. */
  async function several() {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'guidance-several-')))
    onTestFinished(() => rm(base, { recursive: true, force: true }))
    const names: string[] = []
    const idOf = (name: string) => {
      if (!names.includes(name)) names.push(name)
      return `wsi_${String(names.indexOf(name)).padStart(26, '0')}`
    }
    const over = new Map<string, Standing>()
    const asked: string[] = []
    const stands: InstanceStanding = async ({ instance }) => {
      const name = names[Number(instance.slice(4))]!
      asked.push(name)
      const told = over.get(name)
      if (told !== undefined) return told
      const root = join(base, name)
      const stat = await lstat(root, { bigint: true })
      return { kind: 'stands', root, rootIdentity: `${stat.dev}:${stat.ino}` }
    }
    const rules = async (...path: readonly string[]) => {
      await mkdir(join(base, ...path), { recursive: true })
      await writeFile(join(base, ...path, 'AGENTS.md'), path.join('/'))
    }
    const spoil = (name: string) =>
      writeFile(join(base, name, 'AGENTS.md'), new Uint8Array([0xff, 0xfe]))
    const place = (instance: string, directory?: string): DrbPlace => ({
      member: instance,
      name: directory ?? instance,
      purpose: '',
      main: false,
      writable: true,
      state: 'usable',
      directory: join(base, instance, directory ?? ''),
      files: {},
      ref: {
        kind: 'workspace',
        identity: WORKSPACE,
        scope: { instance: idOf(instance), ...(directory === undefined ? {} : { directory }) },
      },
    })
    const scope = decodeScopeRef({ ref: 'session-scope:guidance' })
    if ('failure' in scope) throw new Error('fixture scope')
    const read = async (places: readonly DrbPlace[], visits: ReturnType<typeof visitTo>[] = []) => {
      const input = {
        tenant: fixtureTenant('a'),
        principal: 'reader',
        session: sessionId('scope'),
        scope: scope.ok,
        snapshot: {
          creation: creation({ drb: { drb: 'd', basis: 'b' } }),
          changes: [],
          contextRecords: [],
          workspaceVisits: visits,
        },
      }
      const value = { state: 'drb', drb: 'd', places, files: {} } as const
      const { workspaces } = await readWorkspaceGuidance(input, value, stands)
      return workspaces.map(each =>
        each.state === 'lacking'
          ? `${each.name} is lacking: ${each.reason}`
          : [
              `${each.name}:`,
              ...each.sources.map(({ text }) => text),
              ...(each.unread ?? []).map(({ path, diagnostic }) => `not ${path}: ${diagnostic}`),
            ].join(' '),
      )
    }
    const entered = (name: string, ...path: readonly string[]) =>
      visitTo(idOf(name), join(base, ...path))
    return { over, asked, rules, spoil, place, read, entered }
  }

  it('gives each in the order of its members, its root before the directories entered in it, and asks for the standing of each', async () => {
    const w = await several()
    for (const path of [['docs'], ['docs', 'a'], ['docs', 'a', 'b'], ['shop'], ['shop', 'x']])
      await w.rules(...path)
    const visits = [w.entered('docs', 'docs/a/b'), w.entered('shop', 'x')]
    expect(await w.read([w.place('shop'), w.place('docs')], visits)).toEqual([
      'shop: shop',
      'docs: docs docs/a docs/a/b',
    ])
    expect(w.asked).toEqual(['shop', 'docs'])
  })

  it('takes a directory that is attached by itself for one that was entered, once for one workspace', async () => {
    const w = await several()
    for (const path of [['shop'], ['shop', 'x'], ['shop', 'y'], ['docs']]) await w.rules(...path)
    const places = [w.place('shop', 'x'), w.place('docs'), w.place('shop', 'y')]
    expect(await w.read(places)).toEqual(['x: shop shop/x shop/y', 'docs: docs'])
  })

  it('gives a file that two of them reach once, where it is reached first', async () => {
    const w = await several()
    await w.rules('shop')
    await w.rules('shop', 'inner')
    const inner = 'shop/inner'
    const visits = [w.entered('shop', inner)]
    expect(await w.read([w.place('shop'), w.place(inner)], visits)).toEqual([
      'shop: shop shop/inner',
      'shop/inner:',
    ])
    // Entered only as the inner one: the outer one did not get there, and does not take it.
    expect(await w.read([w.place('shop'), w.place(inner)], [w.entered(inner, inner)])).toEqual([
      'shop: shop',
      'shop/inner: shop/inner',
    ])
    expect(await w.read([w.place(inner), w.place('shop')], visits)).toEqual([
      'shop/inner: shop/inner',
      'shop: shop',
    ])
  })

  it('reads nothing of one without standing, names one that cannot be told or used, and gives the others', async () => {
    const w = await several()
    for (const name of ['shop', 'docs', 'api']) await w.rules(name)
    w.over.set('shop', { kind: 'refused', reason: 'not-permitted' })
    w.over.set('docs', { kind: 'unavailable', diagnostic: 'the owner is away' })
    const { member, name, purpose, main, writable } = w.place('gone')
    const gone = { member, name, purpose, main, writable, state: 'missing', reason: 'off' } as const
    const feed = { ...w.place('feed'), ref: { kind: 'feed', identity: 'f' } }
    expect(await w.read([w.place('shop'), w.place('docs'), gone, feed, w.place('api')])).toEqual([
      'shop is lacking: not-permitted',
      'docs: not AGENTS.md: the owner is away',
      'gone is lacking: off',
      'api: api',
    ])
  })

  it('gives what it can of one that has a file nobody can read', async () => {
    const w = await several()
    await w.rules('shop', 'x')
    await w.rules('shop')
    await w.spoil('shop')
    const [told] = await w.read([w.place('shop')], [w.entered('shop', 'shop/x')])
    expect(told).toMatch(/^shop: shop\/x not AGENTS\.md: /u)
  })
})
