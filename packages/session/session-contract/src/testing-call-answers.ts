import assert from 'node:assert/strict'
import type { Message } from '@omne-harness/message'
import {
  conformanceCase,
  expectKind,
  refused,
  succeeded,
  type ConformanceCase,
} from './testing-case.ts'
import type { scene, SessionTransactionsFixture } from './testing-transactions.ts'
import { evidence } from './testing-values.ts'

const visibility = { toHuman: true, toModel: true }

const calling = (callId: string): Message =>
  ({
    id: 'msg_calling000000000000001',
    role: 'assistant',
    blocks: [
      {
        kind: 'tool_call',
        id: `${callId}/call`,
        visibility,
        callId,
        name: 'Ask',
        arguments: { kind: 'object', entries: [] },
      },
    ],
  }) as unknown as Message

const answering = (callId: string, text: string): Message =>
  ({
    id: 'msg_answer0000000000000001',
    role: 'tool',
    blocks: [
      { kind: 'tool_result', id: `${callId}/result`, visibility, callId },
      { kind: 'text', id: `${callId}/text`, visibility, text },
    ],
  }) as unknown as Message

export function callAnswerCases<P>(
  sceneOf: typeof scene<P>,
): readonly ConformanceCase<SessionTransactionsFixture<P>>[] {
  return [
    conformanceCase(
      'SE-5',
      'a call has one tool message: the same one under another operation is the committed one, another one is refused',
      async fixture => {
        const s = sceneOf(fixture)
        const execution = await s.openRun()
        let written = 2
        const record = (name: string, message: Message) =>
          s.commit<'recordMessage'>({
            kind: 'recordMessage',
            input: {
              ...s.base,
              operation: fixture.operation(name),
              participation: {
                execution,
                operation: `agent-${name}`,
                joint: 'message',
                written: String((written += 1)),
                handover: evidence(`agent/message/${name}`),
              },
              value: {
                message,
                source: evidence(`agent/source/${name}`),
                admission: evidence(`agent/admission/${name}`),
                consumption: null,
              },
            },
          })
        succeeded(await record('call', calling('call-a')), 'the call')
        const first = succeeded(await record('answer', answering('call-a', 'done')), 'the answer')
        const after = await s.readWork()
        const again = await record('same', answering('call-a', 'done'))
        assert.deepEqual(succeeded(again, 'the same answer'), { ...first, recovered: true })
        const other = refused(await record('other', answering('call-a', 'lost')), 'another answer')
        assert.equal(expectKind(other, 'invalid', 'another answer').field, 'value.message')
        assert.deepEqual(await s.readWork(), after, 'neither writes anything')
        succeeded(await record('call-again', calling('call-a')), 'the call written again')
        succeeded(await record('new', answering('call-a', 'lost')), 'its own answer')
      },
    ),
  ]
}
