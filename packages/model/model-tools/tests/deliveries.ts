import { judgeContentBlock } from '@omne-harness/content-block'
import {
  decodeOutputCursor,
  decodeResultVersion,
  type ModelDelivery,
  type ResultPart,
  type Termination,
} from '@omne-harness/model-contract'
import type { WaitRecord } from '@omne-harness/tool-contract'
import { callWait, identitiesOf } from '../src/index.ts'
import { TENANT } from './world.ts'

export type Result = Extract<ModelDelivery, { kind: 'result' }>
export const SESSION = 'ses_one'
export const TOOL_CALL = 'call-one'
export const ids = identitiesOf(TENANT, SESSION, TOOL_CALL, 'chat')

export function value<T>(decoded: { ok: T } | { failure: unknown }): T {
  if ('failure' in decoded) throw new Error('fixture')
  return decoded.ok
}
export const VERSION = value(decodeResultVersion('mrver_2'))

function textPart(text: string): ResultPart {
  const block = judgeContentBlock({
    kind: 'text',
    id: 'b1',
    visibility: { toHuman: true, toModel: true },
    text,
  })
  if ('rejected' in block) throw new Error('fixture')
  return { kind: 'sealed', block: block.ok, trims: [] } as ResultPart
}

export function delivery(termination: Termination = { kind: 'completed', reason: 'stop' }): Result {
  return {
    kind: 'result',
    key: { kind: 'result', reference: ids.reference, result: VERSION },
    consumer: ids.consumer,
    settlement: {
      version: VERSION,
      termination,
      cursor: value(decodeOutputCursor('1')),
      source: { owner: 'test', record: 'r', revision: '1', digest: 'sha256:r' },
    },
    parts: [textPart('seven')],
    accounts: [],
  }
}

// The shape Tool keeps of a wait, as the tests of the dispatch bridge write it.
export type WaitPhase = 'opening' | 'open' | 'responding' | 'continued' | 'cancelled' | 'terminal'
export function wait(phase: WaitPhase, contract = callWait.adoption): WaitRecord {
  const intent = { kind: 'ask', wait: 'w1', schemas: { contract } }
  if (phase === 'opening' || phase === 'open' || phase === 'responding')
    return { phase, intent } as never
  const evidence = { owner: 'test', record: 'closed', revision: '1', digest: 'sha256:c' }
  return { phase: 'closed', cause: phase, intent, evidence } as never
}
