import assert from 'node:assert/strict'
import {
  GuestFunction,
  type GuestData,
  type GuestLoaded,
  type GuestModules,
  type GuestOutcome,
  type GuestValue,
  type HostBridge,
} from '../index.ts'
import { bounded, type ConformanceCase } from './case.ts'

export type GuestModulesSubject = Readonly<{
  modules: GuestModules
  close(): Promise<void>
}>
export type GuestModulesConformanceOptions = Readonly<{
  /** A fresh provider for each case; `interruptGraceMs` small, `idleMs` short, `memoryBytes` about 16 MiB. */
  subject(): Promise<GuestModulesSubject>
  waitMs?: number
}>

export const guestModulesConformanceNames = [
  'guest-answers-and-hands-out-functions',
  'guest-throws',
  'guest-calls-the-host-through-this-call-only',
  'guest-ports-close-when-the-call-settles',
  'guest-endless-loop-times-out-and-serves-again',
  'guest-wait-on-the-host-times-out',
  'guest-memory-runs-out',
  'guest-stack-runs-out',
  'guest-output-is-bounded',
  'guest-imports-only-its-own-files',
  'guest-reaches-no-host-object',
  'guest-bridge-carries-data-only',
  'guest-late-answer-is-not-delivered',
  'guest-unresponsive-thread-ends-only-its-tenant',
  'guest-unloaded-answers-closed',
  'guest-idle-thread-is-evaluated-again',
] as const

const now = () =>
  /* wall-clock: operation-timing -- The suite sets deadlines and measures how long a case waited. */ Date.now()
const encoder = new TextEncoder()
const unit = (key: string, files: Readonly<Record<string, string>>, entry = 'main.js') => ({
  key,
  entry,
  files: new Map(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)])),
})
const never: HostBridge = () => new Promise(() => undefined)
const soon = (ms: number) => now() + ms
const loaded = (told: GuestLoaded) => {
  assert.equal(told.kind, 'loaded', JSON.stringify(told))
  return told as Extract<GuestLoaded, { kind: 'loaded' }>
}
const fn = (value: GuestValue | undefined): GuestFunction => {
  assert.ok(value instanceof GuestFunction, `not a function handle: ${JSON.stringify(value)}`)
  return value
}
const answered = (outcome: GuestOutcome): GuestValue => {
  assert.equal(outcome.kind, 'answered', JSON.stringify(outcome))
  return (outcome as Extract<GuestOutcome, { kind: 'answered' }>).value
}

async function one(modules: GuestModules, source: string, tenant = 't1') {
  const told = loaded(await modules.load(tenant, unit('u', { 'main.js': source })))
  const call = (
    name: string,
    args: readonly GuestValue[] = [],
    deadline = 2_000,
    host: HostBridge = never,
    ports?: Readonly<{ argument: number; field: string }>,
  ) =>
    modules.call(told.handle, fn(told.exports[name]), args, {
      deadlineMs: soon(deadline),
      host,
      ...(ports === undefined ? {} : { ports }),
    })
  return { told, call }
}

type CaseName = (typeof guestModulesConformanceNames)[number]

const CASES: Readonly<Record<CaseName, (modules: GuestModules) => Promise<void>>> = {
  'guest-answers-and-hands-out-functions': async modules => {
    const { told, call } = await one(
      modules,
      'export const version = 3; export function make(n) { return { name: "m", twice: x => x * n } }',
    )
    assert.equal(told.exports['version'], 3)
    const made = answered(await call('make', [2])) as Readonly<Record<string, GuestValue>>
    assert.equal(made['name'], 'm')
    const twice = await modules.call(told.handle, fn(made['twice']), [21], {
      deadlineMs: soon(2_000),
      host: never,
    })
    assert.equal(answered(twice), 42)
  },
  'guest-throws': async modules => {
    const { call } = await one(modules, 'export function bad() { throw new TypeError("no good") }')
    assert.deepEqual(await call('bad'), { kind: 'threw', name: 'TypeError', message: 'no good' })
  },
  'guest-calls-the-host-through-this-call-only': async modules => {
    const asked: GuestData[] = []
    const host: HostBridge = async (port, method, input) => {
      asked.push([port, method, input])
      return { outcome: 'done', value: 'heard' }
    }
    const { call } = await one(
      modules,
      'export async function ask(input, context) { return await context.ports.echo.say({ v: input.v }) }',
    )
    const told = answered(
      await call('ask', [{ v: 1 }, {}], 2_000, host, { argument: 1, field: 'ports' }),
    )
    assert.deepEqual(told, { outcome: 'done', value: 'heard' })
    assert.deepEqual(asked, [['echo', 'say', { v: 1 }]])
  },
  'guest-ports-close-when-the-call-settles': async modules => {
    let asked = 0
    const host: HostBridge = async () => {
      asked += 1
      return 'open'
    }
    const { call } = await one(
      modules,
      'let kept; export function keep(i, c) { kept = c.ports; return 1 } export async function later() { return await kept.echo.say({}) }',
    )
    answered(await call('keep', [null, {}], 2_000, host, { argument: 1, field: 'ports' }))
    assert.deepEqual(answered(await call('later', [], 2_000, host)), { outcome: 'closed' })
    assert.equal(asked, 0)
  },
  'guest-endless-loop-times-out-and-serves-again': async modules => {
    const { call } = await one(
      modules,
      'let n = 0; export function spin() { for (;;) {} } export function ok() { n += 1; return n }',
    )
    assert.equal(answered(await call('ok')), 1)
    assert.deepEqual(await call('spin', [], 200), { kind: 'timed-out' })
    assert.equal(answered(await call('ok')), 2, 'the same evaluation serves after the interrupt')
  },
  'guest-wait-on-the-host-times-out': async modules => {
    const { call } = await one(
      modules,
      'export async function hang(i, c) { return await c.ports.slow.never({}) }',
    )
    const started = now()
    assert.deepEqual(await call('hang', [null, {}], 200, never, { argument: 1, field: 'ports' }), {
      kind: 'timed-out',
    })
    assert.ok(now() - started < 1_500, 'it waited past its deadline')
  },
  'guest-memory-runs-out': async modules => {
    const { call } = await one(
      modules,
      'export function hog() { const a = []; for (;;) a.push("x".repeat(100000) + a.length) } export function ok() { return 2 }',
    )
    const told = await call('hog', [], 10_000)
    assert.equal(told.kind, 'threw', JSON.stringify(told))
    assert.equal(answered(await call('ok')), 2)
  },
  'guest-stack-runs-out': async modules => {
    const { call } = await one(
      modules,
      'function deep(n) { return deep(n + 1) + 1 } export function dive() { return deep(0) }',
    )
    const told = await call('dive')
    assert.equal(told.kind, 'threw', JSON.stringify(told))
  },
  'guest-output-is-bounded': async modules => {
    const { call } = await one(
      modules,
      'export function big() { return "x".repeat(20 * 1024 * 1024) }',
    )
    const told = await call('big', [], 10_000)
    assert.ok(told.kind === 'threw', JSON.stringify(told).slice(0, 200))
  },
  'guest-imports-only-its-own-files': async modules => {
    const refused = async (files: Readonly<Record<string, string>>) => {
      const told = await modules.load('t1', unit(`u${String(Math.random())}`, files))
      assert.equal(told.kind, 'refused', JSON.stringify(told))
    }
    await refused({ 'main.js': 'import fs from "node:fs"; export const x = fs' })
    await refused({ 'main.js': 'import x from "fs"; export { x }' })
    await refused({ 'main.js': 'import x from "../outside.js"; export { x }' })
    await refused({ 'main.js': 'import x from "./missing.js"; export { x }' })
    await refused({ 'main.js': 'import x from "https://example.com/x.js"; export { x }' })
    const told = loaded(
      await modules.load(
        't1',
        unit('ok', {
          'main.js': 'import { y } from "./lib/y.js"; export const x = y',
          'lib/y.js': 'export const y = 5',
        }),
      ),
    )
    assert.equal(told.exports['x'], 5)
  },
  'guest-reaches-no-host-object': async modules => {
    const { call } = await one(
      modules,
      `export function look(i, c) {
      const names = ['process', 'require', 'Buffer', 'module', '__filename', 'fetch', 'XMLHttpRequest', 'WebAssembly', 'std', 'os'];
      const seen = names.filter(n => typeof globalThis[n] !== 'undefined');
      const escape = c.ports.a.b.constructor.constructor('return typeof process')();
      return { seen, escape };
    }`,
    )
    assert.deepEqual(
      answered(await call('look', [null, {}], 2_000, never, { argument: 1, field: 'ports' })),
      { seen: [], escape: 'undefined' },
    )
  },
  'guest-bridge-carries-data-only': async modules => {
    const asked: GuestData[] = []
    const host: HostBridge = async (_port, _method, input) => {
      asked.push(input)
      return 'ok'
    }
    const { call } = await one(
      modules,
      'export async function send(i, c) { return await c.ports.p.m({ data: 1, fn: () => 1, nested: { f() {} } }) }',
    )
    answered(await call('send', [null, {}], 2_000, host, { argument: 1, field: 'ports' }))
    assert.deepEqual(asked, [{ data: 1, nested: {} }])
  },
  'guest-late-answer-is-not-delivered': async modules => {
    let release: (value: GuestData) => void = () => undefined
    let finished = false
    const host: HostBridge = () =>
      new Promise(resolve => {
        release = value => {
          finished = true
          resolve(value)
        }
      })
    const { call } = await one(
      modules,
      'let got = "none"; export async function ask(i, c) { got = await c.ports.p.m({}); return got } export function read() { return got }',
    )
    assert.deepEqual(await call('ask', [null, {}], 200, host, { argument: 1, field: 'ports' }), {
      kind: 'timed-out',
    })
    release('late')
    assert.ok(finished)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(answered(await call('read')), 'none')
  },
  'guest-unresponsive-thread-ends-only-its-tenant': async modules => {
    const big =
      'export function stuck() { for (;;) JSON.parse(text) } const text = JSON.stringify(Array.from({ length: 100000 }, (_, i) => ({ i, s: "x" + i })))'
    const mine = await one(
      modules,
      `${big}; export async function waits(i, c) { return await c.ports.p.never({}) }`,
      'stuck-tenant',
    )
    const other = await one(modules, 'export function ok() { return 3 }', 'other-tenant')
    const waiting = mine.call('waits', [null, {}], 10_000, never, { argument: 1, field: 'ports' })
    const stuck = await mine.call('stuck', [], 50)
    assert.deepEqual(stuck, { kind: 'timed-out' })
    assert.deepEqual(await waiting, { kind: 'terminated' })
    assert.equal(answered(await other.call('ok')), 3)
  },
  'guest-unloaded-answers-closed': async modules => {
    const { told, call } = await one(modules, 'export function ok() { return 4 }')
    assert.equal(answered(await call('ok')), 4)
    await modules.unload(told.handle)
    assert.deepEqual(await call('ok'), { kind: 'closed' })
  },
  'guest-idle-thread-is-evaluated-again': async modules => {
    const { told, call } = await one(
      modules,
      'let count = 0; export function make() { return { bump: () => { count += 1; return count } } }',
    )
    const made = answered(await call('make')) as Readonly<Record<string, GuestValue>>
    const bump = () =>
      modules.call(told.handle, fn(made['bump']), [], { deadlineMs: soon(2_000), host: never })
    assert.equal(answered(await bump()), 1)
    assert.equal(answered(await bump()), 2)
    await new Promise(resolve => setTimeout(resolve, 1_500))
    assert.equal(answered(await bump()), 1)
  },
}

export function guestModulesConformance(
  options: GuestModulesConformanceOptions,
): readonly ConformanceCase[] {
  const wait = options.waitMs ?? 20_000
  return guestModulesConformanceNames.map(name => ({
    name,
    async run() {
      const subject = await options.subject()
      try {
        await bounded(CASES[name](subject.modules), wait)
      } finally {
        await subject.close()
      }
    },
  }))
}
