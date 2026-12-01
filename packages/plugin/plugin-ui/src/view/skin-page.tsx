import {
  Disclosure,
  EmptyState,
  InlineNotice,
  ListReadingRow,
  LoadingState,
  RadioGroup,
  RadioGroupItem,
  ResourceIcon,
  StatusPill,
} from '@omne-harness/ui-kit'
import type { Absent } from '@omne-harness/plugin-protocol'
import { ACTION_TOKENS, RESERVED_TOKENS, type DrawnAt } from '@omne-harness/shell-contract'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
} from 'react'
import type { SkinNow, Wear, WearView } from '../looks.ts'
import type { LookChoice } from '../wear.ts'
import type { KeptDataFace } from './kept-data.ts'
import { PluginReading, type Declared, type Kind } from './plugin-page.tsx'
import type { PluginEntry, PluginGovernance, PluginView } from './plugin-port.ts'
import { nearReserved, pagePaint, type Near, type Paint } from './skin-colours.ts'

export const SKIN_CATEGORY = 'skin'

export const SKIN_TITLE = '皮肤'

const SKIN_KIND: Kind = { category: SKIN_CATEGORY, title: SKIN_TITLE }

const BUILTIN = 'builtin'
const NAMED = 'skin:'

const valueOf = (choice: LookChoice): string =>
  choice.kind === 'named' ? `${NAMED}${choice.name}` : choice.kind === 'builtin' ? BUILTIN : ''

const choiceOf = (value: string): LookChoice =>
  value.startsWith(NAMED) ? { kind: 'named', name: value.slice(NAMED.length) } : { kind: 'builtin' }

export const HELD_WHAT = '连着两次让应用起不来，已经停掉'
export const HELD_HOW = '换一版，或者禁用再启用，就再试一次'

const LACK_KIND: Readonly<Record<Absent['kind'], string>> = {
  reference: '部位',
  point: '拓展点',
  port: '口',
}

const NOT_A_TOKEN = /(--[a-z0-9-]+) is not a token of the interface/u

/** Why a skin did not load, in one sentence a person reads; the words of the shell stay in its details. */
function failedWords(reason: string | undefined): string {
  const token = reason === undefined ? null : NOT_A_TOKEN.exec(reason)
  return token === null
    ? '没装上，整套没有生效。原因写在它的详情里。'
    : `它改的颜色名 ${token[1]} 应用不认，整套没有生效。`
}

const waitingWords = (lacks: readonly Absent[] | undefined): string =>
  lacks === undefined || lacks.length === 0
    ? '在等它要的东西出现，出现了自己装上。'
    : `在等${lacks.map(lack => `${LACK_KIND[lack.kind]} ${lack.name}`).join('、')} 出现（由别的插件带来），出现了自己装上。`

const placeOf = ({ point, key }: DrawnAt): string => (key === 'figure' ? '形' : `${point} ${key}`)

const fellWords = (fell: readonly DrawnAt[]): string =>
  `${fell.map(placeOf).join('、')}没有生效：画法出错，那里画的是自带的。`

/** What a row says of a skin that is not simply up: one sentence; nothing for one that is up. */
export function stateWords(now: SkinNow, chosen: boolean): string {
  switch (now.state) {
    case 'loaded':
      return now.fell === undefined ? '' : fellWords(now.fell)
    case 'loading':
      return chosen ? '已选，正在装，装上就换。' : '正在装。'
    case 'failed':
      return failedWords(now.reason)
    case 'waiting':
      return waitingWords(now.lacks)
    case 'held':
      return `${HELD_WHAT}。`
  }
}

const usable = ({ state }: SkinNow): boolean => state === 'loaded' || state === 'loading'

const NEAR_WHAT = { waiting: '「等你」的琥珀', failure: '失败的红' } as const
const TOKEN_WHAT: Readonly<Record<string, string>> = Object.fromEntries(
  ACTION_TOKENS.map((token, at) => [token, ['动作色', '焦点色'][at] ?? token]),
)
const SCHEME_WHAT = { light: '浅色', dark: '深色' } as const

const hexOf = ({ r, g, b }: Near['colour']): string =>
  `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`

const nearLine = (near: Near): string =>
  `${SCHEME_WHAT[near.scheme]}下 ${near.part} 的${TOKEN_WHAT[near.token]} ${hexOf(near.colour)} 离${NEAR_WHAT[RESERVED_TOKENS[near.reserved]]} ${hexOf(near.against)} 太近：${near.apart.hue === null ? '' : `色相差 ${Math.round(near.apart.hue)}°，`}OKLab ΔE ${near.apart.distance.toFixed(3)}`

const nearPill = (nears: readonly Near[]): string =>
  nears.some(near => RESERVED_TOKENS[near.reserved] === 'waiting')
    ? '颜色像「等你」的琥珀'
    : '颜色像失败的红'

const NO_VIEW = (): WearView | undefined => undefined
const NO_WATCH = () => () => undefined

function useWearView(wear: Wear | undefined): WearView | undefined {
  return useSyncExternalStore(wear?.watch ?? NO_WATCH, wear?.view ?? NO_VIEW)
}

type SkinPageProps = Readonly<{
  governance: PluginGovernance
  tenant: string
  pointAt: string | undefined
  go: (category: string, name: string) => void
  data?: KeptDataFace | undefined
  wear: Wear | undefined
  paint?: Paint | undefined
}>

/** The page of the skins: one list, where a person wears one and opens any of them. */
export function SkinPage({ governance, tenant, ...rest }: SkinPageProps): JSX.Element | null {
  const [view, setView] = useState<PluginView | null>(null)
  useEffect(() => {
    const opened = governance.open(tenant, SKIN_CATEGORY)
    setView(opened)
    return opened.close
  }, [governance, tenant])
  const declared = useCallback(
    (name: string) => governance.openIndependent(tenant, `${SKIN_CATEGORY}:${name}`),
    [governance, tenant],
  )
  if (view === null) return null
  return <SkinBody view={view} declared={declared} {...rest} />
}

type BodyProps = Omit<SkinPageProps, 'governance' | 'tenant'> &
  Readonly<{ view: PluginView; declared: Declared }>

function SkinBody({ view, declared, pointAt, go, data, wear, paint }: BodyProps): JSX.Element {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const worn = useWearView(wear)
  const [shown, setShown] = useState<string | null>(pointAt ?? null)
  const list = useRef<HTMLUListElement>(null)
  const returnTo = useRef<string | null>(null)
  const painting = useMemo(() => paint ?? pagePaint(document), [paint])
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
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-plugin-row]') ?? []
    for (const row of rows) if (row.dataset['pluginRow'] === name) row.focus()
  }, [shown])
  const nowOf = useMemo(() => new Map(worn?.skins.map(each => [each.name, each])), [worn])
  const nears = useMemo(
    () => new Map(worn?.skins.map(each => [each.name, nearReserved(each.tokens, painting)])),
    [worn, painting],
  )
  const listed = snapshot.kind === 'read' ? snapshot.assets : snapshot
  if (listed.kind === 'reading') return <LoadingState label={`正在读取${SKIN_TITLE}……`} />
  if (listed.kind === 'unreadable')
    return (
      <InlineNotice tone="caution" role="alert" action={{ label: '重试', onClick: view.read }}>
        <p>{listed.notice.text}</p>
      </InlineNotice>
    )
  const entry = shown === null ? undefined : listed.entries.find(each => each.row.name === shown)
  const leave = (): void => {
    returnTo.current = shown
    setShown(null)
  }
  const held = listed.entries.filter(each => nowOf.get(each.row.name)?.state === 'held')
  return (
    <>
      <div hidden={entry !== undefined}>
        {held.length > 0 && (
          <InlineNotice tone="caution" role="status">
            <p>{`这几套${HELD_WHAT}：${held.map(titleOf).join('、')}。${HELD_HOW}。`}</p>
          </InlineNotice>
        )}
        {listed.entries.length === 0 && nowOf.size === 0 ? (
          <EmptyState
            icon={ResourceIcon}
            title="装上的皮肤会列在这里。"
            hint="按「新建」上传一套皮肤的目录。"
          />
        ) : (
          <SkinList
            entries={listed.entries}
            worn={worn}
            nowOf={nowOf}
            nears={nears}
            wear={wear}
            list={list}
            open={setShown}
          />
        )}
      </div>
      {entry !== undefined && (
        <PluginReading
          key={entry.row.name}
          kind={SKIN_KIND}
          worn={worn === undefined ? undefined : worn.worn === entry.row.name}
          facts={
            <SkinFacts
              now={nowOf.get(entry.row.name)}
              worn={worn}
              nears={nears.get(entry.row.name) ?? []}
            />
          }
          entry={entry}
          view={view}
          declared={declared}
          go={go}
          data={data}
          onBack={leave}
        />
      )}
    </>
  )
}

const titleOf = ({ row }: PluginEntry): string => row.summary?.title ?? row.name

/** Each skin once: those held as assets, and those the loader lists from elsewhere, such as a directory under work. */
const rowsOf = (
  entries: readonly PluginEntry[],
  nowOf: ReadonlyMap<string, SkinNow>,
): readonly Readonly<{ name: string; entry: PluginEntry | undefined }>[] => {
  const held = new Map(entries.map(entry => [entry.row.name, entry]))
  const names = [...new Set([...held.keys(), ...nowOf.keys()])]
  return names.map(name => ({ name, entry: held.get(name) }))
}

type ListProps = Readonly<{
  entries: readonly PluginEntry[]
  worn: WearView | undefined
  nowOf: ReadonlyMap<string, SkinNow>
  nears: ReadonlyMap<string, readonly Near[]>
  wear: Wear | undefined
  list: React.RefObject<HTMLUListElement | null>
  open: (name: string) => void
}>

function SkinList({ entries, worn, nowOf, nears, wear, list, open }: ListProps): JSX.Element {
  const choice = worn?.choice ?? { kind: 'none' }
  const chosen = (name: string): boolean => choice.kind === 'named' && choice.name === name
  const builtIn = useId()
  const rows = (
    <ul ref={list} className="plugin-skin-list" aria-label={SKIN_TITLE}>
      {wear !== undefined && (
        <li className="plugin-skin">
          <RadioGroupItem id={builtIn} value={BUILTIN} aria-label="自带的样子" />
          <label htmlFor={builtIn} className="list-reading-row">
            <span className="list-reading-row-mark" aria-hidden="true" />
            <span className="list-reading-row-body">
              <span className="list-reading-row-title">自带的样子</span>
            </span>
            {worn?.worn === undefined && (
              <span className="list-reading-row-time">
                <StatusPill tone="neutral">在用</StatusPill>
              </span>
            )}
          </label>
        </li>
      )}
      {rowsOf(entries, nowOf).map(({ name, entry }) => {
        const row = entry?.row
        const title = entry === undefined ? name : titleOf(entry)
        const now = nowOf.get(name)
        const near = nears.get(name) ?? []
        const words = now === undefined ? '' : stateWords(now, chosen(name))
        const facts = words === '' ? (row?.summary?.description ?? '') : words
        const marks = [
          worn?.worn === name && <StatusPill tone="neutral">在用</StatusPill>,
          row?.enabled === false && <StatusPill tone="neutral">已禁用</StatusPill>,
          near.length > 0 && <StatusPill tone="caution">{nearPill(near)}</StatusPill>,
        ].filter(mark => mark !== false)
        return (
          <li key={name} className="plugin-skin">
            {wear !== undefined && (
              <RadioGroupItem
                value={`${NAMED}${name}`}
                aria-label={title}
                disabled={now === undefined || !usable(now)}
              />
            )}
            {entry === undefined ? (
              <span className="plugin-skin-plain">
                <span>{title}</span>
                <span className="plugin-skins-hint">{facts}</span>
                {marks.length > 0 && <span className="plugin-skin-marks">{marks}</span>}
              </span>
            ) : (
              <ListReadingRow
                data-plugin-row={name}
                data-asset-row={name}
                title={title}
                facts={facts}
                {...(marks.length > 0 && {
                  time: <span className="plugin-skin-marks">{marks}</span>,
                })}
                onSelect={() => open(name)}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
  if (wear === undefined) return rows
  return (
    <>
      <p className="plugin-skins-hint">
        {choice.kind === 'none' ? '选一套，整个界面一起换。' : '点另一套，整个界面一起换。'}
        选择记在这台设备上。
      </p>
      <RadioGroup
        aria-label="在用的皮肤"
        value={valueOf(choice)}
        onValueChange={value => wear.choose(choiceOf(value))}
      >
        {rows}
      </RadioGroup>
    </>
  )
}

function SkinFacts({
  now,
  worn,
  nears,
}: Readonly<{
  now: SkinNow | undefined
  worn: WearView | undefined
  nears: readonly Near[]
}>): JSX.Element | null {
  if (now === undefined) return null
  const wearing = worn?.worn === now.name
  const words = stateWords(now, worn?.choice.kind === 'named' && worn.choice.name === now.name)
  return (
    <>
      <p className="plugin-view-description">
        {wearing ? '正穿着这一套。' : now.state === 'loaded' ? '装上了，没在穿。' : words}
        {wearing && words !== '' ? words : ''}
      </p>
      {now.state === 'failed' && now.reason !== undefined && (
        <Disclosure label="装载器的原话">
          <code className="plugin-view-cause">{now.reason}</code>
        </Disclosure>
      )}
      {nears.length > 0 && (
        <InlineNotice tone="caution" role="status">
          <p>
            它的颜色和应用留作专门含义的颜色分不开：琥珀只说「等你回答」，红只说失败。应用不替它改，穿上之后这些地方会被读错。
          </p>
          <ul className="plugin-skin-nears">
            {nears.map(near => (
              <li key={`${near.part}\n${near.token}\n${near.reserved}\n${near.scheme}`}>
                {nearLine(near)}
              </li>
            ))}
          </ul>
        </InlineNotice>
      )}
    </>
  )
}
