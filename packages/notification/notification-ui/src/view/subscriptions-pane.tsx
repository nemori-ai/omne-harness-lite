import {
  Ago,
  DeleteIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  InlineConfirm,
  MoreIcon,
  ReadBlock,
  Section,
  Segmented,
  StateWord,
  UndoIcon,
  type SegmentedOption,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useState, type JSX, type ReactNode } from 'react'
import {
  attachmentOf,
  filterKey,
  filterText,
  subscriptionLanding,
  subscriptionsOf,
  typeRowsOf,
  type Attribute,
  type Catalogue,
  type Filter,
  type Level,
  type Scope,
  type Subscription,
  type TypeRow,
} from '../model/preferences-machine.ts'
import {
  notificationPreferencesMine,
  notificationPreferencesSubject,
  notificationPreferencesType,
} from '../parts.ts'
import { AGENT_POSTS_SOURCE } from '../model/sessions.ts'
import { ConditionForm } from './condition-form.tsx'
import { Landed } from './landed.tsx'
import { useSessionTitles } from './session-titles.ts'
import { blockReadOf, type PaneProps } from './pane.ts'

const LEVEL_WORDS: Readonly<Record<Level, string>> = { off: '不收', weak: '弱', strong: '强' }
const LEVELS: readonly SegmentedOption<Level>[] = (['off', 'weak', 'strong'] as const).map(
  value => ({ value, label: LEVEL_WORDS[value] }),
)
const ALL: Scope = { kind: 'all' }

const scopeText = (scope: Scope): string =>
  scope.kind === 'all'
    ? '全部'
    : scope.kind === 'subject'
      ? scope.equals
      : `以 ${scope.prefix} 开头`

const NOT_PICKING = (): void => undefined

/** An object as its source names it for a person; its reference where the source put no drawing. */
const objectName = (props: PaneProps, source: string, type: string, subject: string): ReactNode =>
  props.picker(
    source,
    { tenant: props.tenant, type, picked: subject, pick: NOT_PICKING },
    () => subject,
  )

type Key = Pick<Subscription, 'source' | 'type' | 'scope' | 'filter'>

function scopeName(props: PaneProps, item: Key) {
  return item.scope.kind === 'subject'
    ? objectName(props, item.source, item.type, item.scope.equals)
    : scopeText(item.scope)
}

const filtered = (filter: Filter | undefined): filter is Filter => filterKey(filter) !== ''

const keyText = (item: Key, attributes: readonly Attribute[]): string =>
  filtered(item.filter)
    ? `${scopeText(item.scope)} · ${filterText(item.filter, attributes)}`
    : scopeText(item.scope)

function keyName(props: PaneProps, item: Key, attributes: readonly Attribute[]): ReactNode {
  if (!filtered(item.filter)) return scopeName(props, item)
  return (
    <>
      {scopeName(props, item)}
      {` · ${filterText(item.filter, attributes)}`}
    </>
  )
}

const keyOf = ({ source, type, scope, filter }: Key) =>
  filtered(filter) ? { source, type, scope, filter } : { source, type, scope }

const landingOf = (item: Key): string =>
  subscriptionLanding(item.source, item.type, item.scope, item.filter)

function LevelChoice(
  props: Readonly<{ label: string; value: Level; busy: boolean; onChange: (level: Level) => void }>,
): JSX.Element {
  return (
    <span className="notification-subscriptions-level" aria-busy={props.busy || undefined}>
      <Segmented
        label={props.label}
        value={props.value}
        options={LEVELS}
        onValueChange={props.onChange}
      />
    </span>
  )
}

function Remove({ label, onConfirm }: Readonly<{ label: string; onConfirm: () => void }>) {
  return (
    <InlineConfirm aria-label={label} confirmLabel="删掉" tone="danger" onConfirm={onConfirm}>
      <DeleteIcon aria-hidden="true" />
    </InlineConfirm>
  )
}

function TypeRowView({
  props,
  row,
  catalogue,
}: Readonly<{ props: PaneProps; row: TypeRow; catalogue: Catalogue }>): JSX.Element {
  const { driver, state } = props
  const { source, type } = row
  const landing = subscriptionLanding(source, type, ALL)
  const presence = catalogue.sources
    .find(known => known.name === source)
    ?.types.find(known => known.name === type)?.subject.presence
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState<string | null>(null)
  const narrow = (key: Omit<Key, 'source' | 'type'>) => {
    const narrower = keyOf({ source, type, ...key })
    driver.write({ kind: 'subscription', ...narrower, level: 'weak', note: null })
    setAdded(landingOf(narrower))
  }
  const pick = (subject: string) => narrow({ scope: { kind: 'subject', equals: subject } })
  const shown = row.subjects.some(item => landingOf(item) === added)
  return (
    <li className="notification-subscriptions-type" {...notificationPreferencesType.props}>
      <div className="notification-subscriptions-line">
        <span className="notification-subscriptions-name">{row.label}</span>
        <LevelChoice
          label={`${row.label}的强度`}
          value={row.value}
          busy={attachmentOf(state, landing)?.kind === 'pending'}
          onChange={level =>
            driver.write({ kind: 'subscription', source, type, scope: ALL, level, note: null })
          }
        />
        {row.fromDefault ? null : (
          <IconButton
            label={`${row.label}恢复默认`}
            size="icon-compact"
            onClick={() => driver.write({ kind: 'unsubscribe', source, type, scope: ALL })}
          >
            <UndoIcon aria-hidden="true" />
          </IconButton>
        )}
        {row.attributes.length === 0 ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={`${row.label}的更多`} size="icon-compact">
                <MoreIcon aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setAdding(true)}>加条件</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <Landed held={attachmentOf(state, landing)} />
      {row.subjects.length === 0 ? null : (
        <ul className="notification-subscriptions-subjects">
          {row.subjects.map(item => {
            const at = landingOf(item)
            const named = `${row.label}：${keyText(item, row.attributes)}`
            return (
              <li
                key={at}
                className="notification-subscriptions-subject"
                {...notificationPreferencesSubject.props}
              >
                <div className="notification-subscriptions-line">
                  <span className="notification-subscriptions-name">
                    {keyName(props, item, row.attributes)}
                  </span>
                  <LevelChoice
                    label={`${named}的强度`}
                    value={item.level}
                    busy={attachmentOf(state, at)?.kind === 'pending'}
                    onChange={level =>
                      driver.write({
                        kind: 'subscription',
                        ...keyOf(item),
                        level,
                        note: item.note,
                      })
                    }
                  />
                  <Remove
                    label={`删掉${named}`}
                    onConfirm={() => driver.write({ kind: 'unsubscribe', ...keyOf(item) })}
                  />
                </div>
                <Landed held={attachmentOf(state, at)} />
              </li>
            )
          })}
        </ul>
      )}
      {adding ? (
        <ConditionForm
          id={`notification-subscriptions-condition-${source}-${type}`}
          label={`${row.label}加条件`}
          attributes={row.attributes}
          onAdd={filter => {
            setAdding(false)
            narrow({ scope: ALL, filter })
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {added === null || shown ? null : <Landed held={attachmentOf(state, added)} />}
      {presence === undefined || presence === 'none'
        ? null
        : props.picker(source, { tenant: props.tenant, type, picked: null, pick }, () => null)}
    </li>
  )
}

const MINE_LEVEL: Readonly<Record<Level, string>> = {
  off: '不收',
  weak: '弱通知',
  strong: '强通知',
}

const termText = (term: Subscription['term']): ReactNode =>
  term.kind === 'standing' ? null : term.kind === 'once' ? (
    ' · 只提醒一次'
  ) : (
    <>
      {' · 到 '}
      <Ago at={encodeInstant(term.at)} />
    </>
  )

const creatorName = (props: PaneProps, creator: Subscription['creator']): ReactNode =>
  creator.kind === 'human' ? null : creator.kind === 'system' ? (
    ' · 系统订的'
  ) : (
    <>
      {' · '}
      {objectName(props, AGENT_POSTS_SOURCE, '', creator.session)}
      {' 订的'}
    </>
  )

type Creator = Subscription['creator']

/** What one subscription is: its type, scope, level, term, who made it when that was not the person, and its note. */
function SubscriptionFacts({
  props,
  item,
  catalogue,
  creator,
}: Readonly<{
  props: PaneProps
  item: Subscription
  catalogue: Catalogue
  creator: (creator: Creator) => ReactNode
}>): JSX.Element {
  const { named, attributes } = namesOf(catalogue, item)
  return (
    <div className="notification-subscriptions-facts">
      <span className="notification-subscriptions-name">{named}</span>
      <span className="notification-subscriptions-quiet">
        {item.scope.kind === 'all' && !filtered(item.filter) ? null : (
          <>
            {keyName(props, item, attributes)}
            {' · '}
          </>
        )}
        {MINE_LEVEL[item.level]}
        {termText(item.term)}
        {creator(item.creator)}
        {item.note === null ? null : ` · ${item.note}`}
      </span>
      {item.expired ? <StateWord state="expired" /> : null}
    </div>
  )
}

function namesOf(catalogue: Catalogue, item: Subscription) {
  const source = catalogue.sources.find(known => known.name === item.source)
  const type = source?.types.find(known => known.name === item.type)
  const named = `${source?.label ?? item.source} · ${type?.label ?? item.type}`
  return { named, attributes: type?.attributes ?? [] }
}

function MineRow({
  props,
  item,
  catalogue,
  above,
}: Readonly<{
  props: PaneProps
  item: Subscription
  catalogue: Catalogue
  /** Whether the same subscription has a row in the catalogue above, which then says what became of a write. */
  above: boolean
}>): JSX.Element {
  const { named, attributes } = namesOf(catalogue, item)
  const landing = landingOf(item)
  return (
    <li className="notification-subscriptions-mine" {...notificationPreferencesMine.props}>
      <div className="notification-subscriptions-entry">
        <SubscriptionFacts
          props={props}
          item={item}
          catalogue={catalogue}
          creator={made => creatorName(props, made)}
        />
        <Remove
          label={`删掉${named}：${keyText(item, attributes)}`}
          onConfirm={() => props.driver.write({ kind: 'unsubscribe', ...keyOf(item) })}
        />
      </div>
      {above ? null : <Landed held={attachmentOf(props.state, landing)} />}
    </li>
  )
}

/** An agent makes its subscriptions in its own session, which already heads the group. */
const agentCreatorName = (creator: Creator): ReactNode =>
  creator.kind === 'agent' ? ' · agent 建的' : creator.kind === 'system' ? ' · 系统订的' : null

function AgentGroup({
  props,
  session,
  items,
  catalogue,
}: Readonly<{
  props: PaneProps
  session: string
  items: readonly Subscription[]
  catalogue: Catalogue
}>): JSX.Element {
  const known = useSessionTitles(props.titles, props.tenant, session === null ? [] : [session])
  const title = session === null ? null : (known.get(session) ?? null)
  return (
    <div className="notification-subscriptions-group">
      <h4 className="notification-subscriptions-group-title">{title ?? '一个会话'}</h4>
      <ul className="notification-subscriptions-list">
        {items.map(item => (
          <li key={landingOf(item)} className="notification-subscriptions-mine">
            <SubscriptionFacts
              props={props}
              item={item}
              catalogue={catalogue}
              creator={agentCreatorName}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The subscriptions of the tenant's agents, by the session each agent is in. Only seen here, never changed. */
function AgentSubscriptions({
  props,
  catalogue,
}: Readonly<{ props: PaneProps; catalogue: Catalogue }>): JSX.Element | null {
  const sessions = new Map<string, Subscription[]>()
  for (const item of catalogue.agents)
    if (item.recipient.kind === 'agent')
      sessions.set(item.recipient.ref, [...(sessions.get(item.recipient.ref) ?? []), item])
  if (sessions.size === 0) return null
  return (
    <Section id="notification-subscriptions-agents" title="agent 的订阅">
      {[...sessions].map(([session, items]) => (
        <AgentGroup
          key={session}
          props={props}
          session={session}
          items={items}
          catalogue={catalogue}
        />
      ))}
    </Section>
  )
}

function Subscriptions({
  props,
  catalogue,
}: Readonly<{ props: PaneProps; catalogue: Catalogue }>): JSX.Element {
  const rows = typeRowsOf(props.state)
  const mine = subscriptionsOf(props.state)
  const groups = [...new Set(rows.map(row => row.source))]
  return (
    <div className="notification-subscriptions">
      {groups.map(source => {
        const inGroup = rows.filter(row => row.source === source)
        return (
          <Section
            key={source}
            id={`notification-subscriptions-${source}`}
            title={inGroup[0]!.sourceLabel}
          >
            <ul className="notification-subscriptions-types">
              {inGroup.map(row => (
                <TypeRowView key={row.type} props={props} row={row} catalogue={catalogue} />
              ))}
            </ul>
          </Section>
        )
      })}
      {mine.length === 0 ? null : (
        <Section id="notification-subscriptions-mine" title="你的订阅">
          <ul className="notification-subscriptions-list">
            {mine.map(item => (
              <MineRow
                key={landingOf(item)}
                props={props}
                item={item}
                catalogue={catalogue}
                above={rows.some(row => row.source === item.source && row.type === item.type)}
              />
            ))}
          </ul>
        </Section>
      )}
      <AgentSubscriptions props={props} catalogue={catalogue} />
    </div>
  )
}

export function SubscriptionsPane(props: PaneProps): JSX.Element {
  return (
    <ReadBlock
      read={blockReadOf(props.state.subscriptions)}
      onRetry={() => props.driver.retry('subscriptions')}
    >
      {catalogue => <Subscriptions props={props} catalogue={catalogue} />}
    </ReadBlock>
  )
}
