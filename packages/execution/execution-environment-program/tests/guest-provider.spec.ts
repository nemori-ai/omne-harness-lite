import { describe, expect, it } from 'vitest'
import { createGuestModules } from '@omne-harness/execution-environment-program'

const encoder = new TextEncoder()
const unit = (source: string) => ({
  key: 'u',
  entry: 'main.js',
  files: new Map([['main.js', encoder.encode(source)]]),
})

describe('the threads of the guest modules', () => {
  it('a thread that does not start answers the load unavailable, and nothing falls back into the process', async () => {
    const modules = await createGuestModules({
      workerUrl: new URL('./no-such-worker.js', import.meta.url),
    })
    expect(modules.describe()).toEqual({ kind: 'ready' })
    const told = await modules.load('t1', unit('export const x = 1'))
    expect(told.kind).toBe('unavailable')
    await modules.close()
  })

  it('an engine that does not load is unqualified, and a load is unavailable', async () => {
    const modules = await createGuestModules({
      wasm: () => Promise.reject(new Error('no engine here')),
    })
    expect(modules.describe()).toEqual({
      kind: 'unqualified',
      reason: 'the engine does not load here: no engine here',
    })
    expect((await modules.load('t1', unit('export const x = 1'))).kind).toBe('unavailable')
  })

  it('closing ends every thread: a call still waiting on the host is terminated, and close returns once the threads are gone', async () => {
    const modules = await createGuestModules()
    const told = await modules.load(
      't1',
      unit('export async function waits(i, c) { return await c.ports.p.never({}) }'),
    )
    if (told.kind !== 'loaded') throw new Error(told.kind)
    const fn = told.exports['waits']
    if (!(fn instanceof Object)) throw new Error('no function')
    const waiting = modules.call(told.handle, fn as never, [null, {}], {
      deadlineMs: Date.now() + 10_000,
      host: () => new Promise(() => undefined),
      ports: { argument: 1, field: 'ports' },
    })
    await new Promise(resolve => setTimeout(resolve, 50))
    await modules.close()
    expect(await waiting).toEqual({ kind: 'terminated' })
    expect(
      await modules.call(told.handle, fn as never, [], {
        deadlineMs: Date.now() + 1_000,
        host: async () => null,
      }),
    ).toEqual({ kind: 'closed' })
  })
})

it('a value a guest gives out keeps a member named __proto__, and a member left undefined stays out', async () => {
  const modules = await createGuestModules()
  const text = '{"__proto__":{"a":1},"b":2}'
  const source = `export const kept = JSON.parse(${JSON.stringify(text)})\nexport const less = { a: undefined, b: 1 }`
  const told = await modules.load('t1', unit(source))
  await modules.close()
  if (told.kind !== 'loaded') throw new Error(told.kind)
  expect(JSON.stringify(told.exports['kept'])).toBe(text)
  expect(JSON.stringify(told.exports['less'])).toBe('{"b":1}')
})
