import { describe, expect, it } from 'vitest'
import type { RunCallRecord, SessionLogObservation } from '@omne-harness/session-contract'
import { evidence, operationId, refused, succeeded } from '@omne-harness/session-contract/testing'
import { decodeEntry } from '../src/entries.ts'
import { materializeModelView } from '../src/model-view.ts'
import { open } from './scene.ts'

// A call the loop made of its own is kept for a person to read: its node, what it was asked, how it ended (C311).

const RECORD: RunCallRecord = {
  call: 3,
  node: 'fan/work',
  request: `sha256:${'a'.repeat(64)}`,
  outcome: { kind: 'received', answer: `sha256:${'b'.repeat(64)}` },
}

async function told(record: unknown) {
  const s = await open()
  const { run } = await s.active()
  const observation: SessionLogObservation = {
    ...s.base,
    run: run.run,
    execution: run.execution.execution,
    revision: '5',
    sequence: '1',
    source: evidence('recorded'),
    consequences: [{ kind: 'call-recorded', record: record as RunCallRecord }],
  }
  return { s, observation }
}

describe('a call of the loop, recorded for a person', () => {
  it('is kept with its node, what it was asked and how it ended, and the model is not shown it', async () => {
    const { s, observation } = await told(RECORD)
    const before = s.port.controls.entriesOf(s.base.tenant, s.base.session).length
    succeeded(await s.project(observation, operationId('record')), 'record')
    const all = s.port.controls.entriesOf(s.base.tenant, s.base.session)
    const row = all.slice(before).find(entry => entry.kind === 'run.call-recorded')
    if (row === undefined) throw new Error('no record was written')
    expect(decodeEntry(row)).toEqual({
      ok: { kind: 'run.call-recorded', run: observation.run, record: RECORD },
    })
    const shown = materializeModelView({ epoch: 'initial', rows: [] }, all).rows
    expect(shown.map(item => item.entry)).not.toContain(String(row.id))
  })

  it('takes the first call of an execution, numbered one', async () => {
    const { s, observation } = await told({ ...RECORD, call: 1 })
    succeeded(await s.project(observation, operationId('record')), 'record')
  })

  it('quarantines a wait on a producer the Session never registered', async () => {
    const { s, observation } = await told(RECORD)
    const binding = {
      producer: { kind: 'tool', call: 'never-call' },
      action: 'action',
      consumer: { owner: 'session', work: 'work', position: 'never', purpose: 'action' },
      request: evidence('request'),
      initiatingAttempt: null,
    }
    const waiting = {
      ...observation,
      consequences: [{ kind: 'waiting', waiting: [{ kind: 'producer', binding, position: 'p' }] }],
    }
    expect(await s.project(waiting as SessionLogObservation, operationId('wait'))).toMatchObject({
      failure: { kind: 'quarantined', diagnostic: expect.stringContaining('waiting.registration') },
    })
  })

  it('told again under another operation, is refused for the operation; told otherwise, as not what was recorded', async () => {
    const { s, observation } = await told(RECORD)
    succeeded(await s.project(observation, operationId('record')), 'record')
    expect(refused(await s.project(observation, operationId('again')), 'again')).toMatchObject({
      kind: 'invalid',
      field: 'operation',
    })
    const malformed = {
      ...observation,
      consequences: [{ kind: 'call-recorded', record: { ...RECORD, node: '' } }],
    }
    expect(
      refused(await s.project(malformed as SessionLogObservation, operationId('again')), 'again'),
    ).toMatchObject({ kind: 'invalid', field: 'history.execution.facts' })
  })

  it.each([
    [
      'a call that is not a number from one',
      { ...RECORD, call: 0 },
      'recorded.call',
      'not a call number',
    ],
    ['a call that is not a number', { ...RECORD, call: '3' }, 'recorded.call', 'not a call number'],
    ['a node with no name', { ...RECORD, node: ' ' }, 'recorded.node', 'not text'],
    ['a request that names no content', { ...RECORD, request: '' }, 'recorded.request', 'not text'],
    ['an end that is not told', { ...RECORD, outcome: null }, 'recorded.outcome', 'not an object'],
    [
      'an end that is not an object',
      { ...RECORD, outcome: 'x' },
      'recorded.outcome',
      'not an object',
    ],
    [
      'an end of no kind',
      { ...RECORD, outcome: { ...RECORD.outcome, kind: '' } },
      'recorded.outcome.kind',
      'not text',
    ],
    [
      'an end that names no content',
      { ...RECORD, outcome: { kind: 'inline', answer: 7 } },
      'recorded.outcome.answer',
      'not text',
    ],
  ])('%s is refused by its field, and nothing is written', async (_name, record, field, reason) => {
    const { s, observation } = await told(record)
    const before = s.port.controls.entriesOf(s.base.tenant, s.base.session)
    expect(refused(await s.project(observation, operationId('record')), 'record')).toMatchObject({
      kind: 'invalid',
      field,
      reason,
    })
    expect(s.port.controls.entriesOf(s.base.tenant, s.base.session)).toEqual(before)
  })
})
