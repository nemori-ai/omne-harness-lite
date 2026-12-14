import {
  Checkbox,
  Input,
  Label,
  LockIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@omne-harness/ui-kit'
import { useId, type JSX } from 'react'
import {
  formGaps,
  secretNames,
  type FieldInput,
  type FormDraft,
  type FormField,
  type FormQuestion,
} from '../model/form-draft.ts'
import { humanInterventionPaperCardForm } from '../parts.ts'

const UNSET = 'unset'

type Notes = Readonly<{ 'aria-describedby'?: string }>

function notesOf(id: string, field: FormField, unfit: boolean): Notes {
  const ids = [
    ...(unfit ? [`${id}-unfit`] : []),
    ...(field.description === '' ? [] : [`${id}-hint`]),
  ]
  return ids.length === 0 ? {} : { 'aria-describedby': ids.join(' ') }
}

function Mark({
  id,
  label,
  name,
  checked,
  disabled,
  onChange,
}: Readonly<{
  id: string
  label: string
  name?: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}>): JSX.Element {
  return (
    <span className="hitl-form-mark">
      <Checkbox
        id={id}
        {...(name !== undefined && { 'aria-label': name })}
        checked={checked}
        disabled={disabled}
        onCheckedChange={state => onChange(state === true)}
      />
      <Label htmlFor={id}>{label}</Label>
    </span>
  )
}

type Row = Readonly<{
  id: string
  field: FormField
  value: FieldInput | undefined
  secret: boolean
  unfit: boolean
  notes: Notes
  disabled: boolean
  onValue: (value: FieldInput) => void
}>

function Written({ row, text }: Readonly<{ row: Row; text: string }>): JSX.Element {
  const { id, field, secret, unfit, notes, disabled, onValue } = row
  const number = field.kind === 'number'
  return (
    <Input
      id={id}
      type={secret ? 'password' : 'text'}
      autoComplete="off"
      {...(number && { inputMode: 'decimal' as const })}
      {...(unfit && { 'aria-invalid': true })}
      {...notes}
      value={text}
      disabled={disabled}
      onChange={event =>
        onValue(
          number
            ? { kind: 'number', decimal: event.target.value }
            : { kind: 'text', text: event.target.value },
        )
      }
    />
  )
}

function OneOf({ id, field, value, notes, disabled, onValue }: Row): JSX.Element {
  const at = value?.kind === 'choice' ? field.values.findIndex(each => each.id === value.id) : -1
  return (
    <Select
      value={at === -1 ? '' : String(at)}
      disabled={disabled}
      onValueChange={picked => {
        const option = picked === UNSET ? undefined : field.values[Number(picked)]
        onValue(option === undefined ? { kind: 'empty' } : { kind: 'choice', id: option.id })
      }}
    >
      <SelectTrigger id={id} className="hitl-form-select" {...notes}>
        <SelectValue placeholder="请选择" />
      </SelectTrigger>
      <SelectContent>
        {field.required ? null : <SelectItem value={UNSET}>不选</SelectItem>}
        {field.values.map((each, index) => (
          <SelectItem key={each.id} value={String(index)}>
            {each.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function SomeOf({ id, field, value, notes, disabled, onValue }: Row): JSX.Element {
  const held = value?.kind === 'choices' ? value.ids : []
  const all = field.values.map(each => each.id)
  return (
    <div className="hitl-form-choices" role="group" aria-labelledby={`${id}-label`} {...notes}>
      {field.values.map((each, index) => (
        <Mark
          key={each.id}
          id={`${id}-${index}`}
          label={each.label}
          checked={held.includes(each.id)}
          disabled={disabled}
          onChange={on =>
            onValue({
              kind: 'choices',
              ids: all.filter(one => (one === each.id ? on : held.includes(one))),
            })
          }
        />
      ))}
    </div>
  )
}

function Control(row: Row): JSX.Element {
  const { id, field, value, notes, disabled, onValue } = row
  switch (field.kind) {
    case 'text':
      return <Written row={row} text={value?.kind === 'text' ? value.text : ''} />
    case 'number':
      return <Written row={row} text={value?.kind === 'number' ? value.decimal : ''} />
    case 'boolean':
      return (
        <Switch
          id={id}
          {...notes}
          checked={value?.kind === 'boolean' && value.value}
          disabled={disabled}
          onCheckedChange={on => onValue({ kind: 'boolean', value: on })}
        />
      )
    case 'choice':
      return <OneOf {...row} />
    case 'choices':
      return <SomeOf {...row} />
  }
}

function FieldRow({
  row,
  onSecret,
}: Readonly<{ row: Row; onSecret: (secret: boolean) => void }>): JSX.Element {
  const { id, field, secret, unfit, disabled } = row
  return (
    <div className="hitl-form-field" data-kind={field.kind}>
      <div className="hitl-form-head">
        <Label id={`${id}-label`} {...(field.kind !== 'choices' && { htmlFor: id })}>
          {field.label}
        </Label>
        {field.required ? <span className="hitl-form-required">必填</span> : null}
        <Mark
          id={`${id}-secret`}
          label="加密"
          name={`加密「${field.label}」`}
          checked={secret}
          disabled={disabled || field.secret}
          onChange={onSecret}
        />
      </div>
      <Control {...row} />
      {unfit ? (
        <p id={`${id}-unfit`} className="hitl-form-hint" data-tone="danger">
          这里要填一个数。
        </p>
      ) : null}
      {field.description === '' ? null : (
        <p id={`${id}-hint`} className="hitl-form-hint">
          {field.description}
        </p>
      )}
    </div>
  )
}

type Props = Readonly<{
  question: FormQuestion
  form: FormDraft
  chosen: boolean
  disabled: boolean
  onForm: (form: FormDraft) => void
  onReturn: () => void
}>

/** The fields of a form card: where its secret values go, one row a field, then the marks for the whole form. */
export function FormFields({
  question,
  form,
  chosen,
  disabled,
  onForm,
  onReturn,
}: Props): JSX.Element {
  const ids = useId()
  const secret = new Set(secretNames(question, form))
  const gaps = formGaps(question, form)
  const free = question.fields.filter(field => !field.secret).map(field => field.name)
  return (
    <div
      className="hitl-form"
      {...humanInterventionPaperCardForm.props}
      data-chosen={chosen}
      onPointerDown={onReturn}
    >
      {question.destination === null ? null : (
        <p className="hitl-form-destination">
          <LockIcon aria-hidden="true" />
          <span>加密的值只会用在</span>
          <code className="hitl-call">{question.destination.origin}</code>
        </p>
      )}
      {question.fields.map((field, at) => {
        const id = `${ids}-${at}`
        const unfit = gaps.some(gap => gap.field === field.name && gap.reason === 'not-a-number')
        return (
          <FieldRow
            key={field.name}
            row={{
              id,
              field,
              value: form.values[field.name],
              secret: secret.has(field.name),
              unfit,
              notes: notesOf(id, field, unfit),
              disabled,
              onValue: value =>
                onForm({ ...form, values: { ...form.values, [field.name]: value } }),
            }}
            onSecret={on =>
              onForm({
                ...form,
                secret: on
                  ? [...form.secret, field.name]
                  : form.secret.filter(name => name !== field.name),
              })
            }
          />
        )
      })}
      <div className="hitl-form-marks">
        <Mark
          id={`${ids}-whole`}
          label="整张表都加密"
          checked={secret.size === question.fields.length}
          disabled={disabled || free.length === 0}
          onChange={on => onForm({ ...form, secret: on ? free : [] })}
        />
        {question.remember ? (
          <Mark
            id={`${ids}-remember`}
            label="记住这次填的值"
            checked={form.remember}
            disabled={disabled}
            onChange={remember => onForm({ ...form, remember })}
          />
        ) : null}
      </div>
    </div>
  )
}
