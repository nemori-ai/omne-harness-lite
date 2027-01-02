import { afterEach, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import canonicalize from 'canonicalize'
import type { SettingsPageKey, SettingsPageRequest, SettingsTarget } from '@omne-harness/settings'
import { digest } from '../src/encoding.ts'
import { openCatalogWorld } from './catalog-world.ts'
import { definition, sibling } from './world.ts'
const opened: Awaited<ReturnType<typeof openCatalogWorld>>[] = []
async function open() {
  const w = await openCatalogWorld()
  opened.push(w)
  return w
}
afterEach(async () => {
  for (const w of opened.splice(0)) await w.close()
})
const request = (view: Awaited<ReturnType<typeof openCatalogWorld>>['view']) => ({
  view,
  filter: '',
  locale: 'zh-CN',
  pageSize: 1,
  cursor: null,
})
it('aggregates real target state, retains values across declaration unload and denies retired target receipts', async () => {
  const w = await open()
  expect(await w.write(w.principal, w.change)).toMatchObject({
    kind: 'committed',
    revision: 1,
  })
  expect(await w.service.queries.readCatalog(w.principal, request(w.view))).toMatchObject({
    kind: 'catalog',
    completeness: 'complete',
    entries: [{ resolution: { value: { kind: 'value', value: true } } }],
  })
  w.registry.releaseContribution(w.registration.registrationId)
  expect(await w.service.queries.readCatalog(w.principal, request(w.view))).toMatchObject({
    kind: 'catalog',
    completeness: 'complete',
    entries: [{ resolution: { value: { kind: 'value', value: true } } }],
  })
  expect(await w.service.queries.evaluate(w.principal, w.view)).toMatchObject({
    kind: 'complete',
    entries: [{ resolution: { value: { value: true } } }],
  })
  w.registry.registerContribution(definition)
  expect(await w.service.queries.evaluate(w.principal, w.view)).toMatchObject({
    kind: 'complete',
    entries: [{ resolution: { value: { value: true } } }],
  })
  expect(
    await w.owner.mutate({
      kind: 'retire',
      operationId: 'retire',
      target: w.change.target,
      expectedRevision: 1,
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(
    await w.prepared.getOperation(w.principal, {
      target: w.change.target,
      operationId: w.change.operationId,
    }),
  ).toEqual({ kind: 'rejected', reason: 'forbidden' })
})
it('reads a target the registry does not name without its provider, and reports a named one whose provider is unloaded', async () => {
  let named: readonly SettingsTarget[] = []
  const w = await openCatalogWorld({ registryTargets: () => named })
  opened.push(w)
  expect(await w.write(w.principal, w.change)).toMatchObject({ kind: 'committed' })
  w.registry.releaseContribution(w.registration.registrationId)
  const read = () => w.service.queries.readCatalog(w.principal, request(w.view))
  expect(await read()).toMatchObject({ kind: 'catalog', completeness: 'complete' })
  named = [{ ...w.change.target, scopeRef: `${w.change.target.scopeRef}-other` }, w.change.target]
  expect(await read()).toMatchObject({ kind: 'catalog', completeness: 'partial' })
})

it('requires validated runtime selection and rechecks real membership before every read', async () => {
  const w = await open()
  const runtime = { ...w.view, mode: 'runtime', targets: [w.change.target] }
  expect(await w.service.queries.evaluate(w.principal, runtime)).toEqual({
    kind: 'rejected',
    reason: 'invalid_input',
  })
  expect(
    await w.service.queries.evaluate(w.principal, { ...runtime, selectionRef: 'forged' }),
  ).toEqual({ kind: 'rejected', reason: 'forbidden' })
  expect(
    await w.service.queries.evaluate(w.principal, { ...runtime, selectionRef: w.selectionRef }),
  ).toMatchObject({ kind: 'complete' })
  expect(await w.remove()).toEqual({ kind: 'succeeded' })
  expect(await w.service.queries.readCatalog(w.principal, request(w.view))).toEqual({
    kind: 'rejected',
    reason: 'forbidden',
  })
})
it('re-adopts an exact new definition explicitly and preserves operation recovery', async () => {
  const w = await open()
  expect(await w.write(w.principal, w.change)).toMatchObject({
    kind: 'committed',
  })
  const next = { ...definition, version: '2', items: [] }
  expect(
    await w.owner.mutate({
      kind: 'provision',
      operationId: 'next-definition',
      expectedRevision: 1,
      record: { ...w.record, definition: next },
    }),
  ).toMatchObject({ kind: 'committed' })
  w.registry.registerContribution(next)
  const to = {
    ...w.change.definitionRef,
    version: '2',
    digest: createHash('sha256').update(canonicalize(next)!).digest('hex'),
  }
  const command = {
    protocol: 'settings-rebase/1' as const,
    requestId: 'migration',
    operationId: 'migration',
    target: w.change.target,
    from: w.change.definitionRef,
    to,
    expectedRevision: 1,
    assignments: [{ sourceId: 'tenant', itemId: 'enabled', disposition: 'discard' as const }],
  }
  expect(await w.service.queries.evaluate(w.principal, w.view)).toEqual({
    kind: 'rejected',
    reason: 'definition_changed',
  })
  expect(await w.rebase(command)).toMatchObject({ kind: 'committed', revision: 2 })
  expect(await w.rebase(command)).toMatchObject({ kind: 'committed', revision: 2 })
  expect(
    await w.prepared.getOperation(w.principal, {
      target: w.change.target,
      operationId: 'migration',
    }),
  ).toMatchObject({ kind: 'committed', revision: 2 })
  expect(await w.service.queries.evaluate(w.principal, w.view)).toMatchObject({
    kind: 'complete',
    entries: [],
  })
  expect(
    await w.prepared.readChanges(w.principal, {
      target: w.change.target,
      afterRevision: 1,
      limit: 10,
    }),
  ).toMatchObject({ kind: 'changes', changes: [{ kind: 'rebase', revision: 2 }] })
})

it('hands out each target by itself: one whose values are of another definition says so beside the others, in one capture, and a runtime capture of it is refused', async () => {
  const w = await open()
  expect(
    await w.owner.mutate({
      kind: 'provision',
      operationId: 'other',
      expectedRevision: null,
      record: { ...w.record, target: sibling(w.change.target, 'second') },
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(await w.write(w.principal, w.change)).toMatchObject({ kind: 'committed' })
  const before = await w.catalog.read(w.principal, w.view)
  if ('kind' in before) throw new Error(JSON.stringify(before))
  const next = { ...definition, version: '2', items: [] }
  expect(
    await w.owner.mutate({
      kind: 'provision',
      operationId: 'next-definition',
      expectedRevision: 1,
      record: { ...w.record, definition: next },
    }),
  ).toMatchObject({ kind: 'committed' })
  w.registry.registerContribution(next)
  const after = await w.catalog.read(w.principal, w.view)
  if ('kind' in after) throw new Error(JSON.stringify(after))
  const of = (basis: typeof after, definitionId: string) =>
    basis.views.find(
      ({ target }) => target.kind === 'independent' && target.definitionId === definitionId,
    )
  expect(after.completeness).toBe('complete')
  expect(after.views).toHaveLength(2)
  expect(after.revision).not.toBe(before.revision)
  expect(of(after, 'second')).toEqual(of(before, 'second'))
  expect(of(after, 'second')).toBeDefined()
  const stale = of(after, definition.definitionId)
  expect(stale).toMatchObject({
    definition: { version: '2' },
    unsettled: {
      reason: 'definition_changed',
      stored: of(before, definition.definitionId)?.state,
    },
  })
  expect(stale).not.toHaveProperty('state')
  const runtime = {
    ...w.view,
    mode: 'runtime' as const,
    targets: [w.change.target],
    selectionRef: w.selectionRef,
  }
  expect(await w.catalog.read(w.principal, runtime)).toEqual({
    kind: 'rejected',
    reason: 'definition_changed',
  })
})
type Catalog = Awaited<ReturnType<typeof openCatalogWorld>>
async function provisioned(w: Catalog, brought: readonly (readonly [string, string?])[]) {
  for (let at = 0; at < brought.length; at += 64) {
    const items = brought.slice(at, at + 64).map(([name, holdingRef]) => ({
      record: {
        ...w.record,
        target: {
          ...sibling(w.change.target, name),
          ...(holdingRef === undefined ? {} : { holdingRef }),
        },
      },
    }))
    const made = await w.owner.provisionMany({ operationId: `many-${String(at)}`, items })
    expect(made).toMatchObject({ kind: 'committed' })
  }
}
async function pagesOf(w: Catalog, limit: number, between: () => Promise<void> = async () => {}) {
  const pages: string[][] = []
  const extents = new Set<string>()
  let after: SettingsPageKey | null = null
  do {
    const page: SettingsPageRequest = { kind: 'independent', after, limit }
    const basis: Awaited<ReturnType<typeof w.catalog.read>> = await w.catalog.read(w.principal, {
      ...w.view,
      page,
    })
    if ('kind' in basis) throw new Error(JSON.stringify(basis))
    pages.push(basis.views.map(({ target }) => JSON.stringify(target)))
    extents.add(basis.page!.extent)
    after = basis.page!.next
    if (pages.length === 1) await between()
  } while (after !== null)
  return { pages, extents }
}
it('reads more independent targets than one capture takes page by page, each once; two holdings bringing one of the same name each have theirs', async () => {
  const w = await open()
  const brought = Array.from({ length: 140 }, (_, at): readonly [string, string?] =>
    at < 20 ? ['a-shop', `held-${String(at)}`] : [`domain-${String(at)}`],
  )
  await provisioned(w, brought)
  expect(await w.catalog.read(w.principal, w.view)).toMatchObject({ kind: 'rejected' })
  const { pages, extents } = await pagesOf(w, 15)
  expect(pages.every(page => page.length <= 15)).toBe(true)
  expect(pages.flat()).toHaveLength(141)
  expect(new Set(pages.flat()).size).toBe(141)
  expect(extents.size).toBe(1)
}, 60_000)
it('a target that goes between two pages moves no other off its page, and the extent tells', async () => {
  const w = await open()
  await provisioned(
    w,
    Array.from({ length: 30 }, (_, at) => [`domain-${String(at)}`] as const),
  )
  const { pages, extents } = await pagesOf(w, 10, async () => {
    const target = sibling(w.change.target, 'domain-0')
    const gone = { kind: 'retire', operationId: 'gone', expectedRevision: 1, target } as const
    expect(await w.owner.mutate(gone)).toMatchObject({ kind: 'committed' })
  })
  expect(pages.flat()).toHaveLength(31)
  expect(extents.size).toBe(2)
}, 60_000)
it('a page ends at fewer targets where what was set of them takes too much, and the next one goes on from there', async () => {
  const w = await open()
  const [item] = definition.items
  const worded = {
    ...definition,
    version: '2',
    items: [{ ...item!, valueSchema: { type: 'string' }, default: { kind: 'value', value: '' } }],
  } as typeof definition
  const names = Array.from({ length: 7 }, (_, at) => `wordy-${String(at)}`)
  for (const name of names) {
    const target = sibling(w.change.target, name)
    const made = await w.owner.mutate({
      kind: 'provision',
      operationId: `make-${name}`,
      expectedRevision: null,
      record: { ...w.record, target, definition: worded },
    })
    expect(made, JSON.stringify(made)).toMatchObject({ kind: 'committed' })
    const set = await w.write(w.principal, {
      ...w.change,
      target,
      requestId: `set-${name}`,
      operationId: `set-${name}`,
      definitionRef: { ...w.change.definitionRef, version: '2', digest: digest(worded) },
      action: { kind: 'set', value: 'w'.repeat(120_000) },
    })
    expect(set, JSON.stringify(set)).toMatchObject({ kind: 'committed' })
  }
  const { pages } = await pagesOf(w, 100)
  const read = pages
    .flat()
    .map(target => (JSON.parse(target) as { definitionId: string }).definitionId)
  expect(read.toSorted()).toEqual([...names, w.change.target.definitionId].toSorted())
  expect(pages.length).toBeGreaterThan(1)
}, 60_000)
it('a page may begin with the independent target at its key, or after it', async () => {
  const w = await open()
  await provisioned(w, [['domain-1'], ['domain-2'], ['domain-3']])
  const { providerId } = sibling(w.change.target, 'domain-1') as { providerId: string }
  const namesFrom = async (from: object) => {
    const page = {
      kind: 'independent' as const,
      after: [providerId, 'domain-1'] as const,
      limit: 2,
    }
    const basis = await w.catalog.read(w.principal, { ...w.view, page: { ...page, ...from } })
    if ('kind' in basis) throw new Error(JSON.stringify(basis))
    return basis.views.map(({ target }) => target.kind === 'independent' && target.definitionId)
  }
  expect(await namesFrom({ inclusive: true })).toEqual(['domain-1', 'domain-2'])
  expect(await namesFrom({})).toEqual(['domain-2', 'domain-3'])
}, 60_000)
it('refuses a page beside named targets or of a runtime view', async () => {
  const w = await open()
  const page = { kind: 'independent', after: null, limit: 10 } as const
  for (const wrong of [{ targets: [w.change.target] }, { mode: 'runtime' as const }])
    expect(await w.catalog.read(w.principal, { ...w.view, ...wrong, page })).toMatchObject({
      kind: 'rejected',
    })
}, 60_000)
it('binds pages to the complete captured basis and a finite lifetime', async () => {
  const w = await open()
  expect(
    await w.owner.mutate({
      kind: 'provision',
      operationId: 'second',
      expectedRevision: null,
      record: { ...w.record, target: sibling(w.change.target, 'second') },
    }),
  ).toMatchObject({ kind: 'committed' })
  const first = await w.service.queries.readCatalog(w.principal, request(w.view))
  if (first.kind !== 'catalog' || first.nextCursor === null) throw new Error(JSON.stringify(first))
  const next = { ...request(w.view), cursor: first.nextCursor }
  expect(await w.service.queries.readCatalog(w.principal, next)).toMatchObject({
    kind: 'catalog',
    entries: [{ target: { definitionId: 'second' } }],
  })
  w.setNow(61000)
  expect(await w.service.queries.readCatalog(w.principal, next)).toEqual({
    kind: 'rejected',
    reason: 'basis_changed',
  })
  w.setNow(1000)
  expect(await w.service.queries.readCatalog(w.principal, next)).toEqual({
    kind: 'rejected',
    reason: 'basis_changed',
  })
  expect(await w.write(w.principal, w.change)).toMatchObject({
    kind: 'committed',
  })
  expect(await w.service.queries.readCatalog(w.principal, next)).toEqual({
    kind: 'rejected',
    reason: 'basis_changed',
  })
  expect(await w.remove()).toEqual({ kind: 'succeeded' })
  expect(await w.service.queries.readCatalog(w.principal, next)).toEqual({
    kind: 'rejected',
    reason: 'forbidden',
  })
})
it('rejects a capture when its contributor is unloaded while SQL is pending', async () => {
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  const w = await openCatalogWorld({
    wrapCatalog: storage => ({
      ...storage,
      async commit(input) {
        if (input.identity.operation === 'settings.capture') {
          reached.resolve()
          await release.promise
        }
        return storage.commit(input)
      },
    }),
  })
  opened.push(w)
  const pending = w.service.queries.readCatalog(w.principal, request(w.view))
  await reached.promise
  w.registry.releaseContribution(w.registration.registrationId)
  release.resolve()
  expect(await pending).toEqual({ kind: 'rejected', reason: 'basis_changed' })
})

it('does not revive an expired explicit selection when the wall clock moves backwards', async () => {
  const w = await open()
  const runtime = {
    ...w.view,
    mode: 'runtime',
    targets: [w.change.target],
    selectionRef: w.selectionRef,
  }
  w.setNow(62000)
  expect(await w.service.queries.evaluate(w.principal, runtime)).toEqual({
    kind: 'rejected',
    reason: 'forbidden',
  })
  w.setNow(1000)
  expect(await w.service.queries.evaluate(w.principal, runtime)).toEqual({
    kind: 'rejected',
    reason: 'forbidden',
  })
})
it('counts only active requested standalone targets, not retired history', async () => {
  const w = await open()
  for (let i = 0; i < 128; i++) {
    const target = { ...w.change.target, definitionId: `retired-${i}` }
    expect(
      await w.owner.mutate({
        kind: 'provision',
        operationId: `add-${i}`,
        expectedRevision: null,
        record: { ...w.record, target },
      }),
    ).toMatchObject({ kind: 'committed' })
    expect(
      await w.owner.mutate({
        kind: 'retire',
        operationId: `retire-${i}`,
        expectedRevision: 1,
        target,
      }),
    ).toMatchObject({ kind: 'committed' })
  }
  expect(
    await w.service.queries.evaluate(w.principal, { ...w.view, targets: [w.change.target] }),
  ).toMatchObject({ kind: 'complete' })
  expect(await w.service.queries.readCatalog(w.principal, request(w.view))).toMatchObject({
    kind: 'catalog',
    entries: [{ target: w.change.target }],
  })
  expect(await w.write(w.principal, w.change)).toMatchObject({
    kind: 'committed',
  })
}, 30000)
it('recovers the original standalone owner operation and rejects reads after close', async () => {
  const w = await open()
  const command = {
    kind: 'retire' as const,
    operationId: 'owner-retire',
    target: w.change.target,
    expectedRevision: 1,
  }
  const result = await w.owner.mutate(command)
  expect(result).toMatchObject({ kind: 'committed', operationId: command.operationId })
  expect(await w.owner.getOperation(command.operationId)).toEqual(result)
  expect(await w.owner.getOperation('missing-operation')).toEqual({ kind: 'not_found' })
  expect(await w.owner.getOperation('')).toEqual({ kind: 'rejected', reason: 'invalid_input' })
  await w.owner.close()
  expect(await w.owner.getOperation(command.operationId)).toEqual({
    kind: 'rejected',
    reason: 'closing',
  })
})

it.each(['before', 'after'] as const)(
  'settles catalog capture when membership is revoked %s its SQL commit',
  async order => {
    const reached = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>()
    const w = await openCatalogWorld({
      wrapCatalog: storage => ({
        ...storage,
        async commit(input) {
          if (input.identity.operation !== 'settings.capture') return storage.commit(input)
          if (order === 'before') {
            reached.resolve()
            await release.promise
            return storage.commit(input)
          }
          const result = await storage.commit(input)
          reached.resolve()
          await release.promise
          return result
        },
      }),
    })
    opened.push(w)
    const pending = w.catalog.read(w.principal, w.view)
    try {
      await reached.promise
      expect(await w.remove()).toEqual({ kind: 'succeeded' })
    } finally {
      release.resolve()
    }
    expect(await pending).toMatchObject(
      order === 'before'
        ? { kind: 'rejected', reason: 'basis_changed' }
        : { completeness: 'complete' },
    )
    expect(await w.catalog.read(w.principal, w.view)).toEqual({
      kind: 'rejected',
      reason: 'forbidden',
    })
  },
)

function counted(file: string, queries: Record<string, string>) {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
  try {
    return Object.fromEntries(
      Object.entries(queries).map(([name, sql]) => [
        name,
        Number((db.prepare(sql).get() as { n: number }).n),
      ]),
    )
  } finally {
    db.close()
  }
}
const domainFile = (root: string, transactionDomain: string) =>
  join(root, 'domains', `${Buffer.from(transactionDomain).toString('hex')}.sqlite`)
function captureLeftovers(w: Awaited<ReturnType<typeof openCatalogWorld>>) {
  const receipts = (operation: string) =>
    `SELECT count(*) AS n FROM _sql_receipt WHERE operation = '${operation}'`
  return {
    ...counted(domainFile(w.world.root, w.world.domain.transactionDomain), {
      terminals: 'SELECT count(*) AS n FROM st_catalog_terminals',
      captures: receipts('settings.capture'),
      seals: receipts('settings.catalog-seal'),
    }),
    ...counted(domainFile(w.identityRoot, 'system.identity'), {
      reservations: 'SELECT count(*) AS n FROM id_standing_reservation',
      coordination: receipts('identity.coordination'),
    }),
  }
}

it('leaves no capture terminal, capture receipts or reservation once a management read settles', async () => {
  const w = await open()
  const before = captureLeftovers(w)
  const first = await w.catalog.read(w.principal, w.view)
  expect(first).toMatchObject({ completeness: 'complete' })
  const settled = { ...before, terminals: 0, captures: 0, seals: 0, reservations: 0 }
  expect(captureLeftovers(w)).toEqual(settled)
  expect(await w.catalog.read(w.principal, w.view)).toEqual(first)
  expect(captureLeftovers(w)).toEqual(settled)
})

it('keeps a successful read when the capture cleanup fails, and the next catalog clears what it kept', async () => {
  const warnings: string[] = []
  const w = await openCatalogWorld({
    warn: message => warnings.push(message),
    wrapCatalog: storage => ({
      ...storage,
      async commit(input) {
        return input.identity.operation === 'settings.catalog-release'
          ? { kind: 'unknown', identity: input.identity, diagnostic: 'fixture-lost' }
          : storage.commit(input)
      },
    }),
  })
  opened.push(w)
  const before = captureLeftovers(w)
  const first = await w.catalog.read(w.principal, w.view)
  expect(first).toMatchObject({ completeness: 'complete' })
  expect(warnings).toEqual(['settings catalog capture kept its records: unknown: fixture-lost'])
  expect(captureLeftovers(w)).toEqual({ ...before, terminals: 1, captures: 1, seals: 1 })
  expect(await w.reopenCatalog().read(w.principal, w.view)).toMatchObject({
    completeness: 'complete',
    views: 'views' in first ? first.views : [],
  })
  expect(captureLeftovers(w)).toEqual({ ...before, terminals: 0, captures: 0, seals: 0 })
})

it('settles and clears an interrupted capture on the next catalog first read', async () => {
  const w = await openCatalogWorld({
    wrapReservations: reservations => ({
      ...reservations,
      settle: async () => ({ kind: 'unavailable', diagnostic: 'fixture-interrupted' }),
    }),
  })
  opened.push(w)
  const before = captureLeftovers(w)
  expect(await w.catalog.read(w.principal, w.view)).toEqual({
    kind: 'rejected',
    reason: 'basis_changed',
  })
  expect(captureLeftovers(w)).toEqual({ ...before, terminals: 1, captures: 1, reservations: 1 })
  expect(await w.reopenCatalog().read(w.principal, w.view)).toMatchObject({
    completeness: 'complete',
  })
  expect(captureLeftovers(w)).toEqual({ ...before, terminals: 0, captures: 0, seals: 0 })
})
