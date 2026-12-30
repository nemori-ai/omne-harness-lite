import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  BackIcon,
  Button,
  Checkbox,
  Field,
  IconButton,
  InlineNotice,
  Input,
  LoadingIndicator,
  ReadBlock,
  ReadingDocument,
  ReadingToolbar,
  Section,
  Segmented,
  Textarea,
} from '@omne-harness/ui-kit'
import { useEffect, useId, useState, type JSX, type ReactNode } from 'react'
import {
  beginOf,
  definitionOf,
  treeOf,
  BLANK,
  type FormField,
  type Filled,
  type Weekday,
} from '../model/form.ts'
import { readOnce, useReading, type Answer } from '../model/reading.ts'
import { localText, noTimeText, type ScheduleDetail, type Succeeded } from '../model/words.ts'
import { refusalText, settledOf, UNKNOWN_TEXT, type Act, type Place } from '../model/writes.ts'
import { scheduleForm, schedulePreview } from '../parts.ts'
import { shown } from './shown.ts'

type Client = ClientOf<ScheduleProtocol>
type Preview = Succeeded<'preview'>

const PREVIEW_COUNT = 3
const REVISED = '在日程页修改'
const NOT_READY = 'not-ready'
const WEEKDAYS: readonly (readonly [Weekday, string])[] = [
  [1, '一'],
  [2, '二'],
  [3, '三'],
  [4, '四'],
  [5, '五'],
  [6, '六'],
  [7, '日'],
]
const MISSING: Readonly<Record<FormField, string>> = {
  name: '先给它起个名字。',
  body: '写上提醒的正文。',
  task: '写上要 agent 做的事。',
  date: '选一个日期。',
  time: '选一个时刻。',
  weekdays: '至少选一个星期几。',
  cron: '写上 cron 规则。',
  limit: '「最多几次」要填一个整数。',
}

/** A new schedule, or one in effect, paused or a draft, edited with what it now holds filled in. */
export type FormMode =
  | Readonly<{ kind: 'new' }>
  | Readonly<{ kind: 'edit'; detail: ScheduleDetail; filled: Filled }>

export type ScheduleFormProps = Readonly<{
  client: Client
  tenant: TenantId
  mode: FormMode
  backLabel: string
  onBack: () => void
  onDone: (detail: ScheduleDetail) => void
  onChanged: () => void
  previewDelayMs?: number
  now?: () => Date
}>

type State =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'missing'; field: FormField }>
  | Readonly<{ kind: 'told'; text: string; place: Place }>
  | Readonly<{ kind: 'unknown'; act: Act; again: () => Promise<Answer> }>

const stamp = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

function useSettled(value: string, delay: number): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

export function ScheduleForm(props: ScheduleFormProps): JSX.Element {
  const { client, tenant, mode, backLabel, onBack, onDone, onChanged } = props
  const editing = mode.kind === 'edit' ? mode.detail : undefined
  const [filled, setFilled] = useState<Filled>(mode.kind === 'edit' ? mode.filled : BLANK)
  const [createId, setCreateId] = useState(() => `create:${stamp()}`)
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [begin] = useState(() => beginOf((props.now ?? (() => new Date()))()))
  const built = definitionOf(filled, begin, editing?.definition)
  const key = useSettled(
    'definition' in built ? JSON.stringify(built.definition) : NOT_READY,
    props.previewDelayMs ?? 400,
  )
  const [preview, rereadPreview] = useReading<Preview>(key, signal =>
    key === NOT_READY
      ? Promise.resolve({ outcome: NOT_READY })
      : client.preview(
          {
            tenant,
            source: { kind: 'definition', definition: treeOf(JSON.parse(key)) },
            count: PREVIEW_COUNT,
          },
          { signal },
        ),
  )
  const put = (change: Partial<Filled>) => {
    setFilled(current => ({ ...current, ...change }))
    if (state.kind === 'missing' || state.kind === 'told') setState({ kind: 'idle' })
  }
  const run = async (act: Act, send: () => Promise<Answer>, recall: () => Promise<Answer>) => {
    const sent = state.kind === 'unknown' ? 'again' : 'first'
    setState({ kind: 'pending' })
    const settled = settledOf(act, await readOnce<ScheduleDetail>(send), sent)
    if (settled.kind === 'done') return onDone(settled.detail)
    if (settled.kind === 'changed') return onChanged()
    if (settled.kind === 'not-done') return setState({ kind: 'idle' })
    if (settled.kind === 'unknown') return setState({ kind: 'unknown', act, again: recall })
    if (act === 'create') setCreateId(`create:${stamp()}`)
    return setState({ kind: 'told', ...settled.said })
  }
  const submit = () => {
    if (state.kind === 'unknown') return void run(state.act, state.again, state.again)
    if ('missing' in built) return setState({ kind: 'missing', field: built.missing })
    const definition = treeOf(built.definition)
    if (editing === undefined) {
      const body = { tenant, createId, definition, state: 'active' as const, reason: null }
      return void run(
        'create',
        () => client['create-schedule'](body),
        () => client['query-create-schedule'](body),
      )
    }
    const kind = editing.control === 'draft' ? ('revise' as const) : ('replace' as const)
    const body = {
      tenant,
      actionId: `revise:${editing.schedule}:${stamp()}`,
      schedule: editing.schedule,
      revision: editing.revision,
      action: { kind, definition, reason: REVISED },
    }
    return void run(
      'revise',
      () => client['manage-schedule'](body),
      () => client['query-manage-schedule'](body),
    )
  }
  const pending = state.kind === 'pending'
  const said = (place: Place) =>
    state.kind === 'told' && state.place === place ? (
      <InlineNotice tone="neutral">{state.text}</InlineNotice>
    ) : null
  return (
    <>
      <ReadingToolbar
        name={
          editing === undefined ? '新建日程' : `修改${filled.name === '' ? '日程' : filled.name}`
        }
        back={
          <IconButton label={backLabel} onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      />
      <ReadingDocument>
        <form
          className="schedule-form"
          aria-label={editing === undefined ? '新建日程' : '修改日程'}
          {...scheduleForm.props}
          onSubmit={event => {
            event.preventDefault()
            submit()
          }}
        >
          <Told state={state} onAgain={submit} />
          {said('form')}
          <Fields filled={filled} put={put} />
          {said('when')}
          {key !== NOT_READY && (
            <Section id="schedule-form-upcoming" title="接下来" {...schedulePreview.props}>
              <ReadBlock
                read={shown(
                  preview,
                  (outcome, body) => refusalText(outcome, body, '接下来几次现在算不出。').text,
                )}
                onRetry={rereadPreview}
              >
                {value => <Upcoming preview={value} />}
              </ReadBlock>
            </Section>
          )}
          <div>
            <Button type="submit" disabled={pending}>
              {pending && <LoadingIndicator size="sm" />}
              {editing === undefined ? '新建' : '保存'}
            </Button>
          </div>
        </form>
      </ReadingDocument>
    </>
  )
}

function Told({
  state,
  onAgain,
}: Readonly<{ state: State; onAgain: () => void }>): JSX.Element | null {
  if (state.kind === 'missing')
    return <InlineNotice tone="neutral">{MISSING[state.field]}</InlineNotice>
  if (state.kind !== 'unknown') return null
  return (
    <InlineNotice tone="neutral" action={{ label: '再确认一次', onClick: onAgain }}>
      {UNKNOWN_TEXT[state.act]}
    </InlineNotice>
  )
}

function Upcoming({ preview }: Readonly<{ preview: Preview }>): JSX.Element {
  if (preview.upcoming.length === 0)
    return <p className="schedule-note">{noTimeText(preview.complete)}</p>
  return (
    <>
      <ol className="schedule-upcoming" aria-label={`接下来 ${preview.upcoming.length} 次`}>
        {preview.upcoming.map(item => (
          <li key={item.local}>{localText(item.local)}</li>
        ))}
      </ol>
      {!preview.complete && <p className="schedule-note">只列出了能确定的几次。</p>}
    </>
  )
}

type FieldsProps = Readonly<{ filled: Filled; put: (change: Partial<Filled>) => void }>

/** A question answered by picking, with its label in sight as a field has it. */
function Asked(props: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="schedule-asked">
      <span aria-hidden="true">{props.label}</span>
      {props.children}
    </div>
  )
}

function Fields({ filled, put }: FieldsProps): JSX.Element {
  const id = useId()
  return (
    <>
      <Field id={`${id}-name`} label="名字">
        <Input
          id={`${id}-name`}
          value={filled.name}
          onChange={event => put({ name: event.target.value })}
        />
      </Field>
      <Asked label="到点做什么">
        <Segmented
          label="到点做什么"
          value={filled.work}
          onValueChange={work => put({ work })}
          options={[
            { value: 'reminder', label: '提醒' },
            { value: 'agent', label: '让 agent 干活' },
          ]}
        />
      </Asked>
      {filled.work === 'reminder' ? (
        <>
          <Field id={`${id}-title`} label="标题">
            <Input
              id={`${id}-title`}
              placeholder="可以不写"
              value={filled.title}
              onChange={event => put({ title: event.target.value })}
            />
          </Field>
          <Field id={`${id}-body`} label="正文">
            <Textarea
              id={`${id}-body`}
              value={filled.body}
              onChange={event => put({ body: event.target.value })}
            />
          </Field>
        </>
      ) : (
        <Field id={`${id}-task`} label="要做的事" hint="到点在一个新会话里做；这一轮做完就算。">
          <Textarea
            id={`${id}-task`}
            value={filled.task}
            onChange={event => put({ task: event.target.value })}
          />
        </Field>
      )}
      <Asked label="多久一次">
        <Segmented
          label="多久一次"
          value={filled.when}
          onValueChange={when => put({ when })}
          options={[
            { value: 'once', label: '一次' },
            { value: 'daily', label: '每天' },
            { value: 'weekly', label: '每周' },
            { value: 'cron', label: '自己写 cron' },
          ]}
        />
      </Asked>
      <When id={id} filled={filled} put={put} />
      {filled.when !== 'once' && (
        <Field id={`${id}-limit`} label="最多几次">
          <Input
            id={`${id}-limit`}
            placeholder="不限"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={filled.limit}
            onChange={event => put({ limit: event.target.value })}
          />
        </Field>
      )}
    </>
  )
}

function When({ id, filled, put }: FieldsProps & Readonly<{ id: string }>): JSX.Element {
  if (filled.when === 'cron')
    return (
      <Field
        id={`${id}-cron`}
        label="cron 规则"
        hint="五个字段：分 时 日 月 星期；按你设置的时区算。"
      >
        <Input
          id={`${id}-cron`}
          value={filled.cron}
          onChange={event => put({ cron: event.target.value })}
        />
      </Field>
    )
  const time = (
    <Field id={`${id}-time`} label="时刻">
      <Input
        id={`${id}-time`}
        type="time"
        value={filled.time}
        onChange={event => put({ time: event.target.value })}
      />
    </Field>
  )
  if (filled.when === 'once')
    return (
      <>
        <Field id={`${id}-date`} label="日期">
          <Input
            id={`${id}-date`}
            type="date"
            value={filled.date}
            onChange={event => put({ date: event.target.value })}
          />
        </Field>
        {time}
      </>
    )
  if (filled.when === 'daily') return time
  const toggle = (day: Weekday, on: boolean) =>
    put({
      weekdays: on
        ? [...filled.weekdays, day].sort((a, b) => a - b)
        : filled.weekdays.filter(other => other !== day),
    })
  return (
    <>
      <fieldset className="schedule-weekdays">
        <legend>星期几</legend>
        {WEEKDAYS.map(([day, word]) => (
          <label key={day} className="schedule-weekday">
            <Checkbox
              checked={filled.weekdays.includes(day)}
              onCheckedChange={on => toggle(day, on === true)}
              aria-label={`星期${word}`}
            />
            {word}
          </label>
        ))}
      </fieldset>
      {time}
    </>
  )
}
