import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { SettingDefinitionsSchema, type SettingsTarget } from '@omne-harness/settings'
import { json } from '../src/encoding.ts'
import {
  SOURCE_RETENTION_OWNER,
  SOURCE_SNAPSHOT_PARTICIPANT,
} from '../src/source-retention-schema.ts'
import type { StandaloneProvisionItem } from '../src/standalone.ts'
import { openPreparedTargetWorld } from './prepared-target-world.ts'
import { definition } from './world.ts'

const opened: { close(): Promise<void> }[] = []
afterEach(async () => {
  for (const world of opened.splice(0)) await world.close()
})

async function open() {
  const w = await openPreparedTargetWorld({ actions: ['set', 'clear', 'lock', 'unlock'] })
  opened.push(w)
  return w
}

type World = Awaited<ReturnType<typeof open>>

function recordWith(w: World, definitionId: string, version = '1') {
  const recordDefinition = SettingDefinitionsSchema.parse({
    ...definition,
    definitionId,
    version,
  })
  return {
    ...w.record,
    target: { ...w.target, definitionId },
    definition: recordDefinition,
  }
}

const itemOf = (record: ReturnType<typeof recordWith>, allowUpdate?: boolean) => ({
  record,
  ...(allowUpdate === undefined ? {} : { allowUpdate }),
})

function snapshot(w: World): unknown {
  const file = join(
    w.root,
    'domains',
    `${Buffer.from(w.domain.transactionDomain).toString('hex')}.sqlite`,
  )
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
  try {
    const rows = (table: string) =>
      db.prepare(`select * from ${table} order by 1, 2`).all() as Record<string, unknown>[]
    return { targets: rows('st_targets'), definitions: rows('st_definitions') }
  } finally {
    db.close()
  }
}

async function reserveSource(w: World, target: SettingsTarget) {
  const request = {
    source: { domain: w.domain, target },
    destination: {
      ownerRef: 'settings',
      identity: { domain: w.domain, principalRef: 'fixture', operation: { kind: 'test' } },
      attemptId: 'attempt-1',
      commandDigest: 'a'.repeat(64),
      route: 'settings.destination',
    },
  }
  return w.storage.commit({
    identity: {
      ...w.domain,
      operation: 'test.reserve',
      protocolVersion: '2',
      operationKey: randomUUID(),
    },
    combinationVersion: w.ownerOptions.combinationVersion,
    manifestDigest: w.ownerOptions.manifestDigest,
    commands: [
      { participant: SOURCE_SNAPSHOT_PARTICIPANT, facts: { request: json(request) } },
      { participant: SOURCE_RETENTION_OWNER, facts: { kind: 'reserve', request: json(request) } },
    ],
  })
}

async function referenceProvisionMany(
  w: World,
  items: readonly StandaloneProvisionItem[],
  prefix: string,
): Promise<{ revisions: number[]; statuses: string[] }> {
  const revisions: number[] = []
  const statuses: string[] = []
  for (const [index, item] of items.entries()) {
    const current = await w.owner.readTarget(item.record.target)
    if (current.kind === 'rejected') throw new Error(JSON.stringify(current))
    let expectedRevision: number | null = null
    if (current.kind === 'found') {
      let revision = current.projection.ownerRevision
      statuses.push(current.retired ? 'inactive' : 'ready')
      if (current.retired) {
        revisions.push(revision)
        continue
      }
      if (
        current.withdrawn !== true &&
        JSON.stringify(current.projection.definition) === JSON.stringify(item.record.definition)
      ) {
        revisions.push(revision)
        continue
      }
      if (current.withdrawn === true) {
        const restored = await w.owner.mutate({
          kind: 'restore',
          operationId: `${prefix}-restore-${String(index)}`,
          target: item.record.target,
          expectedRevision: revision,
        })
        if (restored.kind !== 'committed') throw new Error(JSON.stringify(restored))
        revision = restored.revision
        const after = await w.owner.readTarget(item.record.target)
        if (
          after.kind === 'found' &&
          JSON.stringify(after.projection.definition) === JSON.stringify(item.record.definition)
        ) {
          revisions.push(revision)
          continue
        }
      }
      expectedRevision = revision
    } else statuses.push('ready')
    const result = await w.owner.mutate({
      kind: 'provision',
      operationId: `${prefix}-provision-${String(index)}`,
      expectedRevision,
      record: item.record,
    })
    if (result.kind !== 'committed') throw new Error(JSON.stringify(result))
    revisions.push(result.revision)
  }
  return { revisions, statuses }
}

describe('provisionMany', () => {
  it('provisions a batch in one commit, emits changes and recalls the same operation', async () => {
    const w = await open()
    const records = [recordWith(w, 'preferences'), recordWith(w, 'other')]
    const changes: SettingsTarget[] = []
    const stop = w.owner.changes.subscribe(change => void changes.push(change.domain))
    const first = await w.owner.provisionMany({
      operationId: 'batch-1',
      items: records.map(record => ({ record })),
    })
    expect(first).toMatchObject({
      kind: 'committed',
      operationId: 'batch-1',
      changed: true,
      items: [
        { target: records[0]!.target, status: 'ready', revision: 1 },
        { target: records[1]!.target, status: 'ready', revision: 1 },
      ],
    })
    expect(changes).toHaveLength(2)
    stop()
    expect(await w.owner.readTarget(records[0]!.target)).toMatchObject({
      kind: 'found',
      retired: false,
      projection: { ownerRevision: 1, definitionRef: { definitionId: 'preferences' } },
    })
    expect(
      await w.owner.provisionMany({
        operationId: 'batch-1',
        items: records.map(record => ({ record })),
      }),
    ).toEqual(first)
    expect(
      await w.owner.provisionMany({ operationId: 'batch-1', items: [{ record: records[0]! }] }),
    ).toMatchObject({ kind: 'rejected', reason: 'operation_conflict' })
    expect(await w.owner.provisionMany({ operationId: 'empty', items: [] })).toMatchObject({
      kind: 'rejected',
      reason: 'invalid_input',
    })
  })

  it('restores a withdrawn target, and leaves a retired one as it is without holding up the rest', async () => {
    const w = await open()
    const first = recordWith(w, 'preferences')
    expect(
      (await w.owner.provisionMany({ operationId: 'p1', items: [{ record: first }] })).kind,
    ).toBe('committed')
    expect(
      await w.owner.mutate({
        kind: 'withdraw',
        operationId: 'withdraw',
        target: first.target,
        expectedRevision: 1,
      }),
    ).toMatchObject({ kind: 'committed', revision: 2 })
    expect(
      await w.owner.provisionMany({
        operationId: 'p2',
        items: [{ record: recordWith(w, 'preferences', '2') }],
      }),
    ).toMatchObject({
      kind: 'committed',
      items: [{ target: first.target, status: 'ready', revision: 4 }],
    })
    expect(await w.owner.readTarget(first.target)).toMatchObject({
      kind: 'found',
      retired: false,
      projection: { ownerRevision: 4, definition: { version: '2' } },
    })
    expect(await w.owner.readTarget(first.target)).not.toMatchObject({ withdrawn: true })

    expect(
      await w.owner.mutate({
        kind: 'retire',
        operationId: 'retire',
        target: first.target,
        expectedRevision: 4,
      }),
    ).toMatchObject({ kind: 'committed', revision: 5 })
    const second = recordWith(w, 'other')
    const retired = await w.owner.readTarget(first.target)
    const changes: SettingsTarget[] = []
    const stop = w.owner.changes.subscribe(change => void changes.push(change.domain))
    expect(
      await w.owner.provisionMany({
        operationId: 'p3',
        items: [{ record: recordWith(w, 'preferences', '3') }, { record: second }],
      }),
    ).toEqual({
      kind: 'committed',
      operationId: 'p3',
      changed: true,
      items: [
        { target: first.target, status: 'inactive', revision: 5 },
        { target: second.target, status: 'ready', revision: 1 },
      ],
    })
    stop()
    expect(changes).toEqual([second.target])
    expect(retired).toMatchObject({ kind: 'found', retired: true })
    expect(await w.owner.readTarget(first.target)).toEqual(retired)
    const before = snapshot(w)
    expect(
      await w.owner.provisionMany({ operationId: 'p4', items: [{ record: first }] }),
    ).toMatchObject({ kind: 'committed', changed: false, items: [{ status: 'inactive' }] })
    expect(snapshot(w)).toEqual(before)
  })

  it('does not hand a provisioned target to another source owner, and writes nothing', async () => {
    const w = await open()
    const first = recordWith(w, 'preferences')
    await w.owner.provisionMany({ operationId: 'p1', items: [{ record: first }] })
    const before = snapshot(w)
    const taken = {
      ...first,
      sources: first.sources.map(source => ({ ...source, ownerRef: 'another-owner' })),
    }
    expect(
      await w.owner.provisionMany({
        operationId: 'p2',
        items: [{ record: recordWith(w, 'other') }, { record: taken }],
      }),
    ).toEqual({ kind: 'rejected', reason: 'basis_changed' })
    expect(snapshot(w)).toEqual(before)
  })

  it('honors allowUpdate false and rejects a blocked source gate', async () => {
    const w = await open()
    const first = recordWith(w, 'preferences')
    await w.owner.provisionMany({ operationId: 'p1', items: [{ record: first }] })
    expect(
      await w.owner.provisionMany({
        operationId: 'p2',
        items: [itemOf(recordWith(w, 'preferences', '2'), false)],
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'definition_changed' })
    expect(
      await w.owner.provisionMany({
        operationId: 'p3',
        items: [itemOf(recordWith(w, 'preferences', '2'), true)],
      }),
    ).toMatchObject({
      kind: 'committed',
      items: [{ status: 'ready', revision: 2 }],
    })
    expect(await w.owner.readTarget(first.target)).toMatchObject({
      kind: 'found',
      projection: { definition: { version: '2' } },
    })

    const reserved = await reserveSource(w, first.target)
    if (reserved.kind !== 'committed') throw new Error(JSON.stringify(reserved))
    const before = snapshot(w)
    expect(
      await w.owner.provisionMany({ operationId: 'p4', items: [{ record: first }] }),
    ).toMatchObject({ kind: 'rejected', reason: 'basis_changed' })
    expect(snapshot(w)).toEqual(before)
  })

  it('takes a version worded otherwise only from who makes it out of what it means, and never one that means something else', async () => {
    const w = await open()
    const first = recordWith(w, 'preferences')
    const reword = (title: string) => ({
      ...first,
      definition: {
        ...first.definition,
        groups: first.definition.groups.map(group => ({ ...group, title })),
      },
    })
    const give = (operationId: string, record: typeof first, versionOfMeaning?: true) =>
      w.owner.provisionMany({
        operationId,
        items: [{ record, ...(versionOfMeaning === undefined ? {} : { versionOfMeaning }) }],
      })
    const refused = { kind: 'rejected', reason: 'definition_changed' }
    expect(await give('p1', first)).toMatchObject({ kind: 'committed' })
    expect(await give('p2', reword('Said otherwise'))).toEqual(refused)
    expect(
      await give('p3', { ...first, definition: { ...first.definition, items: [] } }, true),
    ).toEqual(refused)
    expect(await give('p4', reword('Said otherwise'), true)).toMatchObject({
      kind: 'committed',
      changed: true,
    })
    expect(await w.owner.readTarget(first.target)).toMatchObject({
      kind: 'found',
      projection: { definition: { version: '1', groups: [{ title: 'Said otherwise' }] } },
    })
    // Another version between the two does not make the first one unknown.
    expect(await give('p5', recordWith(w, 'preferences', '2'))).toMatchObject({ kind: 'committed' })
    expect(await give('p6', reword('And once more'), true)).toMatchObject({
      kind: 'committed',
      changed: true,
    })
  })

  it('matches the per-item reference flow on random batches', async () => {
    const left = await open()
    const right = await openPreparedTargetWorld({
      actions: ['set', 'clear', 'lock', 'unlock'],
      bound: { scopeRef: left.target.scopeRef, principalRef: left.context.principalRef },
    })
    opened.push(right)
    const names = ['preferences', 'other', 'third', 'fourth']
    const seen = new Set<string>()
    let retiredSeen = 0
    let state = 0x9e3779b9
    const next = (bound: number): number => {
      state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d)
      state = Math.imul(state ^ (state >>> 12), 0x297a2d39)
      state ^= state >>> 15
      return (state >>> 0) % bound
    }
    for (let seed = 0; seed < 48; seed += 1) {
      if (seed % 3 === 1) {
        const pick = names[next(4)]!
        const target = { ...left.target, definitionId: pick }
        const current = await left.owner.readTarget(target)
        if (current.kind === 'found' && !current.retired && current.withdrawn !== true) {
          for (const side of [left, right]) {
            const result = await side.owner.mutate({
              kind: seed === 25 ? 'retire' : 'withdraw',
              operationId: `leave-${String(seed)}`,
              target,
              expectedRevision: current.projection.ownerRevision,
            })
            if (result.kind !== 'committed') throw new Error(JSON.stringify(result))
          }
        }
      }
      const count = 1 + next(3)
      const indices = new Set<number>()
      while (indices.size < count) indices.add(next(4))
      const items = [...indices].map(index =>
        itemOf(
          recordWith(left, names[index]!, next(2) === 0 ? '1' : '2'),
          next(2) === 0 ? true : undefined,
        ),
      )
      const signature = JSON.stringify(
        items.map(item => [
          item.record.target.definitionId,
          item.record.definition.version,
          item.allowUpdate ?? null,
        ]),
      )
      seen.add(signature)
      const batch = await left.owner.provisionMany({
        operationId: `batch-${String(seed)}`,
        items,
      })
      if (batch.kind !== 'committed') throw new Error(JSON.stringify(batch))
      const reference = await referenceProvisionMany(right, items, `ref-${String(seed)}`)
      expect(batch.items.map(item => item.revision)).toEqual(reference.revisions)
      expect(batch.items.map(item => item.status)).toEqual(reference.statuses)
      if (reference.statuses.includes('inactive')) retiredSeen += 1
      expect(snapshot(left)).toEqual(snapshot(right))
      for (const name of names) {
        const target = { ...left.target, definitionId: name }
        expect(await left.owner.readTarget(target)).toEqual(await right.owner.readTarget(target))
      }
    }
    console.log(`provisionMany random differential distinct=${String(seen.size)}`)
    expect(seen.size).toBeGreaterThanOrEqual(32)
    expect(retiredSeen).toBeGreaterThan(0)
  })
})
