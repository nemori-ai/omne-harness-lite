import { describe, expect, it } from 'vitest'
import type { SessionDirectory } from '@omne-harness/session-contract'
import { evidence, operationId, sessionId } from '@omne-harness/session-contract/testing'
import { decodeValue } from '../src/codec.ts'
import { SessionDirectoryExpectedSchema } from '../src/session-projection.ts'
import { app, TENANT_A, textOf, type App } from './fixtures/app.ts'
import { clockOf, T } from './fixtures/clock.ts'

type Asked = Partial<Parameters<SessionDirectory<string>['list']>[0]>

const ask = async (a: App, asked: Asked = {}) => {
  const page = await a.port.directory!.list({
    principal: 'tester',
    tenant: TENANT_A,
    after: null,
    limit: 10,
    pinnedFirst: true,
    ...asked,
  })
  if (!('ok' in page)) throw new Error(JSON.stringify(page.failure))
  return page.ok
}
const shown = async (a: App, asked: Asked = {}) =>
  (await ask(a, asked)).items.map(item => `${item.session}${item.pinned === true ? '*' : ''}`)

let changes = 0
const pin = (a: App, session: string, value: boolean) => {
  changes += 1
  return a.port.commit({
    access: a.access(TENANT_A, session),
    command: {
      kind: 'change',
      input: {
        tenant: TENANT_A,
        session: sessionId(session),
        operation: operationId(`pin-${String(changes)}`),
        declaration: { kind: 'pinned', value, authorization: evidence('login') },
      },
    },
    guards: [],
  })
}

async function three(times: readonly (string | null)[] = [T(4), T(5), T(6), T(7)]) {
  const a = await app({ clock: clockOf([T(1), T(2), T(3), ...times]) })
  for (const session of ['s-1', 's-2', 's-3'])
    expect(await a.create(TENANT_A, session)).toHaveProperty('ok')
  return a
}

describe('the pinned sessions of the list', () => {
  it('come first, the last pinned at the head; the rest keep the order of their activity', async () => {
    const a = await three()
    expect(await shown(a)).toEqual(['s-3', 's-2', 's-1'])
    expect(await pin(a, 's-2', true)).toHaveProperty('ok')
    expect(await pin(a, 's-1', true)).toHaveProperty('ok')
    expect(await shown(a)).toEqual(['s-1*', 's-2*', 's-3'])
    expect(await pin(a, 's-1', false)).toHaveProperty('ok')
    expect(await shown(a)).toEqual(['s-2*', 's-3', 's-1'])
  })

  it('are no activity: pinning moves nothing in the list of who does not ask for them first', async () => {
    const a = await three()
    await pin(a, 's-1', true)
    const page = await a.port.directory!.list({
      principal: 'tester',
      tenant: TENANT_A,
      after: null,
      limit: 10,
    })
    expect('ok' in page && page.ok.items.map(item => [item.session, item.lastActivityAt])).toEqual([
      ['s-3', T(3)],
      ['s-2', T(2)],
      ['s-1', T(1)],
    ])
  })

  it.each([1, 2, 3, 4])('are read once each, %i to a page', async limit => {
    const a = await three()
    await pin(a, 's-1', true)
    await pin(a, 's-3', true)
    const read: string[] = []
    let after: string | null = null
    do {
      const page: Awaited<ReturnType<typeof ask>> = await ask(a, { after, limit })
      read.push(...page.items.map(item => item.session))
      after = page.next
    } while (after !== null)
    expect(read).toEqual(['s-3', 's-1', 's-2'])
  })

  it('stay pinned through later work, and when the clock gave the pin no time', async () => {
    const a = await three([null, T(8)])
    expect(await pin(a, 's-1', true)).toHaveProperty('ok')
    expect(await shown(a)).toEqual(['s-1*', 's-3', 's-2'])
    expect(await a.accept(TENANT_A, 's-1', 'later')).toHaveProperty('ok')
    expect(await shown(a)).toEqual(['s-1*', 's-3', 's-2'])
  })

  it('a cursor of one order does not resume the other', async () => {
    const a = await three()
    const { next } = await ask(a, { limit: 1 })
    const page = await a.port.directory!.list({
      principal: 'tester',
      tenant: TENANT_A,
      after: next,
      limit: 1,
    })
    expect(page).toMatchObject({ failure: { kind: 'invalid', field: 'after' } })
  })

  it('what a session kept of its row before pins were known still reads, as not pinned', async () => {
    const a = await three()
    const [row] = a.provider.select(
      'dom_0',
      'SELECT state FROM sl_directory_cache WHERE tenant = ? AND session = ? LIMIT 1',
      [textOf(TENANT_A), 's-1'],
    ).rows
    const strip = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(strip)
      if (typeof node !== 'object' || node === null) return node
      return Object.fromEntries(
        Object.entries(node)
          .filter(([key]) => key !== 'pinned_at')
          .map(([key, value]) => [key, strip(value)]),
      )
    }
    const old = strip(decodeValue(JSON.parse(String(row![0])) as never))
    expect(SessionDirectoryExpectedSchema.parse(old).directory.pinned_at).toBeNull()
  })
})
