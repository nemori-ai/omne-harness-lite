import { afterEach, describe, expect, it } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import type { LedgerDomain, LedgerRecord } from '@omne-harness/tool'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { createSqlToolLedgerStore } from '../src/index.ts'
import { DEFINITION_READ_HANDLER } from '../src/worker/schema.ts'
import { domainNameOf, openApp, TENANT_A, textOf, type App } from './fixtures/app.ts'
import { fixedRequest } from './fixtures/ledger.ts'

const DOMAIN_NAME = domainNameOf(TENANT_A)
const TENANT_TEXT = textOf(TENANT_A)

const definitionOf = (description: string): ToolDefinition => {
  const base = fixedRequest().availability.definition
  return { ...base, description }
}

const holding = (definition: ToolDefinition, key: string): LedgerRecord => ({
  kind: 'host',
  host: {
    key,
    value: key,
    request: { ...fixedRequest(), availability: { ...fixedRequest().availability, definition } },
  },
})

const opened: App[] = []
afterEach(() => {
  for (const app of opened.splice(0)) app.close()
})

async function counted() {
  const app = await openApp()
  opened.push(app)
  const handlers: string[] = []
  const inner = app.options.storage
  const storage: SqlStorage = {
    ...inner,
    read: (input, options) => {
      handlers.push(input.handler)
      return inner.read(input, options)
    },
  }
  const store = createSqlToolLedgerStore({ ...app.options, storage })
  const cold = createSqlToolLedgerStore({
    ...app.options,
    storage: { ...inner, database: {} },
  })
  const definitionReads = () =>
    handlers.filter(handler => handler === DEFINITION_READ_HANDLER).length
  const domainOf = (key: string): LedgerDomain => ({ kind: 'host', tenant: TENANT_A, key })
  /** Each call is a domain of its own, so every one of them carries its definition the way an admission does. */
  const put = (definition: ToolDefinition, key: string) =>
    store.commit({
      domain: domainOf(key),
      expected: '0' as never,
      revision: '1' as never,
      writes: [{ kind: 'put', record: holding(definition, key) }],
    })
  return { app, store, cold, domainOf, definitionReads, put }
}

describe('the definitions this process has written', () => {
  it('asks the store once, then holds the definition without a read and answers what the store answers', async () => {
    const s = await counted()
    const definition = definitionOf('Reads one fixture value.')
    expect(await s.put(definition, 'a')).toEqual({ kind: 'committed' })
    const afterFirst = s.definitionReads()
    expect(afterFirst).toBe(1)
    expect(await s.put(definition, 'b')).toEqual({ kind: 'committed' })
    expect(s.definitionReads()).toBe(afterFirst)
    expect(await s.store.read(s.domainOf('b'))).toEqual(await s.cold.read(s.domainOf('b')))
    expect(await s.store.definition(TENANT_A, definition.adoption)).toEqual(
      await s.cold.definition(TENANT_A, definition.adoption),
    )
  })

  it('keeps the definition a read by adoption answered, and answers it without a read again', async () => {
    const s = await counted()
    const definition = definitionOf('Reads one fixture value.')
    expect(await s.put(definition, 'a')).toEqual({ kind: 'committed' })
    const before = s.definitionReads()
    const first = await s.store.definition(TENANT_A, definition.adoption)
    expect(s.definitionReads()).toBe(before + 1)
    const second = await s.store.definition(TENANT_A, definition.adoption)
    expect(s.definitionReads()).toBe(before + 1)
    expect(second).toEqual(first)
    expect(first).toEqual(await s.cold.definition(TENANT_A, definition.adoption))
  })

  it('drops what a commit stages when that commit answers unknown, and reads again', async () => {
    const s = await counted()
    const definition = definitionOf('Reads one fixture value.')
    expect(await s.put(definition, 'a')).toEqual({ kind: 'committed' })
    const settled = s.definitionReads()
    s.app.faults.armCommit('unknown-dropped', 'ledger')
    expect((await s.put(definition, 'b')).kind).toBe('unknown')
    expect(await s.put(definition, 'c')).toEqual({ kind: 'committed' })
    expect(s.definitionReads()).toBe(settled + 1)
  })

  it('stages a definition the store no longer holds again, and the call is committed', async () => {
    const s = await counted()
    const definition = definitionOf('Reads one fixture value.')
    expect(await s.put(definition, 'a')).toEqual({ kind: 'committed' })
    for (const table of ['tl_definition', 'tl_definition_chunk', 'tl_definition_use'])
      s.app.sqlite.inspect(DOMAIN_NAME, `DELETE FROM ${table} WHERE tenant = ?`, [TENANT_TEXT])
    expect(await s.put(definition, 'b')).toEqual({ kind: 'committed' })
    expect(
      s.app.sqlite.inspect(DOMAIN_NAME, 'SELECT 1 AS held FROM tl_definition WHERE tenant = ?', [
        TENANT_TEXT,
      ]),
    ).toHaveLength(1)
  })

  it('reads the definitions when the store of another keeper has written them', async () => {
    const s = await counted()
    const definition = definitionOf('Reads one fixture value.')
    expect(await s.cold.definition(TENANT_A, definition.adoption)).toEqual({
      kind: 'complete',
      definition: null,
    })
    expect(await s.put(definition, 'a')).toEqual({ kind: 'committed' })
    expect(await s.store.definition(TENANT_A, definition.adoption)).toEqual(
      await s.cold.definition(TENANT_A, definition.adoption),
    )
  })
})
