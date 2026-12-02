import { expect, it } from 'vitest'
import { app, TENANT_A } from './fixtures/app.ts'
import { deliver, startRun } from './fixtures/real-provider.ts'

type App = Awaited<ReturnType<typeof app>>

async function pageOf(a: App, pageBytes: number) {
  const view = await a.port.history.readModelView({
    ...a.access(TENANT_A),
    basis: null,
    after: null,
    pageBytes,
  })
  if (!('ok' in view) || view.ok.kind !== 'page') throw new Error('no model view')
  return view.ok
}

async function viewed() {
  const a = await app()
  expect(await a.create(TENANT_A)).toHaveProperty('ok')
  for (const input of ['first', 'second', 'third'])
    expect(await a.accept(TENANT_A, 'session-1', input)).toHaveProperty('ok')
  expect(await startRun(a, 'start')).toHaveProperty('ok')
  expect(await deliver(a, 'step', ['first', 'second', 'third'])).toHaveProperty('ok')
  return a
}

const rowsRead = (a: App, from: number, whole: boolean): number =>
  a.provider.readRows
    .slice(from)
    .filter(read => /FROM sl_model_view/.test(read.sql) && /\bbytes\b/.test(read.sql))
    .filter(read => /\bmessage\b/.test(read.sql) === whole)
    .reduce((sum, read) => sum + read.rows, 0)

it('a page of one byte sizes one row of the view and reads that row in full', async () => {
  const a = await viewed()
  const from = a.provider.readRows.length
  const page = await pageOf(a, 1)
  expect(page.rows).toHaveLength(1)
  expect(rowsRead(a, from, false)).toBe(1)
  expect(rowsRead(a, from, true)).toBe(1)
})

it('each page is the longest prefix that fits its bytes, and never less than one row', async () => {
  const a = await viewed()
  const all = (await pageOf(a, 100_000)).rows
  expect(all).toHaveLength(3)
  const sizes = all.map(row => row.bytes)
  for (let fits = 1; fits <= 3; fits += 1) {
    const bytes = sizes.slice(0, fits).reduce((sum, size) => sum + size, 0)
    for (const pageBytes of [bytes, bytes + 1]) {
      const taken = sizes.findIndex(
        (_, at) => sizes.slice(0, at + 1).reduce((s, n) => s + n, 0) > pageBytes,
      )
      const page = await pageOf(a, pageBytes)
      expect(page.rows.map(row => row.entry)).toEqual(
        all.slice(0, Math.max(1, taken === -1 ? 3 : taken)).map(row => row.entry),
      )
      expect(page.next === null).toBe(page.rows.length === 3)
    }
  }
})
