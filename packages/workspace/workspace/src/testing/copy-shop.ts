import assert from 'node:assert/strict'
import {
  relativePath,
  type CheckpointId,
  type InstanceId,
  type LandingId,
  type LineOfWork,
  type LandingStop,
  type OperationId,
  type Rework,
  type TypeName,
} from '@omne-harness/workspace-contract'
import type { LandingTerms, WorkInHand } from '../copy-txn.ts'
import type { CopyScriptName, CopyScripts } from '../copy-store.ts'
import type { WorkspaceStore } from '../store.ts'

export const instance = (name: string) => `wsi_${name.padStart(26, '0')}` as InstanceId
export const point = (digit: string) => digit.repeat(40) as CheckpointId
export const [SOURCE, A, B, C] = ['1', 'a', 'b', 'c'].map(instance) as [
  InstanceId,
  InstanceId,
  InstanceId,
  InstanceId,
]
export const pass = (name: string) => name as OperationId
export const landing = (name: string) => name as LandingId
export const file = relativePath('src/cart.ts')!
export const TERMS: LandingTerms = {
  holdAfter: 2,
  giveUpAfter: 5,
  holdMs: 100,
  checkMs: 60,
  keepMs: 1_000,
  awayMs: 1_000,
}
export const MARKED = { count: 1, first: [file] }
export const NO_FILES = { count: 0, first: [] }
export const CLASH: Rework = { kind: 'markers-left', files: MARKED }
export const CHECK = {
  id: 'check-1',
  checkpoint: point('7'),
  prepare: null,
  command: 'pnpm test',
  askedAtMs: 10,
  untilMs: 500,
}
export const NO_CLASH = { clash: null, taking: null, brought: null }
export const GONE: LandingStop = { kind: 'source-gone', reason: 'not-found' }

export const taken = <T>(answer: { kind: string; value?: T }): T => {
  assert.equal(answer.kind === 'committed' || answer.kind === 'read', true, JSON.stringify(answer))
  return answer.value as T
}

/** Alice owns the source, Bob takes part in it; each may have two copies. */
export async function shop(make: () => Promise<WorkspaceStore>) {
  const store = await make()
  const act = async <N extends CopyScriptName>(script: N, command: CopyScripts[N][0]) =>
    taken(await store.onCopies(script, command))
  await store.register({
    tenant: 'alice',
    operation: 'r1',
    digest: 'd',
    workspace: 'wsp_1',
    instance: SOURCE,
    type: 'plain' as TypeName,
    node: 'node-1',
    occupancy: '/shop',
    address: '/shop',
    material: null,
  })
  await store.govern({
    tenant: 'alice',
    operation: 'g1',
    digest: 'd',
    workspace: 'wsp_1',
    target: 'bob',
    change: 'grant-participation',
  })
  const begin = (copy: InstanceId, tenant = 'alice', over: object = {}) =>
    act('begin-copy', {
      tenant,
      operation: `begin-${copy}`,
      digest: 'd',
      copy,
      workspace: 'wsp_1',
      origin: {
        source: SOURCE,
        start: point('0'),
        base: point('0'),
        line: `line-${copy}` as LineOfWork,
        name: '运费',
      },
      branch: 'main',
      directory: `/copies/${copy}`,
      as: 'plain',
      most: 2,
      atMs: 1,
      ...over,
    })
  const built = (copy: InstanceId, tenant = 'alice') =>
    act('copy-built', {
      tenant,
      copy,
      node: 'node-1',
      occupancy: `/copies/${copy}`,
      address: `/copies/${copy}`,
      material: { root: copy },
      atMs: 2,
    })
  const lay = async (copy: InstanceId, tenant = 'alice') => {
    assert.equal((await begin(copy, tenant)).kind, 'done')
    assert.deepEqual(await built(copy, tenant), { kind: 'built' })
  }
  const ask = (copy: InstanceId, name: string, over: object = {}) =>
    act('ask-to-land', {
      tenant: 'alice',
      copy,
      pass: pass(name),
      landing: landing(`landing-${name}`),
      terms: TERMS,
      about: '加运费',
      uncheckedFor: null,
      hasChanges: true,
      marked: { count: 0, first: [] },
      at: null,
      atMs: 10,
      ...over,
    })
  const next = (atMs = 10) => act('next-turn', { source: SOURCE, atMs })
  const close = (copy: InstanceId, tenant = 'alice') =>
    act('close-copy', {
      tenant,
      copy,
      last: point('9'),
      why: { kind: 'discarded' },
      keepMs: 50,
      asOfMs: null,
      operation: null,
      atMs: 20,
    })
  const copy = async (of: InstanceId) => {
    const found = taken(await store.copy(of))
    assert.ok(found)
    return found
  }
  return { store, act, begin, built, lay, ask, next, close, copy }
}

export const work = (name: string, over: Partial<WorkInHand> = {}): WorkInHand => ({
  source: SOURCE,
  landing: landing(name),
  at: 'writing',
  seen: point('4'),
  people: point('4'),
  into: point('5'),
  aside: [],
  lookedAt: [],
  rounds: [],
  hasWritten: false,
  baseIfStopped: null,
  files: { count: 1, first: [file] },
  checked: { kind: 'passed', command: 'pnpm test' },
  recordedAtMs: 12,
  ...over,
})
export const noted = (name: string) => ({
  source: SOURCE,
  landing: landing(name),
  at: 'between' as const,
  baseIfStopped: null,
  aside: [],
  lookedAt: [],
  rounds: [{ before: point('4'), after: point('5') }],
  hasWritten: true,
  files: { count: 1, first: [file] },
})
export const of = (name: string, atMs = 13) => ({ source: SOURCE, landing: landing(name), atMs })
export const MOVED = { kind: 'moved' } as const
export const ENDED = { kind: 'ended' } as const

export type Shop = Awaited<ReturnType<typeof shop>>
export async function land({ act, ask, next }: Shop, copy: InstanceId, name: string, atMs = 13) {
  await ask(copy, name)
  await next(atMs)
  const id = `landing-${name}`
  await act('record-work', { work: work(id), base: point('4'), atMs })
  await act('note-work', noted(id))
  return act('end-landing', { ...of(id, atMs), stop: null, commits: 0 })
}

export const undoIn =
  ({ act }: Shop) =>
  (operation: string, over: object = {}) =>
    act('ask-to-undo', {
      operation: pass(operation),
      landing: landing(`undoing-${operation}`),
      root: landing('landing-1'),
      toward: 'out',
      tenant: 'alice',
      by: null,
      keepMs: 1_000,
      awayMs: 1_000,
      atMs: 30,
      ...over,
    })
