import { AsyncLocalStorage } from 'node:async_hooks'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerEntryAccess } from '../src/index.ts'
import {
  MESSAGE_ID,
  PROOF,
  TENANT,
  call,
  observe,
  startAccessFixture,
  type AccessFixture,
} from './support/access-kit.ts'

type Hold = NonNullable<ServerEntryAccess['unitHold']>
type Asked = Parameters<Hold>[0]
type Answer = Awaited<ReturnType<Hold>>

const noteBody = '{"noteId":"n-1"}'
const unitNow = new AsyncLocalStorage<string>()

let fixture: AccessFixture | undefined
let asked: Asked[]

afterEach(async () => {
  await fixture?.stop()
  fixture = undefined
})

async function entry(answer: Answer): Promise<AccessFixture> {
  asked = []
  fixture = await startAccessFixture({
    unitHold: async input => {
      asked.push(input)
      return answer
    },
  })
  return fixture
}

const inUnit = (unit: string): Answer => ({
  kind: 'held',
  within: run => unitNow.run(unit, run),
})

describe('a request whose unit the assembly is asked about', () => {
  it('is asked with its path, its headers and the body as the contract read it, once', async () => {
    const started = await entry({ kind: 'held' })
    const reply = await call(started.port, 'read-note', { body: noteBody })
    expect(reply.status).toBe(200)
    expect(asked.map(({ path, body }) => ({ path, body }))).toEqual([
      { path: '/api/notes/v1/read-note', body: { noteId: 'n-1' } },
    ])
    expect(asked[0]?.headers).toMatchObject({
      authorization: `Bearer ${PROOF}`,
      'omne-acting-tenant': TENANT,
      'omne-message-id': MESSAGE_ID,
    })
  })

  it('held elsewhere is answered 409 with the owner and never reaches the handler', async () => {
    const started = await entry({ kind: 'elsewhere', owner: 'worker-2' })
    const reply = await call(started.port, 'read-note', { body: noteBody })
    expect([reply.status, reply.text]).toEqual([409, ''])
    expect(reply.headers['x-omne-unit-owner']).toBe('worker-2')
    expect(reply.headers['x-omne-unit']).toBeUndefined()
    expect(started.notes.calls).toEqual([])
    expect(started.log.entries).toEqual([{ name: 'read-note', left: true }])
    expect(started.log.leaveCounts).toEqual([1])
    expect(started.diagnostics).toEqual([])
  })

  it('whose holder cannot be told is answered 503 with the reason and never reaches the handler', async () => {
    const started = await entry({ kind: 'unavailable', diagnostic: 'storage-away' })
    const reply = await call(started.port, 'read-note', { body: noteBody })
    expect([reply.status, reply.text]).toEqual([503, ''])
    expect(reply.headers['x-omne-unit']).toBe('storage-away')
    expect(reply.headers['x-omne-unit-owner']).toBeUndefined()
    expect(started.notes.calls).toEqual([])
    expect(started.log.entries).toEqual([{ name: 'read-note', left: true }])
    expect(started.log.leaveCounts).toEqual([1])
    expect(started.diagnostics).toEqual([])
  })

  it('refused because the login may not act for the tenant it names is answered denied and never reaches the handler', async () => {
    const started = await entry({ kind: 'refused' })
    const reply = await call(started.port, 'read-note', { body: noteBody })
    expect(JSON.parse(reply.text)).toMatchObject({ outcome: 'denied' })
    expect(started.notes.calls).toEqual([])
    expect(started.log.entries).toEqual([{ name: 'read-note', left: true }])
  })

  it('is asked with a way to learn whether its login acts for a tenant, answered by the identity', async () => {
    const started = await entry({ kind: 'held' })
    await call(started.port, 'read-note', { body: noteBody })
    expect(await asked[0]?.actsFor?.(TENANT)).toBe('yes')
    started.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    expect(await asked[0]?.actsFor?.('tenant-other')).toBe('no')
    started.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'basis-unavailable' } }
    expect(await asked[0]?.actsFor?.('tenant-other')).toBe('unknown')
  })

  it('takes the tenant an acting-tenant operation was signed for as acted for, without asking the identity again', async () => {
    const started = await entry({ kind: 'held' })
    await call(started.port, 'open-note', { body: noteBody })
    started.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    expect(await asked[0]?.actsFor?.(TENANT)).toBe('yes')
    expect(await asked[0]?.actsFor?.('tenant-other')).toBe('no')
  })

  it('is not asked before the body reads: a body the contract refuses is answered without asking', async () => {
    const started = await entry({ kind: 'elsewhere', owner: 'worker-2' })
    const reply = await call(started.port, 'read-note', { body: '{' })
    expect(reply.status).toBe(400)
    expect(asked).toEqual([])
  })
})

describe('a request the assembly holds with a surrounding of its own', () => {
  it('has its handler run inside that surrounding, and what the handler answered leaves as usual', async () => {
    const started = await entry(inUnit('unit-a'))
    const seen: (string | undefined)[] = []
    started.notes.scripts['read-note'] = async (_call, body: { noteId: string }) => {
      seen.push(unitNow.getStore())
      await Promise.resolve()
      seen.push(unitNow.getStore())
      return { outcome: 'succeeded', body: { noteId: body.noteId, title: 'inside' } }
    }
    const reply = await call(started.port, 'read-note', { body: noteBody })
    expect([reply.status, reply.text]).toEqual([
      200,
      '{"outcome":"succeeded","body":{"noteId":"n-1","title":"inside"}}',
    ])
    expect(seen).toEqual(['unit-a', 'unit-a'])
    expect(unitNow.getStore()).toBeUndefined()
  })

  it('has the source of an observation opened inside that surrounding', async () => {
    const started = await entry(inUnit('unit-b'))
    const seen: (string | undefined)[] = []
    started.notes.sources['watch-note'] = async () => {
      seen.push(unitNow.getStore())
      return { outcome: 'denied' }
    }
    const stream = observe(started.port, 'watch-note')
    await stream.ended
    expect(seen).toEqual(['unit-b'])
  })

  it('held with none runs the handler as it is', async () => {
    const started = await entry({ kind: 'held' })
    const seen: (string | undefined)[] = []
    started.notes.scripts['read-note'] = async (_call, body: { noteId: string }) => {
      seen.push(unitNow.getStore())
      return { outcome: 'succeeded', body: { noteId: body.noteId, title: 'plain' } }
    }
    const reply = await call(started.port, 'read-note', { body: noteBody })
    expect(reply.status).toBe(200)
    expect(seen).toEqual([undefined])
  })

  it('a fault thrown out of the surrounding is the request fault it would be without one', async () => {
    const started = await entry({
      kind: 'held',
      within: () => Promise.reject(new Error('surrounding broke')),
    })
    const reply = await call(started.port, 'read-note', { body: noteBody }).catch(
      (error: unknown) => error,
    )
    expect(started.notes.calls).toEqual([])
    expect(started.diagnostics.map(event => event.code)).toContain('access.request-fault')
    expect(started.log.entries).toEqual([{ name: 'read-note', left: true }])
    expect(reply).toBeDefined()
  })

  it('ends an open observation for a unit when that unit is dropped, leaving other units open', async () => {
    let tag = 'unit-drop'
    fixture = await startAccessFixture({
      unitHold: async () => ({
        kind: 'held',
        unit: tag,
        within: run => unitNow.run(tag, run),
      }),
    })
    const open = (label: string) => {
      tag = label
      return observe(fixture!.port, 'watch-note', {
        headers: { 'omne-message-id': `msg-${label}` },
      })
    }
    const dropped = open('unit-drop')
    expect(await dropped.status).toBe(200)
    const kept = open('unit-keep')
    expect(await kept.status).toBe(200)
    fixture.entry.endUnitObservations('unit-drop')
    await dropped.ended
    expect(dropped.events()).toContainEqual({ kind: 'ended', reason: 'unavailable' })
    expect(kept.events()).not.toContainEqual(expect.objectContaining({ kind: 'ended' }))
    kept.close()
    await kept.ended
  })

  it('says whether somebody watches a unit, and when the last who did is gone', async () => {
    const unwatched: string[] = []
    fixture = await startAccessFixture({
      unitHold: async () => ({ kind: 'held', unit: 'unit-1', within: run => run() }),
      onUnitUnwatched: unit => unwatched.push(unit),
    })
    const { entry, port } = fixture
    expect(entry.unitWatched('unit-1')).toBe(false)
    const watching = observe(port, 'watch-note', { headers: { 'omne-message-id': 'msg-1' } })
    expect(await watching.status).toBe(200)
    expect([entry.unitWatched('unit-1'), entry.unitWatched('unit-2')]).toEqual([true, false])
    watching.close()
    await vi.waitFor(() => expect(unwatched).toEqual(['unit-1']))
    expect(entry.unitWatched('unit-1')).toBe(false)
  })
})
