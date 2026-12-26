import {
  BackIcon,
  Button,
  Checkbox,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  GlideMenu,
  IconButton,
  ImpactPanel,
  InlineNotice,
  Label,
  ListReadingRow,
  LoadingState,
  MoreIcon,
  NoticeLine,
  OpenIcon,
  ReadingDocument,
  ReadingToolbar,
  StatusPill,
  Switch,
  ResourceIcon,
  PartialNotice,
} from '@omne-harness/ui-kit'
import { BACK_IN_EFFECT, ITEM_WAITS, memberName, rivalIn } from '@omne-harness/plugin-protocol'
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type {
  DeclaredSettings,
  GivenElsewhere,
  PlacedMember,
  PluginEffect,
  PluginEntry,
  PluginGovernance,
  PluginNotice,
  PluginView,
  PublisherView,
  TakenBack,
} from './plugin-port.ts'
import type { KeptDataFace } from './kept-data.ts'
import { ClearPanel, KeptSection, useKept } from './kept-section.tsx'
import type { OperatorRowsFace } from './operator-rows.ts'
import { OperatorSection } from './operator-section.tsx'
import { CodeList, Reaches } from './reach-lists.tsx'
import { causeOf, standingWords } from './standing-words.ts'
import { StockSection } from './stock-section.tsx'
import type { StockFace } from './stock.ts'

export const PLUGIN_CATEGORY = 'plugin'

export const PLUGIN_TITLE = '插件'

type Go = (category: string, name: string) => void

type PluginPageProps = Readonly<{
  governance: PluginGovernance
  tenant: string
  pointAt: string | undefined
  go: Go
  data?: KeptDataFace | undefined
  operator?: OperatorRowsFace | undefined
  stock?: StockFace | undefined
}>

/** The page of the plugins: each one's home, where it is enabled, disabled and removed whole, and its settings changed. */
export function PluginPage({
  governance,
  tenant,
  pointAt,
  go,
  data,
  operator,
  stock,
}: PluginPageProps): JSX.Element | null {
  const [view, setView] = useState<PluginView | null>(null)
  useEffect(() => {
    const opened = governance.open(tenant, PLUGIN_CATEGORY)
    setView(opened)
    return opened.close
  }, [governance, tenant])
  const declared = useCallback(
    (name: string) => governance.openIndependent(tenant, `${PLUGIN_CATEGORY}:${name}`),
    [governance, tenant],
  )
  if (view === null) return null
  return (
    <PluginBody
      view={view}
      declared={declared}
      pointAt={pointAt}
      go={go}
      data={data}
      operator={operator}
      stock={stock}
    />
  )
}

export type Declared = (name: string) => DeclaredSettings

export type Kind = Readonly<{ category: string; title: string }>

const PLUGIN_KIND: Kind = { category: PLUGIN_CATEGORY, title: PLUGIN_TITLE }

type BodyProps = Readonly<{
  view: PluginView
  declared: Declared
  pointAt: string | undefined
  go: Go
  data: KeptDataFace | undefined
  operator?: OperatorRowsFace | undefined
  stock?: StockFace | undefined
}>

const NO_ENTRIES: readonly PluginEntry[] = []

const heldWord = (entries: readonly PluginEntry[]): string =>
  entries.map(({ row }) => `${row.name} ${String(row.enabled)}`).join('\n')

function PluginBody({
  view,
  declared,
  pointAt,
  go,
  data,
  operator,
  stock,
}: BodyProps): JSX.Element {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const [shown, setShown] = useState<string | null>(pointAt ?? null)
  const list = useRef<HTMLUListElement>(null)
  const returnTo = useRef<string | null>(null)
  const rowOf = useCallback((name: string): HTMLElement | null => {
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-plugin-row]') ?? []
    return [...rows].find(row => row.dataset['pluginRow'] === name) ?? null
  }, [])
  useEffect(() => {
    if (pointAt !== undefined) setShown(pointAt)
  }, [pointAt])
  useEffect(() => {
    if (shown === null) return undefined
    view.openAsset(shown)
    return () => view.closeAsset(shown)
  }, [view, shown])
  useEffect(() => {
    const name = returnTo.current
    if (shown !== null || name === null) return
    returnTo.current = null
    rowOf(name)?.focus()
  }, [shown, rowOf])
  const listed = snapshot.kind === 'read' ? snapshot.assets : snapshot
  const gone =
    shown !== null && 'entries' in listed && !listed.entries.some(each => each.row.name === shown)
  useEffect(() => {
    if (!gone) return
    setShown(null)
    list.current?.querySelector<HTMLElement>('[data-plugin-row]')?.focus()
  }, [gone])
  const entries = listed.kind === 'read' ? listed.entries : NO_ENTRIES
  const entry = shown === null ? undefined : entries.find(each => each.row.name === shown)
  const wasRead = useRef(false)
  if (listed.kind !== 'reading') wasRead.current = true
  const leave = (): void => {
    returnTo.current = shown
    setShown(null)
  }
  return (
    <>
      {listed.kind === 'reading' ? (
        <LoadingState label={`正在读取${PLUGIN_TITLE}……`} />
      ) : listed.kind === 'unreadable' ? (
        <Notice notice={listed.notice} retry={view.read} />
      ) : entries.length === 0 ? (
        <EmptyState icon={ResourceIcon} title={NO_PLUGIN} hint={NO_PLUGIN_HINT} />
      ) : (
        <div hidden={entry !== undefined}>
          <GlideMenu>
            <ul ref={list} className="plugin-view-list" aria-label={PLUGIN_TITLE}>
              {entries.map(({ row }) => (
                <li key={row.name}>
                  <ListReadingRow
                    data-plugin-row={row.name}
                    data-asset-row={row.name}
                    title={row.summary?.title ?? row.name}
                    {...(row.summary !== null && { facts: row.summary.description })}
                    {...(row.origin === 'official' && {
                      time: <StatusPill tone="neutral">官方</StatusPill>,
                    })}
                    {...(!row.enabled && {
                      time: <StatusPill tone="neutral">已禁用</StatusPill>,
                    })}
                    onSelect={() => setShown(row.name)}
                  />
                </li>
              ))}
            </ul>
          </GlideMenu>
        </div>
      )}
      {entry !== undefined || stock === undefined || !wasRead.current ? null : (
        <StockSection stock={stock} held={heldWord(entries)} installed={view.read} rowOf={rowOf} />
      )}
      {entry !== undefined && (
        <PluginReading
          key={entry.row.name}
          kind={PLUGIN_KIND}
          entry={entry}
          view={view}
          declared={declared}
          go={go}
          data={data}
          operator={operator}
          onBack={leave}
        />
      )}
    </>
  )
}

const NO_PLUGIN = `装上的${PLUGIN_TITLE}会列在这里。`
const NO_PLUGIN_HINT = '在会话里让 agent 写一份并发布，或按「新建」上传一个目录。'
const TONE = { refused: 'danger', unavailable: 'caution', unknown: 'unknown' } as const

const toneOf = (kind: string) => (kind in TONE ? TONE[kind as keyof typeof TONE] : 'caution')

function Notice({
  notice,
  retry,
}: Readonly<{ notice: PluginNotice; retry: () => void }>): JSX.Element {
  return (
    <InlineNotice
      tone={toneOf(notice.kind)}
      role={notice.kind === 'unknown' ? 'status' : 'alert'}
      action={{ label: '重试', onClick: retry }}
    >
      <p>{notice.text}</p>
    </InlineNotice>
  )
}

/** The first sentence of what a tool says of itself: the row names it, the tool's own page says the rest. */
const firstSentence = (says: string): string =>
  /^.*?(?:[.!?](?=\s)|[。！？]|$)/su.exec(says)?.[0] ?? says

const forAgent = (member: PlacedMember): boolean =>
  member.category !== null || (member.gives?.length ?? 0) > 0

type Line = Readonly<{
  key: string
  name: string
  opens?: Readonly<{ category: string; name: string }>
  says?: string
  member?: PlacedMember
}>
type Group = Readonly<{ title: string; lines: readonly Line[] }>

const keyOf = ({ point, key, id }: PlacedMember): string => `${point}\n${key}\n${id ?? ''}`

const givenLine = ({ category, name, says }: GivenElsewhere): Line => ({
  key: `${category}\n${name}`,
  name,
  opens: { category, name },
  says,
})

const memberLine = (member: PlacedMember): Line => ({
  key: keyOf(member),
  name: memberName(member),
  member,
})

/** What it brought, kind by kind: first what it gives, such as its tools, then what stands in a category, then the rest by side; in each, what is not in effect comes first. */
function groupsOf({ places, gives = [] }: PluginEffect): readonly Group[] {
  const kinds = new Map<string, Line[]>()
  const put = (title: string, line: Line): void => {
    const lines = kinds.get(title)
    if (lines === undefined) kinds.set(title, [line])
    else lines.push(line)
  }
  for (const given of [...places.flatMap(place => place.gives ?? []), ...gives])
    put(given.categoryTitle, givenLine(given))
  const sides = { client: [] as Line[], server: [] as Line[] }
  for (const place of places) {
    const [given] = place.gives ?? []
    if (place.category !== null)
      put(place.categoryTitle ?? place.category, {
        ...memberLine(place),
        name: place.title ?? place.key,
        opens: { category: place.category, name: place.key },
      })
    else if (given === undefined)
      sides[place.side === 'client' ? 'client' : 'server'].push(memberLine(place))
    else if (place.standing !== 'in effect') put(given.categoryTitle, memberLine(place))
  }
  const troubled = ({ member }: Line) => member !== undefined && member.standing !== 'in effect'
  return [...kinds, ['在界面上', sides.client] as const, ['在服务端', sides.server] as const]
    .filter(([, lines]) => lines.length > 0)
    .map(([title, lines]) => ({
      title,
      lines: lines.toSorted((a, b) => Number(troubled(b)) - Number(troubled(a))),
    }))
}

/** The standing a place has, in the words the page uses; one it does not know reads as not known. */
const STANDING: Readonly<Record<string, string>> = {
  'not in effect': '没有生效',
  'not known': '还不知道',
  conflict: '撞键',
  waiting: '在等',
}

const standingOf = (standing: string): string => STANDING[standing] ?? '还不知道'

const unshownWords = ({ standing, says }: PlacedMember): string | undefined => {
  const words = [standing in STANDING ? '' : standing, standingWords(says) === null ? says : '']
  const left = words.filter(word => word !== '').join(' · ')
  return left === '' ? undefined : left
}

/** What the page can tell of what the plugin brought: still being read the first time, or told (nothing when it cannot tell). */
type Told =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'told'; effect: PluginEffect | undefined }>

const publishedBy = (publisher: PublisherView): string | null =>
  publisher.kind === 'person' ? '由人发布' : publisher.kind === 'agent' ? '由 agent 发布' : null

function PublishedBy({
  publisher,
}: Readonly<{ publisher: PublisherView | undefined }>): JSX.Element | null {
  const by = publisher === undefined ? null : publishedBy(publisher)
  return by === null ? null : <p className="plugin-view-description">{by}</p>
}

const toldOf = ({ detail }: PluginEntry): Told => {
  if (detail === null || (detail.kind === 'reading' && detail.shown === undefined))
    return { kind: 'reading' }
  if (detail.kind === 'reading') return { kind: 'told', effect: detail.shown?.effect }
  return { kind: 'told', effect: detail.kind === 'read' ? detail.asset.effect : undefined }
}

type Asking = 'enable' | 'disable' | 'remove' | null

type Asked = Readonly<{
  kind: Exclude<Asking, null>
  reading: boolean
  brings: readonly PlacedMember[]
  reaches: readonly string[] | undefined
  gates: PluginEntry['asking']
  alwaysAsking: PluginEntry['alwaysAsking']
  takenBack: readonly TakenBack[] | null
  lead: string | null
  kept: string | undefined
}>

type DisableSays = Readonly<{ quiet: boolean; lead: string | null; kept: string }>

function disableSays(
  effect: PluginEffect | undefined,
  worn: boolean | undefined,
  ownsSettings: boolean,
): DisableSays {
  const agentUses = effect?.places.some(forAgent) === true || (effect?.gives?.length ?? 0) > 0
  const others = effect?.disable?.some(line => line.of !== null) === true
  return {
    quiet: worn === false && effect !== undefined && !agentUses && !others,
    lead: worn === true ? '正穿着这一套：关掉后界面回到自带的样子。' : null,
    kept: `${ownsSettings ? '它的设置与权限。' : ''}再启用时原样回来。${agentUses ? '正在跑的一轮不受影响，下一轮起 agent 用不到它的工具。' : ''}`,
  }
}

function applyAsked(
  view: PluginView,
  name: string,
  asking: Asking,
  allowed: readonly string[],
): void {
  if (asking === 'remove') return view.remove(name)
  view.setEnabled(name, asking === 'enable')
  if (allowed.length > 0) view.allowGates(name, allowed)
}

function useAsked(
  told: Told,
  worn: boolean | undefined,
  ownsSettings: boolean,
  { asking: gates, alwaysAsking }: PluginEntry,
) {
  const effect = told.kind === 'told' ? told.effect : undefined
  const reading = told.kind === 'reading'
  const brings = effect?.places.filter(place => place.code === true) ?? []
  const disable = disableSays(effect, worn, ownsSettings)
  const [asking, setAsking] = useState<Asking>(null)
  const [held, setHeld] = useState<Asked | null>(null)
  const takenBack = asking === null || asking === 'enable' ? null : (effect?.[asking] ?? null)
  const asked: Asked | null =
    asking === null
      ? held
      : {
          kind: asking,
          reading,
          brings,
          reaches: effect?.reaches,
          gates: asking === 'enable' ? gates : [],
          alwaysAsking: asking === 'enable' ? alwaysAsking : [],
          takenBack,
          lead: asking === 'disable' ? disable.lead : null,
          kept: asking === 'disable' ? disable.kept : KEPT[asking],
        }
  const settle = (): void => {
    setHeld(asked)
    setAsking(null)
  }
  return { asking, asked, setAsking, settle, brings, quiet: disable.quiet }
}

/** The rows of the settings one plugin declared, read while its page is open; none while they are read. */
function useDeclared(declared: Declared, name: string) {
  const [settings, setSettings] = useState<DeclaredSettings | null>(null)
  useEffect(() => {
    const opened = declared(name)
    setSettings(opened)
    return opened.close
  }, [declared, name])
  const snapshot = useSyncExternalStore(
    settings?.subscribe ?? NO_SUBSCRIBE,
    settings?.getSnapshot ?? NOTHING_READ,
  )
  const keys =
    snapshot.kind === 'read'
      ? snapshot.holdings.flatMap(holding => holding.rows).map(row => row.key)
      : []
  return { keys, Row: settings?.Row }
}

const NO_SUBSCRIBE = () => () => undefined
const READING_DECLARED = { kind: 'reading' } as const
const NOTHING_READ = () => READING_DECLARED

const OFFICIAL_LINE = '官方：不能禁用或移除'

export type ReadingProps = Readonly<{
  kind: Kind
  facts?: ReactNode
  entry: PluginEntry
  view: PluginView
  declared: Declared
  go: Go
  data: KeptDataFace | undefined
  operator?: OperatorRowsFace | undefined
  onBack: () => void
  worn?: boolean | undefined
}>

export function PluginReading({
  kind,
  facts,
  worn,
  entry,
  view,
  declared,
  go,
  data,
  operator,
  onBack,
}: ReadingProps): JSX.Element {
  const { row, settings, asking: gates, action } = entry
  const own = useDeclared(declared, row.name)
  const nothingToSet = settings.length === 0 && own.keys.length === 0
  const kept = useKept(data, row.name)
  const [clearing, setClearing] = useState(false)
  const title = row.summary?.title ?? row.name
  const told = toldOf(entry)
  const effect = told.kind === 'told' ? told.effect : undefined
  const asks = useAsked(told, worn, !nothingToSet, entry)
  const { asking, asked, setAsking, settle, brings, quiet } = asks
  const publisher = entry.detail?.kind === 'read' ? entry.detail.asset.item?.publisher : undefined
  const troubled =
    row.enabled &&
    effect?.places.some(place => !['in effect', 'not known', 'waiting'].includes(place.standing))
  const pressed = action.kind === 'submitting' || action.kind === 'unknown' ? action.sent : null
  const busy = pressed !== null
  const heading = useRef<HTMLHeadingElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const askedFrom = useRef<HTMLElement | null>(null)
  const ask = (kind: Exclude<Asking, null>): void => {
    if (busy) return
    askedFrom.current = kind === 'remove' ? more.current : toggle.current
    setAsking(kind)
  }
  useEffect(() => heading.current?.focus(), [])
  return (
    <section className="plugin-view-reading" aria-label={title} onKeyDown={onEscape(onBack)}>
      <ReadingToolbar
        name={
          <>
            {kind.title}
            <span aria-hidden="true"> › </span>
            {title}
          </>
        }
        back={
          <IconButton label="回到列表" onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      >
        {row.origin === 'official' ? (
          <span className="plugin-view-standing">{OFFICIAL_LINE}</span>
        ) : (
          <>
            <EnabledSwitch
              toggle={toggle}
              title={title}
              checked={row.enabled}
              busy={pressed !== null && pressed.request.kind !== 'remove'}
              onChange={on => {
                if (busy) return
                if (!on && quiet) view.setEnabled(row.name, false)
                else if (!on) ask('disable')
                else if (told.kind === 'reading' || brings.length > 0) ask('enable')
                else view.setEnabled(row.name, true)
              }}
            />
            <MoreMenu
              trigger={more}
              busy={pressed?.request.kind === 'remove'}
              asking={row.enabled ? gates : []}
              allow={keys => view.allowGates(row.name, keys)}
              clear={() => setClearing(true)}
              remove={() => ask('remove')}
            />
          </>
        )}
      </ReadingToolbar>
      <ReadingDocument>
        <h2 ref={heading} className="plugin-view-title" tabIndex={-1} data-initial-focus="">
          {title}
        </h2>
        {row.summary !== null && (
          <p className="plugin-view-description">{row.summary.description}</p>
        )}
        <PublishedBy publisher={publisher} />
        <Reaches hosts={effect?.reaches} />
        {facts}
        {kind === PLUGIN_KIND && row.origin !== 'official' && (
          <OperatorSection
            face={operator}
            name={row.name}
            onChanged={() => view.openAsset(row.name)}
          />
        )}
        <ActionLine action={action} confirm={() => view.confirmAsset(row.name)} />
        {troubled === true && (
          <InlineNotice tone="caution" role="status">
            <p>有一处没有生效，原因写在那一样下面。别的照常。</p>
          </InlineNotice>
        )}
        <h3 className="plugin-view-section">
          {kind === PLUGIN_KIND ? '它带来了什么' : '它改的地方'}
        </h3>
        {kind === PLUGIN_KIND && (
          <p className="plugin-view-hint">
            一起生效，一起收回。要停一个工具，把它的权限设成「不允许」。
          </p>
        )}
        <Brought told={told} enabled={row.enabled} go={go} />
        {(kind === PLUGIN_KIND || !nothingToSet) && (
          <SettingsSection
            enabled={row.enabled}
            nothingToSet={nothingToSet}
            permissions={settings.filter(setting => setting.view.kind !== 'ordinary')}
            Row={view.Row}
            own={own}
            asking={gates.length}
          />
        )}
        <KeptSection amount={kept.amount} />
      </ReadingDocument>
      <ClearPanel
        open={clearing}
        onOpenChange={setClearing}
        title={title}
        name={row.name}
        amount={kept.amount}
        data={data}
        onCleared={kept.reread}
      />
      <AskingPanel
        open={asking !== null}
        asked={asked}
        title={title}
        returnFocus={() => askedFrom.current}
        close={settle}
        confirm={allowed => applyAsked(view, row.name, asking, allowed)}
      />
    </section>
  )
}

const onEscape =
  (leave: () => void) =>
  (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    leave()
  }

function EnabledSwitch({
  toggle,
  title,
  checked,
  busy,
  onChange,
}: Readonly<{
  toggle: RefObject<HTMLButtonElement | null>
  title: string
  checked: boolean
  busy: boolean
  onChange: (on: boolean) => void
}>): JSX.Element {
  const id = useId()
  return (
    <>
      <label htmlFor={id} className="plugin-view-standing">
        启用
      </label>
      <Switch
        id={id}
        ref={toggle}
        checked={checked}
        aria-label={`启用「${title}」`}
        aria-busy={busy}
        onCheckedChange={onChange}
      />
    </>
  )
}

function MoreMenu({
  trigger,
  busy,
  asking,
  allow,
  clear,
  remove,
}: Readonly<{
  trigger: RefObject<HTMLButtonElement | null>
  busy: boolean
  asking: PluginEntry['asking']
  allow: (keys: readonly string[]) => void
  clear: () => void
  remove: () => void
}>): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton ref={trigger} label="更多" aria-busy={busy}>
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {asking.length > 1 && (
          <DropdownMenuItem onSelect={() => allow(asking.map(gate => gate.key))}>
            把这 {asking.length} 项改成自动
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={clear}>删掉它存的东西…</DropdownMenuItem>
        <DropdownMenuItem onSelect={remove}>移除整份…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ActionLine({
  action,
  confirm,
}: Readonly<{ action: PluginEntry['action']; confirm: () => void }>): JSX.Element | null {
  if (action.kind === 'refused') return <NoticeLine notice={action.notice} />
  if (action.kind !== 'unknown') return null
  const again = action.confirming ? undefined : { label: '再确认一次', onClick: confirm }
  return <NoticeLine notice={action.notice} action={again} />
}

function SettingsSection({
  enabled,
  nothingToSet,
  permissions,
  Row,
  own,
  asking,
}: Readonly<{
  enabled: boolean
  nothingToSet: boolean
  permissions: PluginEntry['settings']
  Row: PluginView['Row']
  own: ReturnType<typeof useDeclared>
  asking: number
}>): JSX.Element {
  const OwnRow = own.Row
  return (
    <>
      <h3 className="plugin-view-section">设置与权限</h3>
      {!enabled ? (
        <p className="plugin-view-hint">启用之后，它的设置与权限才生效，也在这里改。</p>
      ) : nothingToSet ? (
        <p className="plugin-view-hint">它带来的东西都没有要设的。</p>
      ) : (
        <>
          {asking > 1 && (
            <p className="plugin-view-hint">
              有 {asking} 项每次先问你，可以不问：在「更多」里选「把这 {asking} 项改成自动」。
            </p>
          )}
          <ul className="plugin-view-settings">
            {permissions.map(setting => (
              <Row key={setting.key} rowKey={setting.key} />
            ))}
            {OwnRow !== undefined && own.keys.map(key => <OwnRow key={key} rowKey={key} />)}
          </ul>
        </>
      )}
    </>
  )
}

function Brought({
  told,
  enabled,
  go,
}: Readonly<{ told: Told; enabled: boolean; go: Go }>): JSX.Element {
  if (told.kind === 'reading') return <LoadingState label="正在读取它带来的东西……" />
  const { effect } = told
  if (effect === undefined) return <p className="plugin-view-hint">这一次说不出它带来了什么。</p>
  return (
    <>
      {effect.givesCompleteness === 'partial' && (
        <div className="plugin-view-partial">
          <PartialNotice what="它带来的" />
        </div>
      )}
      {groupsOf(effect).map(({ title, lines }) => (
        <section key={title} className="plugin-view-group" aria-label={title}>
          <h4 className="plugin-view-group-title">
            {title} <span className="plugin-view-group-count">{lines.length}</span>
          </h4>
          <ul className="plugin-view-members">
            {lines.map(line => (
              <Brings key={line.key} line={line} enabled={enabled} go={go} />
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

function Brings({
  line: { name, opens, says = '', member },
  enabled,
  go,
}: Readonly<{ line: Line; enabled: boolean; go: Go }>): JSX.Element {
  const troubled = enabled && member !== undefined && member.standing !== 'in effect'
  return (
    <li className="plugin-view-member" data-wide={troubled || says !== '' ? '' : undefined}>
      {opens === undefined ? (
        <span className="plugin-view-member-name">{name}</span>
      ) : (
        <Button
          variant="link"
          className="plugin-view-member-name"
          onClick={() => go(opens.category, opens.name)}
        >
          {name}
        </Button>
      )}
      {says !== '' && (
        <span className="plugin-view-member-says" title={says}>
          {firstSentence(says)}
        </span>
      )}
      {troubled && <Trouble member={member} go={go} />}
    </li>
  )
}

/** Why a member is not in effect; while the plugin is disabled none is, and that is not written on each. */
function Trouble({ member, go }: Readonly<{ member: PlacedMember; go: Go }>): JSX.Element {
  const rival = rivalIn(member.says)
  const cause = causeOf(member.says)
  return (
    <div className="plugin-view-member-trouble" title={unshownWords(member)}>
      {member.standing === 'not known' ? null : (
        <>
          <StatusPill tone={member.standing === 'waiting' ? 'neutral' : 'caution'}>
            {standingOf(member.standing)}
          </StatusPill>{' '}
        </>
      )}
      {standingWords(member.says)}
      {rival !== undefined && (
        <IconButton label={`去插件「${rival}」`} onClick={() => go(PLUGIN_CATEGORY, rival)}>
          <OpenIcon aria-hidden="true" />
        </IconButton>
      )}
      {cause !== undefined && (
        <Disclosure label="详情">
          <code className="plugin-view-cause">{cause}</code>
        </Disclosure>
      )}
    </div>
  )
}

/** What enabling, disabling or removing would bring or take back, asked before it is done; while it closes, what it last asked. */
function AskingPanel({
  open,
  asked,
  title,
  returnFocus,
  close,
  confirm,
}: Readonly<{
  open: boolean
  asked: Asked | null
  title: string
  returnFocus: () => HTMLElement | null
  close: () => void
  confirm: (allowed: readonly string[]) => void
}>): JSX.Element | null {
  const [unasked, setUnasked] = useState(true)
  useEffect(() => {
    if (open) setUnasked(true)
  }, [open])
  if (asked === null) return null
  const {
    kind: asking,
    reading,
    brings,
    reaches,
    gates,
    alwaysAsking,
    takenBack,
    lead,
    kept,
  } = asked
  return (
    <ImpactPanel
      open={open}
      onOpenChange={next => {
        if (!next) close()
      }}
      title={
        asking === 'enable'
          ? `启用「${title}」会装上会运行的代码`
          : asking === 'remove'
            ? `移除「${title}」`
            : `禁用「${title}」会一起收回这些`
      }
      affected={
        reading ? (
          <LoadingState
            label={asking === 'enable' ? '正在读取它会装上什么……' : '正在读取会收回什么……'}
          />
        ) : asking === 'enable' ? (
          <>
            <CodeList places={brings} />
            <Reaches hosts={reaches} />
          </>
        ) : (
          <>
            {lead !== null && <p>{lead}</p>}
            <TakenBackList lines={takenBack} />
          </>
        )
      }
      kept={kept}
      confirmLabel={
        asking === 'enable' ? '启用整份' : asking === 'remove' ? '移除整份' : '禁用整份'
      }
      cancelLabel={asking === 'enable' ? '不启用' : asking === 'remove' ? '不移除' : '不禁用'}
      tone={asking === 'remove' ? 'danger' : 'default'}
      confirmDisabled={reading}
      returnFocus={returnFocus}
      onConfirm={() => {
        confirm(unasked ? gates.map(gate => gate.key) : [])
        close()
      }}
    >
      {gates.length > 0 && <Unasked gates={gates} checked={unasked} change={setUnasked} />}
      {alwaysAsking.length > 0 && <AlwaysAsked gates={alwaysAsking} />}
    </ImpactPanel>
  )
}

/** The one place a person says yes to every gate at once; left unchecked, each asks before each call. */
function Unasked({
  gates,
  checked,
  change,
}: Readonly<{
  gates: PluginEntry['asking']
  checked: boolean
  change: (checked: boolean) => void
}>): JSX.Element {
  return (
    <section className="omne-impact-section">
      <Label>
        <Checkbox checked={checked} onCheckedChange={next => change(next === true)} />
        让它直接用这些，不逐次问我
      </Label>
      <ul className="plugin-view-taken-back" aria-label="直接用">
        {gates.map(gate => (
          <li key={gate.key}>{gate.title}</li>
        ))}
      </ul>
    </section>
  )
}

function AlwaysAsked({ gates }: Readonly<{ gates: PluginEntry['alwaysAsking'] }>): JSX.Element {
  return (
    <section className="omne-impact-section">
      <p>这几项每次都会先问你</p>
      <ul className="plugin-view-taken-back" aria-label="每次都问">
        {gates.map(gate => (
          <li key={gate.key}>{gate.title}</li>
        ))}
      </ul>
    </section>
  )
}

const KEPT = {
  enable: undefined,
  remove: '不会保留：它的设置与权限随之退出；移除不能撤销。',
} as const

function TakenBackList({ lines }: Readonly<{ lines: readonly TakenBack[] | null }>): JSX.Element {
  if (lines === null) return <p>这一次说不出会收回什么。</p>
  if (lines.length === 0) return <p>没有要收回的。</p>
  const own = lines.filter(line => line.of === null)
  const others = lines.filter(line => line.of !== null)
  const lineKey = (line: TakenBack): string =>
    `${line.of ?? ''}\n${line.point}\n${line.key}\n${line.id ?? ''}`
  return (
    <>
      {own.length > 0 && (
        <ul className="plugin-view-taken-back" aria-label="收回">
          {own.map(line => (
            <li key={lineKey(line)}>{memberName(line)}</li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="plugin-view-taken-back" aria-label="别的插件">
          {others.map(line => (
            <li key={lineKey(line)}>
              插件「{line.of}」的{memberName(line)}
              {line.says === BACK_IN_EFFECT
                ? '重新生效'
                : line.says === ITEM_WAITS
                  ? `等着：它的点随这一份一起走，只有这一项等着，插件「${line.of}」别的部分照常生效；点回来后再放上`
                  : `等着：它的点随这一份一起走，插件「${line.of}」整份都等着；点回来后再放上`}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
