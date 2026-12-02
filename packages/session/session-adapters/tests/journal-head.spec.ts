import { describe, expect, it } from 'vitest'
import type { Material } from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { ok } from './fixtures/common-journal.ts'
import { askedOf, commitOf, nextCall, read } from './fixtures/loop-writes.ts'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const CONSUMER = { owner: 'suite', work: 'work', position: 'at', purpose: 'action' }

function factsMaterial(name: string): Material<ContentBlock> {
  return {
    kind: 'facts',
    schema: { owner: 'suite', name: 'payload', revision: '1', digest: 'fixture' },
    value: { kind: 'string', value: name },
  }
}

/** An append whose one entry asks a call: the record's own facts, under the core envelope. */
async function commit(s: SqlScene, name: string) {
  const append = [askedOf(nextCall(await read(s)), name)]
  return s.view.loopJournal.appendLoop(await commitOf(s, name, { append }))
}

function lastFamilyKinds(s: SqlScene): string[] {
  const rows = s.controls?.select(
    `SELECT kind, body FROM er_fact WHERE session = '${s.access.session}' AND pub = (SELECT MAX(pub) FROM er_fact WHERE session = '${s.access.session}') ORDER BY ord`,
  ).rows
  return (rows ?? [])
    .map(row => String(row[0]))
    .filter(kind => kind !== 'batch' && !kind.startsWith('core.'))
}

function lastEnvelopeDigest(s: SqlScene): string {
  const rows = s.controls?.select(
    `SELECT body FROM er_fact WHERE session = '${s.access.session}' AND ord = 0 AND pub = (SELECT MAX(pub) FROM er_fact WHERE session = '${s.access.session}')`,
  ).rows
  const body = rows?.[0]?.[0]
  const text = body === undefined ? '{}' : unpackText(body as Uint8Array)
  return String((JSON.parse(text) as { digest?: string }).digest ?? '')
}

describe('the head of the provider and the log of the core across a material preserve', () => {
  it('the commit after a preserve still stores the facts of the core, with the core envelope', async () => {
    const s = await sqlScene('head-preserve')
    ok(await s.view.loopJournal.openLoop(s.openInput))
    ok(await commit(s, 'before'))
    expect(lastFamilyKinds(s)).toEqual(['loop.entry'])
    expect(lastEnvelopeDigest(s)).toMatch(/^appendLoop:/)

    ok(
      await s.view.materials.preserve({
        ...s.access,
        execution: s.execution,
        identity: 'kept',
        consumer: CONSUMER,
        value: factsMaterial('kept'),
      }),
    )
    expect(lastFamilyKinds(s)).toEqual(['material.preserved'])

    ok(await commit(s, 'after'))
    expect(lastFamilyKinds(s)).toEqual(['loop.entry'])
    expect(lastEnvelopeDigest(s)).toMatch(/^appendLoop:/)
  })
})
