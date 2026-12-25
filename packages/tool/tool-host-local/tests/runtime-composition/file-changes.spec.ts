import { afterEach, expect, it } from 'vitest'
import {
  resolveToolInvocationRef,
  type ToolCallDirectory,
  type ToolFileTouches,
  type ToolInvocationRef,
} from '@omne-harness/tool-contract'
import { testingWorkspace } from '@omne-harness/tool-contract/testing'
import type { FileChangeKeeper } from '../../src/change-telling.ts'
import { rememberFileTouches, type FileTouches } from '../../src/file-touches.ts'
import { accepted, CONVERGES_MS, fixture, unbox, type Author } from './fixture.ts'

type World = Awaited<ReturnType<typeof fixture>>
const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0)) await close()
})

const pinned: ToolCallDirectory = {
  path: '/w',
  roots: [
    {
      path: '/w',
      workspace: {
        id: testingWorkspace('wsp_00000000000000000000000001'),
        instance: 'wsi_1',
        root: '/w',
      },
    },
  ],
}
const removed = { kind: 'removed', atMs: 1, path: 'a', isDirectory: false, before: null } as const
const CHANGED: ToolFileTouches = {
  instances: [{ workspace: 'wsp_1', instance: 'wsi_1', files: [removed] }],
  isWhole: true,
}

function keeping() {
  const told: string[] = []
  const down = { isDown: false, isAway: false }
  const answer = async (what: string) => {
    if (down.isAway) return new Promise<never>(() => undefined)
    if (down.isDown) return 'down'
    told.push(what)
    return null
  }
  const keeper: FileChangeKeeper = {
    changed: (_, { instance, files }) =>
      answer(`${instance}:${files.map(({ path }) => path).join()}`),
    missed: (_, { instance }) => answer(`${instance}?`),
  }
  return { keeper, told, down }
}

function touching(touches: ToolFileTouches | undefined, held?: Promise<string>): Author {
  return async (value, environment) => {
    rememberFileTouches(environment, { receipt: () => touches } as unknown as FileTouches)
    return held ?? `answer:${value}`
  }
}

/** Without the poll a call goes on only when somebody wakes it. */
async function open(author: Author, keeper: FileChangeKeeper, isPolled = false): Promise<World> {
  const none = undefined
  const world = await fixture(
    author,
    none,
    none,
    none,
    none,
    none,
    none,
    base => (isPolled ? base : { ...base, driverRetryDelayMs: 60_000 }),
    none,
    none,
    none,
    none,
    keeper,
  )
  closing.push(() => world.plugins.close())
  return world
}

async function called(world: World, value: string) {
  const invocation = world.invocation(value)
  const request = { ...invocation.request, directory: pinned }
  const reference = accepted(await world.api.invoke({ ...invocation, request }))
  const call = unbox(resolveToolInvocationRef(reference, world.tenantA)).call
  const owed = async () => {
    const read = await world.store.read({ kind: 'call', tenant: world.tenantA, call })
    if (read.kind !== 'complete') throw new Error(read.kind)
    return read.records.flatMap(row =>
      row.kind === 'task' && row.task.kind === 'file-changes' ? [row.task] : [],
    )
  }
  return { reference, call, owed }
}
const until = <T>(read: () => T | Promise<T>) => expect.poll(read, { timeout: CONVERGES_MS })
const delivered = (world: World, reference: ToolInvocationRef) =>
  world.deliveries.filter(({ kind, key }) => kind === 'result' && key.reference === reference)
const known = (world: Pick<World, 'plugins'>) => world.plugins.diagnostics().executor?.knownCalls

it('what a call changed is told once its end stands in the ledger, and then the host lets the call go', async () => {
  const { keeper, told } = keeping()
  const world = await open(touching(CHANGED), keeper)
  const { reference, owed } = await called(world, 'one')
  await world.settledState(reference)
  await until(() => told).toEqual(['wsi_1:a'])
  await until(owed).toEqual([])
  await until(() => known(world)).toBe(0)
})

it('nobody is told of a call that touched none', async () => {
  const { keeper, told } = keeping()
  const world = await open(touching(undefined), keeper)
  await world.settledState((await called(world, 'none')).reference)
  await until(() => known(world)).toBe(0)
  expect(told).toEqual([])
})

it('the result goes to its consumer while nobody can be told, and is told once there is somebody', async () => {
  const { keeper, told, down } = keeping()
  down.isDown = true
  const world = await open(touching(CHANGED), keeper)
  const { reference, owed } = await called(world, 'waiting')
  await until(() => delivered(world, reference)).toHaveLength(1)
  expect(await owed()).toMatchObject([{ state: 'pending' }])
  down.isDown = false
  await until(() => told).toEqual(['wsi_1:a'])
  await until(() => known(world)).toBe(0)
  expect(delivered(world, reference)).toHaveLength(1)
})

it('is told by the next process when the first one goes between the end of the call and the telling', async () => {
  const first = keeping()
  first.down.isAway = true
  const world = await open(touching(CHANGED), first.keeper)
  const { reference, owed } = await called(world, 'crossing')
  await until(() => delivered(world, reference)).toHaveLength(1)
  await world.plugins.close()
  expect(await owed()).toHaveLength(1)
  const { keeper, told } = keeping()
  const next = await world.newExecutor({ fileChanges: keeper })
  closing.push(() => next.plugins.close())
  await until(() => told).toEqual(['wsi_1:a'])
  await until(owed).toEqual([])
  await until(() => known(next)).toBe(0)
})

it('is told though the tenant may do nothing any more', async () => {
  const { keeper, told, down } = keeping()
  down.isDown = true
  const world = await open(touching(CHANGED), keeper)
  const { reference, owed } = await called(world, 'suspended')
  await world.settledState(reference)
  world.revoke()
  down.isDown = false
  await until(() => told).toEqual(['wsi_1:a'])
  await until(owed).toEqual([])
})

it.each([false, true])(
  'a call whose process went while it ran is told as something missing (stopped before: %s)',
  async isStopped => {
    const { keeper, told } = keeping()
    const world = await open(touching(CHANGED, new Promise(() => undefined)), keeper, true)
    const { reference, call, owed } = await called(world, 'lost')
    await until(() => world.launches()).toBe(1)
    const access = { tenant: world.tenantA, principal: 'alice', call }
    const state = async () => unbox(await world.root.toolCommands.loadRecovery(access)).state
    await until(async () => (await state()).phase).toBe('running')
    if (isStopped) {
      const intent = { kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const
      const operation = `stop-${call}` as never
      unbox(await world.root.toolCommands.control({ ...access, operation, intent }))
      await until(() => delivered(world, reference)).toHaveLength(1)
    }
    expect(await owed()).toEqual([])
    await world.plugins.close()
    const lostContact = (instance: string) => ({
      owner: 'spec',
      record: 'state-lock',
      revision: '1',
      digest: `instance:${instance}`,
    })
    const next = await world.newExecutor({ lostContact, fileChanges: keeper })
    closing.push(() => next.plugins.close())
    await until(() => told).toEqual(['wsi_1?'])
    await until(owed).toEqual([])
    expect(await state()).toMatchObject({ phase: 'settled', execution: { kind: 'lost' } })
  },
)
