import type { AssetsProtocol } from '@omne-harness/assets-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import type { ClientOf } from '@omne-harness/sdk/core'
import { STATE_LABELS } from '@omne-harness/ui-kit'
import { COMMON_SENTENCES, refusal, type Notice } from './notices.ts'

type Client = ClientOf<AssetsProtocol>
type Answer<K extends Exclude<keyof Client, 'observe'>> = Awaited<ReturnType<Client[K]>>

/** How a creation ended at the server, or which of its steps stopped it. */
export type CreateAnswer =
  | Answer<'create-asset'>
  | Answer<'commit-asset-upload'>
  | Exclude<Answer<'begin-asset-upload'>, { outcome: 'succeeded' }>
  | Exclude<Answer<'append-asset-upload'>, { outcome: 'succeeded' }>
  | Readonly<{ outcome: 'stalled' }>

export type CreateRecallAnswer = Answer<'query-asset-operation'>

export type Manifest = readonly Readonly<{ path: string; bytes: number }>[]

export type CreateRequest =
  | Readonly<{ kind: 'data'; name: string; body: JsonValue; steps?: true }>
  | Readonly<{ kind: 'directory'; name: string; manifest: Manifest }>

export type Creating =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'sending'
      operation: string
      request: CreateRequest
      received: number
      /** Whether the name was listed when it was sent: the receipt says what the person saw then. */
      existed: boolean
    }>
  | Readonly<{
      kind: 'unknown'
      operation: string
      request: CreateRequest
      existed: boolean
      confirming: boolean
      notice: Notice
    }>
  | Readonly<{ kind: 'done'; name: string; steps?: true; notice?: Notice }>
  | Readonly<{ kind: 'refused'; notice: Notice }>

export type CreationEvent =
  | Readonly<{ kind: 'create'; operation: string; request: CreateRequest }>
  | Readonly<{ kind: 'create-progress'; operation: string; received: number }>
  | Readonly<{ kind: 'create-answered'; operation: string; answer: CreateAnswer }>
  | Readonly<{ kind: 'confirm-create' }>
  | Readonly<{ kind: 'confirm-create-answered'; operation: string; answer: CreateRecallAnswer }>
  | Readonly<{ kind: 'dismiss-create' }>
  | Readonly<{ kind: 'finish-create' }>

export type CreationEffect =
  | Readonly<{ kind: 'create'; operation: string; request: CreateRequest }>
  | Readonly<{ kind: 'recall-create'; operation: string; request: CreateRequest }>

export type CreationStep = Readonly<{
  creating: Creating
  effects: readonly CreationEffect[]
  /** The list is read again: the creation changed what the server holds. */
  reread: boolean
}>

export const NOT_CREATING: Creating = { kind: 'none' }

const SENTENCES: Readonly<Record<string, string>> = {
  ...COMMON_SENTENCES,
  'not-found': '这次上传已经过期或不在了，没有新建。请重新提交。',
  conflict: '同名的这一份正在别处改，没有新建。已重新读取。',
  limited: '同时在传的太多，稍后再试。',
  stalled: '上传停住了，没有新建。请重新提交。',
  'basis-unavailable': '暂时读不到需要的信息，没有新建。稍后再试。',
}

const UNKNOWN: Notice = {
  kind: 'unknown',
  text: `${STATE_LABELS.unknown}：可能已经建了，也可能没有，先确认一次再决定。`,
}

const UNSAID = '服务端没有收下这一份，也没有说是哪一处不合。'

function noticeOf(outcome: string): Notice {
  const said = SENTENCES[outcome]
  return said === undefined
    ? { ...refusal(outcome, '服务端没有收下这一份。'), detail: outcome }
    : refusal(outcome, said)
}

const same = (creating: Creating): CreationStep => ({ creating, effects: [], reread: false })

type Settled = Readonly<{ outcome: string; body?: unknown }>

const FILE_NAME = /[\w.-]+\.(?:md|json)\b/u
const LINE = /\bline (\d+)\b/u
const NAMES = /names (\S+); it is published as (\S+)$/u

const REASONS: ReadonlyMap<string, (detail: string) => string> = new Map(
  Object.entries({
    'manifest-missing': detail => {
      const file = FILE_NAME.exec(detail)?.[0]
      return file === undefined
        ? '目录根下缺这一类要的清单文件，见上面的提示。'
        : `目录根下没有 ${file}。`
    },
    'name-mismatch': detail => {
      const [, written, filled] = NAMES.exec(detail) ?? []
      return written === undefined || filled === undefined
        ? '清单里写的名字和填的名字不一样，改成一样再提交。'
        : `清单里写的名字是 ${written}，填的是 ${filled}；改成一样再提交。`
    },
    'not-json': detail => {
      const file = FILE_NAME.exec(detail)?.[0] ?? '清单'
      const line = LINE.exec(detail)?.[1]
      return line === undefined
        ? `${file} 不是合法的 JSON。`
        : `${file} 不是合法的 JSON，错在第 ${line} 行。`
    },
    malformed: detail =>
      detail === '' ? '清单不合这一类的写法。' : `清单不合这一类的写法：${detail}。`,
    'declaration-format-unsupported': () => '清单的格式版本不认得。',
    'outside-package': () => '有路径指到了目录外面。',
    'bad-path': () => '有文件名不能用作路径，改个名字。',
    'irreplaceable-official': () => '部署自带一份同名的，不能替换；换一个名字。',
    'capability-name': () => '这个名字不能用作资产的名字。',
    incomplete: () => '上传没有传全，没有新建。',
    'invalid-input': () => '正文不合这一类的规定，没有新建。',
    'body-not-read': () => '正文读不出来，没有新建。',
    'limit-exceeded': () => '超过了这一类的上限，没有新建。',
    'not-a-directory-category': () => '这一类不收目录，没有新建。',
    'creation-closed': () => '这一类不在这里新建。',
    'source-failed': () => '上传的文件读不出来，没有新建。',
  }),
)

const SERVER_CODE = /^[a-z][a-z0-9-]*(?::.*)?$/u

function reasonNotice(reason: string | undefined): Notice {
  const refused = (text: string): Notice => ({ kind: 'refused', text })
  if (reason === undefined) return refused('服务端没有收下：不合这一类的规定。')
  const [code = '', ...rest] = reason.split(':')
  const said = REASONS.get(code)
  if (said !== undefined) return refused(said(rest.join(':').trim()))
  return SERVER_CODE.test(reason)
    ? { ...refused(UNSAID), detail: reason }
    : refused(`服务端没有收下：${reason}。`)
}

function invalidNotice(body: unknown): Notice {
  const { reason, missing } = (body ?? {}) as { reason?: string; missing?: readonly string[] }
  const lacking = missing === undefined || missing.length === 0 ? '' : `缺：${missing.join('、')}。`
  const notice = reasonNotice(reason)
  return { ...notice, text: `${notice.text}${lacking}` }
}

function madeNotice(name: string, body: unknown): Readonly<{ notice?: Notice }> {
  const { note } = (body ?? {}) as { note?: string }
  return note === undefined
    ? {}
    : { notice: { kind: 'refused', text: `${name} 已经建好。${note}` } }
}

/** One answer of a creation or of its recall, as the slot records it. */
function settle(
  sent: Readonly<{ request: CreateRequest; operation: string; existed: boolean }>,
  answer: Settled,
): CreationStep {
  const { request, operation, existed } = sent
  const { name } = request
  switch (answer.outcome) {
    case 'succeeded':
      return {
        creating: {
          kind: 'done',
          name,
          ...(request.kind === 'data' && request.steps === true && { steps: true }),
          ...madeNotice(name, answer.body),
        },
        effects: [],
        reread: true,
      }
    case 'invalid':
      return same({ kind: 'refused', notice: invalidNotice(answer.body) })
    case 'unknown':
    case 'uncertain':
      return same({
        kind: 'unknown',
        operation,
        request,
        existed,
        confirming: false,
        notice: UNKNOWN,
      })
    case 'conflict':
      return {
        creating: { kind: 'refused', notice: noticeOf('conflict') },
        effects: [],
        reread: true,
      }
    default:
      return same({ kind: 'refused', notice: noticeOf(answer.outcome) })
  }
}

const busy = (creating: Creating): boolean =>
  creating.kind === 'sending' || creating.kind === 'unknown'

type Recalling = Extract<Creating, { kind: 'unknown' }>

const NOT_COMMITTED: Notice = { kind: 'unavailable', text: '上一次没有生效，可以再试一次。' }
const RECALL_AGAIN = new Set(['unavailable', 'uncertain', 'basis-unavailable'])

/** The recall answers what happened to the first submission; it says nothing new while it cannot tell. */
function recalled(creating: Recalling, answer: CreateRecallAnswer): CreationStep {
  if (answer.outcome === 'not-committed') return same({ kind: 'refused', notice: NOT_COMMITTED })
  if (RECALL_AGAIN.has(answer.outcome))
    return same({ ...creating, confirming: false, notice: noticeOf(answer.outcome) })
  return settle(creating, answer)
}

/** The creation slot of one category: one creation at a time, an unknown one recalled, not resent. */
export function stepCreation(
  creating: Creating,
  event: CreationEvent,
  listed: (name: string) => boolean,
): CreationStep {
  switch (event.kind) {
    case 'create': {
      if (busy(creating)) return same(creating)
      const { operation, request } = event
      return {
        creating: {
          kind: 'sending',
          operation,
          request,
          received: 0,
          existed: listed(request.name),
        },
        effects: [{ kind: 'create', operation, request }],
        reread: false,
      }
    }
    case 'create-progress':
      if (creating.kind !== 'sending' || creating.operation !== event.operation)
        return same(creating)
      return same({ ...creating, received: event.received })
    case 'create-answered':
      if (creating.kind !== 'sending' || creating.operation !== event.operation)
        return same(creating)
      return settle(creating, event.answer)
    case 'confirm-create':
      if (creating.kind !== 'unknown' || creating.confirming) return same(creating)
      return {
        creating: { ...creating, confirming: true },
        effects: [
          { kind: 'recall-create', operation: creating.operation, request: creating.request },
        ],
        reread: false,
      }
    case 'confirm-create-answered':
      if (creating.kind !== 'unknown' || !creating.confirming) return same(creating)
      if (creating.operation !== event.operation) return same(creating)
      return recalled(creating, event.answer)
    case 'dismiss-create':
      return creating.kind === 'done' || creating.kind === 'refused'
        ? same(NOT_CREATING)
        : same(creating)
    case 'finish-create':
      return creating.kind === 'done' && creating.steps === true
        ? same({
            kind: 'done',
            name: creating.name,
            ...(creating.notice && { notice: creating.notice }),
          })
        : same(creating)
  }
}
