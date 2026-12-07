import type { DrbOperationBody, DrbProtocol, DrbRefusalBody } from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  CloseIcon,
  Field,
  IconButton,
  InlineNotice,
  Input,
  Prose,
  SendIcon,
  Switch,
  Textarea,
} from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import { fieldsOf, inputOfFields, inputOfJson, jsonText, type FieldSpec } from '../model/fields.ts'
import type { Answer } from '../model/reading.ts'
import { operationLabel, parameterHint, parameterLabel, refusalText } from '../model/words.ts'
import { drbOperation } from '../parts.ts'

type Client = ClientOf<DrbProtocol>

/** What became of one operation, as the person reads it. */
type Told =
  | Readonly<{ kind: 'done'; result: string }>
  | Readonly<{ kind: 'refused'; refusal: DrbRefusalBody }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'not-done'; why: string }>

const NOT_DONE: Readonly<Record<string, string>> = {
  denied: '你没有权限做这件事。',
  'basis-unavailable': '这次没有做：服务暂时不可用，稍后再试。',
  'protocol-rejected': '这次没有做：这一页与服务的版本对不上，更新之后再试。',
}

function toldOf(answer: Answer): Told {
  const body = answer.body as Readonly<Record<string, unknown>>
  switch (answer.outcome) {
    case 'succeeded':
    case 'no-change':
      return { kind: 'done', result: jsonText(body['result'] as never) }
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
    <div {...drbOperation.props} aria-label={operationLabel(operation)} role="group">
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
        <p>这个操作会改动外面的东西；再按一次发出不会重做。</p>
      ) : null}
      <IconButton label="发出" disabled={sending} onClick={() => void send()}>
        <SendIcon aria-hidden="true" />
      </IconButton>
      <IconButton label="收起" disabled={sending} onClick={props.onCancel}>
        <CloseIcon aria-hidden="true" />
      </IconButton>
      {problem === null ? null : <InlineNotice tone="danger">{problem}</InlineNotice>}
      {told === null ? null : <ToldLine told={told} again={request !== null} />}
    </div>
  )
}

function OneField({
  id,
  field,
  value,
  onChange,
}: Readonly<{ id: string; field: FieldSpec; value: string; onChange: (value: string) => void }>) {
  const named = parameterLabel(field.name)
  const label = field.required ? named : `${named}（可不填）`
  const said = parameterHint(field.hint)
  const hint = said === '' ? {} : { hint: said }
  return (
    <Field id={id} label={label} {...hint}>
      {field.kind === 'boolean' ? (
        <Switch
          id={id}
          checked={value === 'true'}
          onCheckedChange={checked => onChange(checked ? 'true' : 'false')}
        />
      ) : field.kind === 'number' ? (
        <Input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={event => onChange(event.target.value)}
        />
      ) : (
        <Textarea id={id} rows={1} value={value} onChange={event => onChange(event.target.value)} />
      )}
    </Field>
  )
}

const UNKNOWN_AGAIN = '不知道它做了没有。再按一次发出会用同一个请求键问它的结局，不会重做。'
const UNKNOWN_ONCE = '不知道它做了没有。在经手记录里看它的结局，先别再做一次。'

/** What became of an operation: one that was done shows what it gave back, and nothing when it gave nothing back. One with a request key may be sent again to learn its end. */
function ToldLine({ told, again }: Readonly<{ told: Told; again: boolean }>): JSX.Element | null {
  switch (told.kind) {
    case 'done':
      return told.result === 'null' ? null : <Prose text={`\`\`\`json\n${told.result}\n\`\`\``} />
    case 'refused':
      return (
        <InlineNotice tone="caution" title="没有执行">
          {refusalText(told.refusal)}
        </InlineNotice>
      )
    case 'unknown':
      return (
        <InlineNotice tone="neutral" title="结果不知道">
          {again ? UNKNOWN_AGAIN : UNKNOWN_ONCE}
        </InlineNotice>
      )
    case 'not-done':
      return <InlineNotice tone="caution">{told.why}</InlineNotice>
  }
}
