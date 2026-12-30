import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  BackIcon,
  Button,
  DisclosureContent,
  DisclosureTrigger,
  FactList,
  FactRow,
  Field,
  IconButton,
  InlineConfirm,
  InlineNotice,
  Input,
  ListReadingRow,
  LoadingIndicator,
  ProcessIcon,
  ReadBlock,
  ReadingDocument,
  ReadingToolbar,
  SettingRow,
  StatusPill,
  Switch,
  useSettleCue,
} from '@omne-harness/ui-kit'
import { useId, useRef, useState, type JSX } from 'react'
import {
  delayText,
  filledOf,
  parametersOf,
  readSubscriptions,
  settledOf,
  UNKNOWN_TEXT,
  valueText,
  valuesOf,
  type Act,
  type Catalog,
  type Feature,
  type Filled,
} from '../model/features.ts'
import { readOnce, useReading, type Answer, type Reading } from '../model/reading.ts'
import { ENDED, type ScheduleCard } from '../model/words.ts'
import {
  scheduleFeature,
  scheduleFeatureCancel,
  scheduleFeatureForm,
  scheduleFeatures,
  scheduleFeaturesEntry,
} from '../parts.ts'
import { shown } from './shown.ts'

type Client = ClientOf<ScheduleProtocol>
type Made = readonly ScheduleCard[]

const TITLE = '系统功能'
const UNREAD = () => '系统功能现在读不出。'

/** Whether the directory has the entry: a catalog with a feature in it, or one that could not be read. */
export function hasFeatures(catalog: Reading<Catalog>): boolean {
  return catalog.kind === 'read' ? catalog.value.items.length > 0 : catalog.kind !== 'reading'
}

export function FeaturesEntry({
  catalog,
  selected,
  onSelect,
}: Readonly<{
  catalog: Reading<Catalog>
  selected: boolean
  onSelect: () => void
}>): JSX.Element | null {
  if (!hasFeatures(catalog)) return null
  return (
    <ListReadingRow
      {...scheduleFeaturesEntry.props}
      data-features-entry=""
      mark={<ProcessIcon />}
      title={TITLE}
      {...(catalog.kind === 'read' ? {} : { facts: '现在读不出' })}
      selected={selected}
      onSelect={onSelect}
    />
  )
}

export type FeaturesProps = Readonly<{
  client: Client
  tenant: TenantId
  catalog: Reading<Catalog>
  rereadCatalog: () => void
  round: number
  onBack: () => void
  onChanged: () => void
}>

/** What the last write answered for one feature, kept until the subscriptions it came from are read again. */
type Patch = Readonly<{ from: Reading<Made>; feature: string; card: ScheduleCard | undefined }>

/** The reading pane on the system features: each one, and for one that can be subscribed, its subscription. */
export function FeaturesView(props: FeaturesProps): JSX.Element {
  const { client, tenant, catalog, rereadCatalog, round, onBack, onChanged } = props
  const [tick, setTick] = useState(0)
  const [made, rereadMade] = useReading<Made>(
    'subscriptions',
    signal => readSubscriptions(client, tenant, signal),
    round + tick,
  )
  const [patch, setPatch] = useState<Patch | undefined>(undefined)
  const cardOf = (feature: string, cards: Made): ScheduleCard | undefined =>
    patch !== undefined && patch.from === made && patch.feature === feature
      ? patch.card
      : cards.find(card => card.subscription?.feature === feature)
  const changed = (feature: string, card: ScheduleCard) => {
    setPatch({ from: made, feature, card: ENDED.has(card.control) ? undefined : card })
    setTick(value => value + 1)
    onChanged()
  }
  return (
    <>
      <ReadingToolbar
        name={TITLE}
        back={
          <IconButton label="回到列表" onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      />
      <ReadingDocument>
        <h2 className="schedule-record-title">{TITLE}</h2>
        <ReadBlock read={shown(catalog, UNREAD)} onRetry={rereadCatalog}>
          {value => (
            <ReadBlock read={shown(made, UNREAD)} onRetry={rereadMade}>
              {cards => (
                <div {...scheduleFeatures.props}>
                  {value.items.map(feature => (
                    <FeatureRow
                      key={feature.name}
                      client={client}
                      tenant={tenant}
                      feature={feature}
                      card={cardOf(feature.name, cards)}
                      onChanged={card => changed(feature.name, card)}
                    />
                  ))}
                </div>
              )}
            </ReadBlock>
          )}
        </ReadBlock>
      </ReadingDocument>
    </>
  )
}

type RowState =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'told'; text: string }>
  | Readonly<{ kind: 'unknown'; act: Act; again: () => Promise<Answer> }>

type RowProps = Readonly<{
  client: Client
  tenant: TenantId
  feature: Feature
  card: ScheduleCard | undefined
  onChanged: (card: ScheduleCard) => void
}>

const stamp = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/** The facts of a feature: each parameter, with its default until subscribed; its stagger; whether it can be subscribed. */
function factsOf(
  feature: Feature,
  card: ScheduleCard | undefined,
): readonly (readonly [string, string])[] {
  const subscription = card?.subscription
  const values = valuesOf(feature, subscription?.parameters)
  const parameters = feature.parameters.flatMap(parameter => {
    const value = values.get(parameter.name)
    if (value === undefined) return []
    const text = valueText(value)
    return [[parameter.title, subscription === undefined ? `缺省 ${text}` : text] as const]
  })
  const offset = subscription?.staggerOffsetMs
  const stagger =
    offset !== undefined
      ? offset > 0
        ? `晚 ${delayText(offset)}`
        : undefined
      : feature.staggerWindowMs > 0
        ? `至多晚 ${delayText(feature.staggerWindowMs)}，每份订阅固定`
        : undefined
  return [
    ...parameters,
    ...(stagger === undefined ? [] : [['错峰', stagger] as const]),
    ...(feature.controllable ? [] : [['订阅', '由系统安排，不能自己订'] as const]),
  ]
}

/** One feature: what it is, its facts, and 订阅, or 已订 with 改参数 and 取消订阅; what a write answered stays under it. */
function FeatureRow({ client, tenant, feature, card, onChanged }: RowProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<RowState>({ kind: 'idle' })
  const form = useId()
  const name = useRef<HTMLSpanElement>(null)
  const subscribed = card !== undefined
  useSettleCue(name, subscribed)
  const pending = state.kind === 'pending'
  const run = async (act: Act, send: () => Promise<Answer>, again = send) => {
    const sent = state.kind === 'unknown' ? 'again' : 'first'
    setState({ kind: 'pending' })
    const settled = settledOf(act, await readOnce<ScheduleCard>(send), sent)
    if (settled.kind === 'done') {
      setState({ kind: 'idle' })
      setOpen(false)
      return onChanged(settled.card)
    }
    if (settled.kind === 'told') return setState({ kind: 'told', text: settled.text })
    if (settled.kind === 'not-done') return setState({ kind: 'idle' })
    return setState({ kind: 'unknown', act, again })
  }
  const submit = (filled: Filled) => {
    const made = parametersOf(feature, filled)
    if ('wrong' in made) return setState({ kind: 'told', text: made.wrong })
    const { parameters } = made
    if (card === undefined) {
      const body = {
        tenant,
        subscribeId: `subscribe:${feature.name}:${stamp()}`,
        feature: feature.name,
        parameters,
      }
      return void run('subscribe', () => client['subscribe-feature'](body))
    }
    const body = {
      tenant,
      actionId: `change:${card.schedule}:${stamp()}`,
      schedule: card.schedule,
      revision: card.revision,
      parameters,
    }
    return void run('change', () => client['change-subscription'](body))
  }
  const cancel = (subscription: ScheduleCard) => {
    const body = {
      tenant,
      actionId: `unsubscribe:${subscription.schedule}:${stamp()}`,
      schedule: subscription.schedule,
      revision: subscription.revision,
      action: { kind: 'stop' as const, reason: null },
    }
    void run(
      'cancel',
      () => client['manage-schedule'](body),
      () => client['query-manage-schedule'](body),
    )
  }
  const toggle = () => {
    if (!pending) setState({ kind: 'idle' })
    setOpen(value => !value)
  }
  const facts = factsOf(feature, card)
  return (
    <SettingRow
      {...scheduleFeature.props}
      label={
        <span ref={name} className="schedule-feature-name">
          {feature.title}
          {subscribed && <StatusPill tone="neutral">已订</StatusPill>}
        </span>
      }
      hint={feature.description}
      notice={
        <>
          {facts.length === 0 ? null : (
            <FactList aria-label={`${feature.title}的详情`}>
              {facts.map(([term, value]) => (
                <FactRow key={term} term={term}>
                  {value}
                </FactRow>
              ))}
            </FactList>
          )}
          <div id={form}>
            <DisclosureContent open={open}>
              {open && feature.controllable && (
                <FeatureForm
                  feature={feature}
                  initial={filledOf(feature, card?.subscription?.parameters)}
                  label={subscribed ? `改${feature.title}的参数` : `订阅${feature.title}`}
                  commit={subscribed ? '保存' : '订阅'}
                  pending={pending}
                  onSubmit={submit}
                />
              )}
            </DisclosureContent>
          </div>
          <Told state={state} onAgain={again => void run(again.act, again.again)} />
        </>
      }
    >
      {feature.controllable ? (
        <span className="schedule-feature-actions">
          {(!subscribed || feature.parameters.length > 0) && (
            <DisclosureTrigger open={open} controls={form} onToggle={toggle}>
              <span>{subscribed ? '改参数' : '订阅'}</span>
            </DisclosureTrigger>
          )}
          {card !== undefined && (
            <span {...scheduleFeatureCancel.props}>
              <InlineConfirm
                tone="danger"
                confirmLabel="取消订阅"
                cancelLabel="不取消"
                consequence="之后不再到点；已经开始的照常收场。"
                pending={pending}
                onConfirm={() => cancel(card)}
              >
                取消订阅
              </InlineConfirm>
            </span>
          )}
        </span>
      ) : undefined}
    </SettingRow>
  )
}

function Told({
  state,
  onAgain,
}: Readonly<{
  state: RowState
  onAgain: (again: Extract<RowState, { kind: 'unknown' }>) => void
}>): JSX.Element | null {
  if (state.kind === 'told') return <InlineNotice tone="neutral">{state.text}</InlineNotice>
  if (state.kind !== 'unknown') return null
  return (
    <InlineNotice tone="neutral" action={{ label: '再确认一次', onClick: () => onAgain(state) }}>
      {UNKNOWN_TEXT[state.act]}
    </InlineNotice>
  )
}

function FeatureForm({
  feature,
  initial,
  label,
  commit,
  pending,
  onSubmit,
}: Readonly<{
  feature: Feature
  initial: Filled
  label: string
  commit: string
  pending: boolean
  onSubmit: (filled: Filled) => void
}>): JSX.Element {
  const [filled, setFilled] = useState<Filled>(initial)
  const id = useId()
  const put = (name: string, value: string | boolean) => setFilled({ ...filled, [name]: value })
  return (
    <form
      className="schedule-feature-form"
      aria-label={label}
      {...scheduleFeatureForm.props}
      onSubmit={event => {
        event.preventDefault()
        onSubmit(filled)
      }}
    >
      {feature.parameters.map(parameter => {
        const field = `${id}-${parameter.name}`
        const value = filled[parameter.name]
        return (
          <Field key={parameter.name} id={field} label={parameter.title}>
            {parameter.kind === 'boolean' ? (
              <Switch
                id={field}
                checked={value === true}
                onCheckedChange={checked => put(parameter.name, checked)}
              />
            ) : (
              <Input
                id={field}
                {...(parameter.kind === 'number'
                  ? { type: 'number', step: 'any', inputMode: 'decimal' }
                  : {})}
                value={typeof value === 'string' ? value : ''}
                onChange={event => put(parameter.name, event.target.value)}
              />
            )}
          </Field>
        )
      })}
      <div>
        <Button type="submit" disabled={pending}>
          {pending && <LoadingIndicator size="sm" />}
          {commit}
        </Button>
      </div>
    </form>
  )
}
