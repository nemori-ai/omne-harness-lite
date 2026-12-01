import {
  AddIcon,
  Checkbox,
  DeleteIcon,
  IconButton,
  InlineNotice,
  NoticeLine,
  ReadBlock,
  Section,
  Segmented,
  SettingRow,
  Switch,
  UndoIcon,
} from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import {
  FOCUS_LANDING,
  STRATEGY_LANDING,
  attachmentOf,
  shownStrategyOf,
  typeNameOf,
  type Strategy,
} from '../model/preferences-machine.ts'
import {
  NEW_QUIET,
  WEEKDAYS,
  batchInUse,
  batchLabel,
  countOf,
  durationOf,
  durationText,
  timeOf,
  timesOf,
  weekdaysWith,
  withBatch,
  withBatchAdded,
  withBatchRemoved,
  withQuiet,
  type Batch,
  type Params,
  type Quiet,
} from '../model/strategy-form.ts'
import {
  notificationStrategy,
  notificationStrategyBatch,
  notificationStrategyQuiet,
} from '../parts.ts'
import { CeilingSection } from './ceiling-section.tsx'
import { Landed } from './landed.tsx'
import { blockReadOf, type PaneProps } from './pane.ts'
import { DraftField } from './strategy-field.tsx'

const WHOLE = '要写一个整数'
const AT_LEAST_ONE = '要写一个大于 0 的整数'
const TIME = '要写 HH:MM 这样的时刻'
const TIMES = '要写一个或几个 HH:MM，用逗号分开'
const IN_USE = '强通知或归批还在用这一批'

type Change = (params: Params) => void
type Named = (source: string, type: string | null) => string

export function StrategyPane(props: PaneProps): JSX.Element {
  const { driver, state } = props
  const shown = shownStrategyOf(state)
  return (
    <>
      <Own driver={driver} state={state} shown={shown} />
      <CeilingSection {...props} />
    </>
  )
}

function Own({
  driver,
  state,
  shown,
}: Pick<PaneProps, 'driver' | 'state'> & { shown: Strategy | null }) {
  return (
    <ReadBlock read={blockReadOf(state.strategy)} onRetry={() => driver.retry('strategy')}>
      {() =>
        shown === null ? null : (
          <Drawn
            shown={shown}
            named={(source, type) => typeNameOf(state, source, type)}
            attached={attachmentOf(state, STRATEGY_LANDING)}
            focused={attachmentOf(state, FOCUS_LANDING)}
            change={params => driver.write({ kind: 'strategy', params })}
            reset={() => driver.write({ kind: 'strategy', params: null })}
            focus={on => driver.write({ kind: 'focus', on })}
          />
        )
      }
    </ReadBlock>
  )
}

type Attached = ReturnType<typeof attachmentOf>

function Drawn(props: {
  shown: Strategy
  named: Named
  attached: Attached
  focused: Attached
  change: Change
  reset: () => void
  focus: (on: boolean) => void
}): JSX.Element {
  const { shown, attached, focused } = props
  const busy = attached?.kind === 'pending'
  const { plan } = shown
  return (
    <div className="notification-strategy" {...notificationStrategy.props}>
      <Landed held={attached} />
      {shown.failure !== null && (
        <InlineNotice tone="caution">
          <p>{`你选的提醒方式这次没算出来，先按默认提醒：${shown.failure.reason}`}</p>
        </InlineNotice>
      )}
      <fieldset className="notification-strategy-form" disabled={busy} aria-busy={busy}>
        {plan.kind === 'other' ? (
          <p className="notification-strategy-other">你在用另一种提醒方式，这里改不了。</p>
        ) : (
          <Tiered params={plan.params} change={props.change} named={props.named} />
        )}
        {shown.chosen && (
          <IconButton label="改回默认" onClick={props.reset}>
            <UndoIcon aria-hidden="true" />
          </IconButton>
        )}
      </fieldset>
      <Section id="notification-strategy-focus" title="专注与忙时">
        <SettingRow
          label="专注"
          controlId="notification-strategy-focus-switch"
          hint="开着时只让强的和点名我的来"
          {...(focused?.kind === 'failed' ? { notice: <Landed held={focused} /> } : {})}
        >
          <Switch
            id="notification-strategy-focus-switch"
            checked={shown.focus}
            aria-busy={focused?.kind === 'pending'}
            disabled={focused?.kind === 'pending'}
            onCheckedChange={on => props.focus(on)}
          />
        </SettingRow>
      </Section>
    </div>
  )
}

function Tiered({
  params,
  change,
  named,
}: {
  params: Params
  change: Change
  named: Named
}): JSX.Element {
  const strong = params.strong.kind === 'now' ? 'now' : `batch:${params.strong.batch}`
  return (
    <>
      <Section id="notification-strategy-strong" title="强通知">
        <SettingRow label="强通知怎样来">
          <Segmented
            label="强通知怎样来"
            value={strong}
            options={[
              { value: 'now', label: '立刻' },
              ...params.batches.map(batch => ({
                value: `batch:${batch.name}`,
                label: `归到「${batchLabel(batch.name)}」`,
              })),
            ]}
            onValueChange={value =>
              change({
                ...params,
                strong:
                  value === 'now' ? { kind: 'now' } : { kind: 'batch', batch: value.slice(6) },
              })
            }
          />
        </SettingRow>
      </Section>
      <Section id="notification-strategy-batches" title="批与时刻表">
        {params.batches.map((batch, at) => (
          <BatchRow key={batch.name} params={params} batch={batch} at={at} change={change} />
        ))}
        <IconButton label="加一批" onClick={() => change(withBatchAdded(params))}>
          <AddIcon aria-hidden="true" />
        </IconButton>
      </Section>
      <Section id="notification-strategy-quiet" title="安静时段">
        {params.quiet.map((quiet, at) => (
          <QuietRow key={at} params={params} quiet={quiet} at={at} change={change} named={named} />
        ))}
        <IconButton
          label="加一个安静时段"
          onClick={() => change(withQuiet(params, params.quiet.length, NEW_QUIET))}
        >
          <AddIcon aria-hidden="true" />
        </IconButton>
      </Section>
      <Section id="notification-strategy-busy" title="忙时">
        <SettingRow label="忙时先压着" controlId="notification-strategy-busy-switch">
          <Switch
            id="notification-strategy-busy-switch"
            checked={params.holdWhenBusy}
            onCheckedChange={on => change({ ...params, holdWhenBusy: on })}
          />
        </SettingRow>
      </Section>
      <Limits params={params} change={change} />
      {params.assign.length > 0 && <Assigned params={params} change={change} named={named} />}
    </>
  )
}

function Limits({ params, change }: { params: Params; change: Change }): JSX.Element {
  const { rate, remind } = params
  return (
    <>
      <Section id="notification-strategy-rate" title="频率上限">
        <SettingRow label="限制提醒的次数" controlId="notification-strategy-rate-switch">
          <Switch
            id="notification-strategy-rate-switch"
            checked={rate !== null}
            onCheckedChange={on =>
              change({ ...params, rate: on ? { windowMs: 3_600_000, max: 10 } : null })
            }
          />
        </SettingRow>
        {rate !== null && (
          <div className="notification-strategy-fields">
            <DraftField
              id="notification-strategy-rate-window"
              label="每多少分钟"
              text={durationText(rate.windowMs, 'minutes')}
              parse={text => durationOf(text, 'minutes', 1)}
              wrong={AT_LEAST_ONE}
              onCommit={windowMs => change({ ...params, rate: { ...rate, windowMs } })}
            />
            <DraftField
              id="notification-strategy-rate-max"
              label="至多几次"
              text={String(rate.max)}
              parse={text => countOf(text, 1)}
              wrong={AT_LEAST_ONE}
              onCommit={max => change({ ...params, rate: { ...rate, max } })}
            />
          </div>
        )}
      </Section>
      <Section id="notification-strategy-remind" title="再提醒">
        <SettingRow label="没处理时再提醒一次" controlId="notification-strategy-remind-switch">
          <Switch
            id="notification-strategy-remind-switch"
            checked={remind !== null}
            onCheckedChange={on => change({ ...params, remind: on ? { afterMs: 0 } : null })}
          />
        </SettingRow>
        {remind !== null && (
          <DraftField
            id="notification-strategy-remind-after"
            label="至少过多久再提醒（分钟；0 是到下一批就提醒）"
            text={durationText(remind.afterMs, 'minutes')}
            parse={text => durationOf(text, 'minutes', 0)}
            wrong={WHOLE}
            onCommit={afterMs => change({ ...params, remind: { afterMs } })}
          />
        )}
      </Section>
      <Section id="notification-strategy-debounce" title="合并连发">
        <DraftField
          id="notification-strategy-debounce-seconds"
          label="几秒内的连发合成一次提醒（秒）"
          text={durationText(params.debounceMs, 'seconds')}
          parse={text => durationOf(text, 'seconds', 0)}
          wrong={WHOLE}
          onCommit={debounceMs => change({ ...params, debounceMs })}
        />
      </Section>
    </>
  )
}

type ScheduleKind = Batch['schedule']['kind']
const SCHEDULE_KINDS: readonly { value: ScheduleKind; label: string }[] = [
  { value: 'every', label: '每隔几分钟' },
  { value: 'weekly', label: '每周的时刻' },
  { value: 'none', label: '不按时刻' },
]
const NEW_SCHEDULE: Readonly<Record<ScheduleKind, Batch['schedule']>> = {
  every: { kind: 'every', minutes: 60 },
  weekly: { kind: 'weekly', weekdays: [1, 2, 3, 4, 5], times: ['09:00'] },
  none: { kind: 'none' },
}

function BatchRow(props: { params: Params; batch: Batch; at: number; change: Change }) {
  const { params, batch, at, change } = props
  const [held, setHeld] = useState(false)
  const put = (next: Batch) => change(withBatch(params, at, next))
  const { schedule } = batch
  const id = `notification-strategy-batch-${at}`
  const named = batchLabel(batch.name)
  return (
    <div className="notification-strategy-row" {...notificationStrategyBatch.props}>
      <SettingRow
        label={named}
        {...(held ? { notice: <NoticeLine notice={{ kind: 'refused', text: IN_USE }} /> } : {})}
      >
        <Segmented
          label={`${named}的时刻表`}
          value={schedule.kind}
          options={SCHEDULE_KINDS}
          onValueChange={kind => put({ ...batch, schedule: NEW_SCHEDULE[kind] })}
        />
        <IconButton
          label={`删掉${named}`}
          onClick={() => {
            const using = batchInUse(params, batch.name)
            setHeld(using)
            if (!using) change(withBatchRemoved(params, batch.name))
          }}
        >
          <DeleteIcon aria-hidden="true" />
        </IconButton>
      </SettingRow>
      <div className="notification-strategy-fields">
        {schedule.kind === 'every' && (
          <DraftField
            id={`${id}-every`}
            label="每隔几分钟"
            text={String(schedule.minutes)}
            parse={text => countOf(text, 1)}
            wrong={AT_LEAST_ONE}
            onCommit={minutes => put({ ...batch, schedule: { kind: 'every', minutes } })}
          />
        )}
        {schedule.kind === 'weekly' && (
          <>
            <Weekdays
              label={named}
              days={schedule.weekdays}
              pick={weekdays => put({ ...batch, schedule: { ...schedule, weekdays } })}
            />
            <DraftField
              id={`${id}-times`}
              label="几点（HH:MM，逗号分开）"
              text={schedule.times.join(', ')}
              parse={timesOf}
              wrong={TIMES}
              onCommit={times => put({ ...batch, schedule: { ...schedule, times } })}
            />
          </>
        )}
        <DraftField
          id={`${id}-bound`}
          label="最多等几分钟"
          text={durationText(batch.boundMs, 'minutes')}
          parse={text => durationOf(text, 'minutes', 0)}
          wrong={WHOLE}
          onCommit={boundMs => put({ ...batch, boundMs })}
        />
      </div>
    </div>
  )
}

function QuietRow(props: {
  params: Params
  quiet: Quiet
  at: number
  change: Change
  named: Named
}) {
  const { params, quiet, at, change } = props
  const put = (next: Quiet | null) => change(withQuiet(params, at, next))
  const id = `notification-strategy-quiet-${at}`
  const label = `安静时段 ${at + 1}`
  const types = quiet.breakthrough.types.map(typed => props.named(typed.source, typed.type))
  return (
    <div className="notification-strategy-row" {...notificationStrategyQuiet.props}>
      <SettingRow label={label} hint={types.length > 0 ? `能突破：${types.join('、')}` : undefined}>
        <IconButton label={`删掉${label}`} onClick={() => put(null)}>
          <DeleteIcon aria-hidden="true" />
        </IconButton>
      </SettingRow>
      <Weekdays
        label={label}
        days={quiet.weekdays}
        pick={weekdays => put({ ...quiet, weekdays })}
      />
      <div className="notification-strategy-fields">
        <DraftField
          id={`${id}-from`}
          label="从"
          text={quiet.from}
          parse={timeOf}
          wrong={TIME}
          onCommit={from => put({ ...quiet, from })}
        />
        <DraftField
          id={`${id}-to`}
          label="到"
          text={quiet.to}
          parse={timeOf}
          wrong={TIME}
          onCommit={to => put({ ...quiet, to })}
        />
      </div>
      <SettingRow label="点名我的能突破" controlId={`${id}-named`}>
        <Switch
          id={`${id}-named`}
          checked={quiet.breakthrough.named}
          onCheckedChange={named =>
            put({ ...quiet, breakthrough: { ...quiet.breakthrough, named } })
          }
        />
      </SettingRow>
    </div>
  )
}

function Weekdays(props: {
  label: string
  days: readonly number[]
  pick: (days: readonly number[]) => void
}): JSX.Element {
  return (
    <div
      className="notification-strategy-weekdays"
      role="group"
      aria-label={`${props.label}的周几`}
    >
      {WEEKDAYS.map((name, day) => (
        <label key={name} className="notification-strategy-weekday">
          <Checkbox
            checked={props.days.includes(day)}
            onCheckedChange={on => {
              const next = weekdaysWith(props.days, day, on === true)
              if (next !== null) props.pick(next)
            }}
          />
          {name}
        </label>
      ))}
    </div>
  )
}

function Assigned({
  params,
  change,
  named,
}: {
  params: Params
  change: Change
  named: Named
}): JSX.Element {
  return (
    <Section id="notification-strategy-assign" title="归批">
      {params.assign.map((assigned, at) => {
        const what = named(assigned.source, assigned.type)
        return (
          <SettingRow
            key={`${what}-${at}`}
            label={what}
            hint={`归到「${batchLabel(assigned.batch)}」`}
          >
            <IconButton
              label={`删掉${what}的归批`}
              onClick={() =>
                change({ ...params, assign: params.assign.filter((_, index) => index !== at) })
              }
            >
              <DeleteIcon aria-hidden="true" />
            </IconButton>
          </SettingRow>
        )
      })}
    </Section>
  )
}
