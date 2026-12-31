import { describe, expect, it } from 'vitest'
import {
  foldLoopRecord,
  type InputBatchId,
  type LoopData,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { recordedForPeople } from '../src/engine/call-records.ts'

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'official', version: '1', attendance: 'attended', closing: 'custody' },
}
const TOOK: LoopRecordEntry[] = [
  { kind: 'taken', call: 1, batch: 'batch-1' as InputBatchId },
  { kind: 'fed', call: 1, answer: { kind: 'inline', value: { progression: 'continue' } } },
]
const REQUEST: LoopData = { name: 'read_file', arguments: { path: 'NOTES.md' } }
const action = 'loop-call-2' as never

function askedWith(target: unknown) {
  const asked = { kind: 'asked', call: 2, target, request: REQUEST } as LoopRecordEntry
  const folded = foldLoopRecord([ADOPTED, ...TOOK, asked])
  if (!('ok' in folded)) throw new Error(`the record breaks ${folded.failure.rule}`)
  return folded.ok
}

describe('the calls a person reads, in a write of the record, with the answer fed to each (C311)', () => {
  const fed: LoopRecordEntry = { kind: 'fed', call: 2, answer: { kind: 'inline', value: 'x' } }

  it.each([
    ['a tool, code or agent node', { kind: 'tool', tool: 'Files', action }, true],
    ['a workflow node', { kind: 'tool', tool: 'DynamicWorkflow', action }, true],
    ['a chat node', { kind: 'model', action, named: 'chat' }, true],
    ['a decide node', { kind: 'model', action, named: 'decide' }, true],
    ['a generate node', { kind: 'model', action, named: 'generate' }, true],
    ['an embed node', { kind: 'model', action, named: 'embed' }, true],
    ['a rerank node', { kind: 'model', action, named: 'rerank' }, true],
    ['the model call of the conversation', { kind: 'model', action }, false],
    ['a live call', { kind: 'model', action, named: 'live' }, false],
  ])('%s: recorded %s', (_name, target, recorded) => {
    expect(recordedForPeople(askedWith(target), [fed])).toEqual(
      recorded ? [{ call: 2, request: REQUEST, fed }] : [],
    )
  })

  it('records only what the write feeds: an ask alone, or an answer to another call, is not', () => {
    const view = askedWith({ kind: 'tool', tool: 'Files', action })
    expect(recordedForPeople(view, [])).toEqual([])
    expect(recordedForPeople(view, [{ ...fed, call: 1 }])).toEqual([])
    const issued = { kind: 'issued', call: 2, target: { kind: 'tool', tool: 'Files', action } }
    expect(recordedForPeople(view, [issued as LoopRecordEntry])).toEqual([])
  })

  it('records a call a cancel withdraws when the write writes why: withdrawn, with what it was asked (C307)', () => {
    const view = askedWith({ kind: 'tool', tool: 'Files', action })
    const cause = { kind: 'stopping', call: 2, action } as LoopRecordEntry
    expect(recordedForPeople(view, [cause])).toEqual([{ call: 2, request: REQUEST, fed: null }])
  })
})
