import type {
  DrbEntryBody,
  DrbOperationBody,
  DrbProtocol,
  DrbRefusalBody,
} from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  CloseIcon,
  Field,
  IconButton,
  InlineNotice,
  Input,
  SendIcon,
  Switch,
  Textarea,
} from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import { fieldsOf, inputOfFields, inputOfJson, jsonText, type FieldSpec } from '../model/fields.ts'
import type { Answer } from '../model/reading.ts'
import { callOf, refusalText } from '../model/words.ts'
import { drbOperation } from '../parts.ts'

type Client = ClientOf<DrbProtocol>

/** What became of one operation, as the person reads it. */
type Told =
  | Readonly<{ kind: 'done'; call: string | null; result: string }>
  | Readonly<{ kind: 'refused'; refusal: DrbRefusalBody }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'not-done'; why: string }>

const NOT_DONE: Readonly<Record<string, string>> = {
  denied: '这次登录不能为这个租户做这件事。',
  'basis-unavailable': '这次没有做：服务端此刻做不了这一步。',
  'protocol-rejected': '服务端不认这次请求，这次没有做。',
}

function toldOf(answer: Answer): Told {
  const body = answer.body as Readonly<Record<string, unknown>>
  switch (answer.outcome) {
    case 'succeeded':
    case 'no-change':
      return {
        kind: 'done',
        call: body['call'] as string | null,
        result: jsonText(body['result'] as never),
      }
    case 'invalid':
    case 'not-found':
      return { kind: 'refused', refusal: body as DrbRefusalBody }
    case 'unknown':
      return { kind: 'unknown' }
    default:
      return { kind: 'not-done', why: NOT_DONE[answer.outcome] ?? '没有收到确定的答复。' }
  }
}

export type MemberOperationProps = Readonly<{
  client: Client
  tenant: TenantId
  drb: string
  member: string
  operation: DrbOperationBody
  recent: readonly DrbEntryBody[]
  newId: () => string
  onDone: () => void
  onCancel: () => void
}>

/** The parameters an operation takes, sent once; an operation with an effect outside carries one request key for this form, so sending again recalls. */
export function MemberOperation(props: MemberOperationProps): JSX.Element {
  const { client, tenant, drb, member, operation, newId } = props
  const fields = fieldsOf(operation.parameters)
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const [json, setJson] = useState('')
  const [request] = useState(() => (operation.effect === 'external' ? newId() : null))
  const [told, setTold] = useState<Told | null>(null)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const send = async (): Promise<void> => {
    const built = fields === null ? inputOfJson(json) : inputOfFields(fields, typed)
    if ('problem' in built) return setProblem(built.problem)
    setProblem(null)
    setSending(true)
    try {
      const answer = await client.do({
        tenant,
        drb,
        operation: `${member}.${operation.name}`,
        input: built.ok,
        request,
      })
      setTold(toldOf(answer))
      props.onDone()
    } catch {
      setTold({ kind: 'not-done', why: '请求没有发出。' })
    } finally {
      setSending(false)
    }
  }
  const id = `drb-do-${member}-${operation.name}`
  return (
    <div
      {...drbOperation.props}
      aria-label={operation.summary === '' ? operation.name : operation.summary}
      role="group"
    >
      {fields === null ? (
        <Field id={id} label="参数（JSON）" hint={jsonText(operation.parameters)}>
          <Textarea id={id} value={json} onChange={event => setJson(event.target.value)} />
        </Field>
      ) : (
        fields.map(field => (
          <OneField
            key={field.name}
            id={`${id}-${field.name}`}
            field={field}
            value={typed[field.name] ?? ''}
            onChange={value => setTyped(current => ({ ...current, [field.name]: value }))}
          />
        ))
      )}
      {operation.effect === 'external' ? (
        <p>这个操作会影响外面：同一个表单再发一次，只认回原来那一次。</p>
      ) : null}
      <IconButton label="发出" disabled={sending} onClick={() => void send()}>
        <SendIcon aria-hidden="true" />
      </IconButton>
      <IconButton label="收起" disabled={sending} onClick={props.onCancel}>
        <CloseIcon aria-hidden="true" />
      </IconButton>
      {problem === null ? null : <InlineNotice tone="danger">{problem}</InlineNotice>}
      {told === null ? null : (
        <ToldLine told={told} call={callOf(props.recent, member, operation.name)} />
      )}
    </div>
  )
}

function OneField({
  id,
  field,
  value,
  onChange,
}: Readonly<{ id: string; field: FieldSpec; value: string; onChange: (value: string) => void }>) {
  const label = field.required ? field.name : `${field.name}（可不填）`
  const hint = field.hint === '' ? {} : { hint: field.hint }
  return (
    <Field id={id} label={label} {...hint}>
      {field.kind === 'boolean' ? (
        <Switch
          id={id}
          checked={value === 'true'}
          onCheckedChange={checked => onChange(checked ? 'true' : 'false')}
        />
      ) : (
        <Input
          id={id}
          inputMode={field.kind === 'number' ? 'decimal' : 'text'}
          value={value}
          onChange={event => onChange(event.target.value)}
        />
      )}
    </Field>
  )
}

function ToldLine({ told, call }: Readonly<{ told: Told; call: string | null }>): JSX.Element {
  switch (told.kind) {
    case 'done':
      return (
        <InlineNotice tone="neutral" title="做完了" detail={told.result}>
          {told.call === null ? '结果在详情里。' : `调用 ${told.call}，结果在详情里。`}
        </InlineNotice>
      )
    case 'refused':
      return (
        <InlineNotice tone="caution" title="没有执行">
          {refusalText(told.refusal)}
        </InlineNotice>
      )
    case 'unknown':
      return (
        <InlineNotice tone="neutral" title="结果不知道">
          {call === null
            ? '不知道它做了没有。看经手记录里那次调用的结局，不要换一个再做。'
            : `不知道调用 ${call} 的结局。看那次调用的结局，不要换一个再做。`}
        </InlineNotice>
      )
    case 'not-done':
      return <InlineNotice tone="caution">{told.why}</InlineNotice>
  }
}
