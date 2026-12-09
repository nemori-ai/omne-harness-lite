import { describe, expect, it } from 'vitest'
import type { Message, MessageId } from '@omne-harness/message'
import {
  decide,
  expectedRevision,
  type ResidentAdoption,
  type ResidentKey,
  type ResidentTool,
  type SessionCommand,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { creation, evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { toJsonValue } from '../src/entries.ts'
import { scene } from './scene.ts'

const reads = { compaction: null }
type Scene = ReturnType<typeof scene>

const tool = (name: string): ResidentTool => ({
  capability: name,
  version: '1',
  shape: toJsonValue({ name }),
  admitted: evidence(`${name}@1`),
})
const keyed = (...names: string[]) =>
  names.map(name => ({ capability: name, key: name.toLowerCase() as ResidentKey }))
const said = (text: string, role: Message['role'] = 'system_reminder'): Message =>
  ({
    id: `msg_${text}` as MessageId,
    role,
    blocks: [
      {
        kind: 'text',
        id: `blk_${text}` as never,
        visibility: { toHuman: true, toModel: true },
        text,
      },
    ],
  }) as Message
const NOTICE = said('Shell was adopted: call it through Tools')

/** A reload that names no run and brings the residents the session adopts with it. */
const reload = (s: Scene, snapshot: WorkSnapshot, residentAdoption: ResidentAdoption) =>
  ({
    kind: 'reload',
    input: {
      ...s.base,
      operation: operationId('reload-idle'),
      run: null,
      expected: expectedRevision(snapshot, 'reload'),
      candidate: { ...snapshot.definition.adopted, digest: 'sha256:newer' },
      residentAdoption,
    },
  }) satisfies SessionCommand

const written = (decision: ReturnType<typeof decide>) =>
  decision.kind === 'entries' ? decision.entries.map(entry => entry.kind) : decision

/** A session that keeps Files and has ended one run. */
async function ranOnce() {
  const s = scene()
  await s.create(
    creation({ residentAdoption: { residents: [tool('Files')], keys: keyed('Files') } }),
  )
  await s.accept('first')
  await s.start()
  const { run } = await s.active()
  succeeded(
    await s.commit({
      kind: 'finishRun',
      input: {
        ...s.base,
        operation: operationId('end'),
        run: run.run,
        expected: expectedRevision(await s.read(), 'finishRun'),
        bounded: { kind: 'uninterpretable', evidence: evidence('bounded') },
      },
    }),
    'end',
  )
  return s
}

const WITH_SHELL = { residents: [tool('Shell')], keys: keyed('Files', 'Shell') }

describe('what the model is told when a session adopts a resident tool', () => {
  it('is written in the commit that admits the tool, right after it, once the session has run', async () => {
    const s = await ranOnce()
    const snapshot = await s.read()
    const decision = decide(
      snapshot,
      reload(s, snapshot, { ...WITH_SHELL, notice: NOTICE }),
      [],
      null,
      reads,
    )
    expect(written(decision)).toEqual([
      'session.tool-resident-admitted',
      'message.system_reminder',
      'session.adoption',
    ])
    succeeded(await s.commit(reload(s, snapshot, { ...WITH_SHELL, notice: NOTICE })), 'reload')
    const rows = s.port.controls.entriesOf(s.access.tenant, s.access.session)
    const admitted = rows.findLast(row => row.kind === 'session.tool-resident-admitted')
    const told = rows.findLast(row => row.kind === 'message.system_reminder')
    expect(told?.revision).toBe(admitted?.revision)
  })

  it('is not written when the adoption admits no tool the session did not keep', async () => {
    const s = await ranOnce()
    const snapshot = await s.read()
    const same = { residents: [tool('Files')], keys: keyed('Files'), notice: NOTICE }
    expect(written(decide(snapshot, reload(s, snapshot, same), [], null, reads))).toEqual([
      'session.adoption',
    ])
  })

  it('is not written when the adoption brings no notice', async () => {
    const s = await ranOnce()
    const snapshot = await s.read()
    expect(written(decide(snapshot, reload(s, snapshot, WITH_SHELL), [], null, reads))).toEqual([
      'session.tool-resident-admitted',
      'session.adoption',
    ])
  })

  it('is not written before the first run: the first request declares every tool the session keeps', async () => {
    const s = scene()
    await s.create()
    const snapshot = await s.read()
    const first = { residents: [tool('Shell')], keys: keyed('Shell'), notice: NOTICE }
    expect(written(decide(snapshot, reload(s, snapshot, first), [], null, reads))).toEqual([
      'session.tool-resident-admitted',
      'session.adoption',
    ])
  })

  it('is written before the first run of a forked session: its first request carries the declarations of its source', async () => {
    const s = scene()
    await s.create()
    const made = await s.read()
    const fork = { source: made.session, point: { epoch: 'epoch:1', upper: '2', position: '3' } }
    const snapshot = { ...made, creation: { ...made.creation, fork } }
    const first = { residents: [tool('Shell')], keys: keyed('Shell'), notice: NOTICE }
    expect(written(decide(snapshot, reload(s, snapshot, first), [], null, reads))).toEqual([
      'session.tool-resident-admitted',
      'message.system_reminder',
      'session.adoption',
    ])
  })

  it('is refused when it is no system reminder', async () => {
    const s = await ranOnce()
    const snapshot = await s.read()
    const wrong = { ...WITH_SHELL, notice: said('hello', 'user') }
    expect(decide(snapshot, reload(s, snapshot, wrong), [], null, reads)).toEqual({
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'residentAdoption.notice',
        reason: 'not a system reminder',
      },
    })
  })
})
