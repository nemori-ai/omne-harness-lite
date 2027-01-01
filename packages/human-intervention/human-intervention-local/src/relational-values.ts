import { stringCell, readStringCell } from './string-cell.ts'
import { z } from 'zod'
import {
  DecisionSchema,
  ReplySchema,
  byReplyKind,
  type Decision,
  type Reply,
  type RequestRef,
} from '@omne-harness/human-intervention'
import type { QueryRows, SqlCell } from '@omne-harness/sql-contract/worker'
import { canonical } from './encoding.ts'

export const countSchema = z.bigint().min(0n).max(64n).transform(Number)
export const ordinalSchema = z.number().int().min(0).max(63)
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/)
export function parseJson(cell: unknown): unknown {
  return JSON.parse(z.string().parse(cell))
}
export function changedOne(result: QueryRows) {
  if (result.changes !== 1n) throw new TypeError('Expected one relational state transition')
}
export function insertedSequence(result: QueryRows): string {
  changedOne(result)
  if (result.lastInsertRowid === null || result.lastInsertRowid < 1n)
    throw new TypeError('Missing relational sequence')
  return result.lastInsertRowid.toString()
}
type ReplyCells = readonly [
  kind: Reply['kind'],
  option: string | null,
  text: string | null,
  form: string | null,
]
export function replyColumns(reply: Reply): ReplyCells {
  return byReplyKind<ReplyCells>(reply, {
    selection: ({ kind, optionId }) => [kind, stringCell(optionId), null, null],
    text: ({ kind, text }) => [kind, null, stringCell(text), null],
    decline: ({ kind }) => [kind, null, null, null],
    form: ({ kind, ...content }) => [kind, null, null, canonical(content)],
  })
}
export function decisionColumns(decision: Decision) {
  return [
    stringCell(decision.ref.decisionId),
    stringCell(decision.ref.submission.actorRef),
    stringCell(decision.ref.submission.operationId),
    ...replyColumns(decision.reply),
    stringCell(decision.basisRef),
    stringCell(decision.commitReceipt),
    decision.from === undefined ? null : stringCell(decision.from.platform),
  ] as const
}
/** Every filled cell goes in; the reply schema is strict, so a cell another kind owns is refused. */
export function decodeReply(cells: readonly SqlCell[]) {
  const [kind, option, text, form] = cells
  return ReplySchema.parse({
    ...(option === null ? {} : { optionId: readStringCell(option) }),
    ...(text === null ? {} : { text: readStringCell(text) }),
    ...(form === null ? {} : z.record(z.string(), z.unknown()).parse(parseJson(form))),
    kind,
  })
}
export function decodeDecision(request: RequestRef, cardId: string, cells: readonly SqlCell[]) {
  return DecisionSchema.parse({
    ref: {
      card: { request, cardId },
      decisionId: readStringCell(cells[0]),
      submission: {
        tenantRef: request.tenantRef,
        actorRef: readStringCell(cells[1]),
        operationId: readStringCell(cells[2]),
      },
    },
    reply: decodeReply(cells.slice(3, 7)),
    basisRef: readStringCell(cells[7]),
    commitReceipt: readStringCell(cells[8]),
    ...(cells[9] === null ? {} : { from: { kind: 'outside', platform: readStringCell(cells[9]) } }),
  })
}
