import type { TenantId } from '@omne-harness/public-contract'
import {
  EmptyState,
  GlideMenu,
  ListReadingRow,
  LoadingState,
  StatusPill,
  useSettleCue,
  NoticeLine,
  ResourceIcon,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react'
import type {
  AssetEntry,
  CategoryGovernance,
  CategorySnapshot,
  GovernanceModel,
} from '../model/governance.ts'
import type { HoldingClaims } from '../model/holding-claims.ts'
import { lacksKey } from '../model/missing-key.ts'
import type { AssetRef } from '../model/trail.ts'
import { assetsCategory, assetsItem, assetsList } from '../parts.ts'
import { AssetPage } from './asset-page.tsx'
import { BroughtPage, bringerOf } from './brought-page.tsx'
import { CategoryHead, type CreateFormSlot } from './category-head.tsx'

export type Extras = Readonly<{
  label: (category: string) => string
  categorySlot: (category: string) => ReactNode
  holdingSlot: (category: string, name: string) => ReactNode
  claims: HoldingClaims
  open: (category: string, name: string) => void
  createForm: CreateFormSlot
}>

export type CategoryNav = Readonly<{
  /** The asset of this category to open: its page is opened once it is listed, again for each new `seq`. */
  point: Readonly<{ name: string; seq: number }> | undefined
  before(name: string): AssetRef | undefined
  follow(from: string, to: AssetRef): void
  /** True when the trail takes the page of `from` back to the one before it. */
  back(from: string): boolean
  missing(name: string): void
}>

export const NO_NAV: CategoryNav = {
  point: undefined,
  before: () => undefined,
  follow: () => undefined,
  back: () => false,
  missing: () => undefined,
}

type CategoryPageProps = Readonly<{
  governance: GovernanceModel
  tenant: TenantId
  category: string
  extras: Extras
  nav?: CategoryNav
}>

function useView(governance: GovernanceModel, tenant: TenantId, category: string) {
  const [view, setView] = useState<CategoryGovernance | null>(null)
  useEffect(() => {
    const opened = governance.open(tenant, category)
    setView(opened)
    return opened.close
  }, [governance, tenant, category])
  return view
}

/** The generic page of one category: everything comes through the governance port. */
export function CategoryPage({
  governance,
  tenant,
  category,
  extras,
  nav = NO_NAV,
}: CategoryPageProps) {
  const view = useView(governance, tenant, category)
  return view === null ? null : (
    <CategoryBody view={view} category={category} extras={extras} nav={nav} />
  )
}

/** The head above a page a category brings itself, named as its tab: the same as on the generic page. */
export function CategoryPageHead({
  governance,
  tenant,
  category,
  extras,
  label,
}: CategoryPageProps & Readonly<{ label: string }>) {
  const view = useView(governance, tenant, category)
  return view === null ? null : (
    <CategoryHead view={view} category={category} label={label} createForm={extras.createForm} />
  )
}

type Shown = Readonly<{ view: CategoryGovernance; category: string; extras: Extras }>

const LIST_PARTIAL = {
  kind: 'unavailable',
  text: '有的来源暂时读不到，列表可能不全。',
} as const

function CategoryBody({
  view,
  category,
  extras,
  nav,
}: Shown & Readonly<{ nav: CategoryNav }>): JSX.Element {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const claimLines = useSyncExternalStore(extras.claims.subscribe, () => extras.claims.of(category))
  const claimed = claimLines === '' ? [] : claimLines.split('\n')
  const [shown, setShown] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const returnTo = useRef<Readonly<{ name: string }> | Readonly<{ at: number }> | null>(null)
  const shownAt = useRef(0)
  const entries =
    snapshot.kind === 'read' && snapshot.assets.kind === 'read' ? snapshot.assets.entries : null
  const entry = shown === null ? undefined : entries?.find(each => each.row.name === shown)
  if (entry !== undefined && entries !== null) shownAt.current = entries.indexOf(entry)
  // An asset that left the list (removed here or elsewhere) takes its page with it; focus waits where it was.
  useEffect(() => {
    if (shown === null || entries === null || entry !== undefined) return
    view.closeAsset(shown)
    returnTo.current = { at: shownAt.current }
    setShown(null)
  }, [view, shown, entries, entry])
  useEffect(() => {
    const target = returnTo.current
    if (shown !== null || target === null) return
    returnTo.current = null
    focusAfter(list.current, target)
  }, [shown])
  const [absent, setAbsent] = useState<string | null>(null)
  const enter = (name: string): void => {
    const brought = entries?.find(each => each.row.name === name)?.row.from !== undefined
    if (!brought) view.openAsset(name)
    view.dismissCreate()
    setAbsent(null)
    setShown(name)
  }
  const opened = useRef<number | undefined>(undefined)
  const { point } = nav
  useEffect(() => {
    if (point === undefined || point.seq === opened.current || entries === null) return
    opened.current = point.seq
    if (!entries.some(each => each.row.name === point.name)) {
      if (shown !== null) close(shown)
      setShown(null)
      setAbsent(point.name)
      nav.missing(point.name)
      return
    }
    if (shown !== null && shown !== point.name) close(shown)
    enter(point.name)
  })
  const close = (name: string): void => {
    if (entries?.find(each => each.row.name === name)?.row.from === undefined) view.closeAsset(name)
  }
  const leave = (): void => {
    if (shown === null) return
    close(shown)
    if (!nav.back(shown)) returnTo.current = { name: shown }
    setShown(null)
  }
  const prev = shown === null ? undefined : nav.before(shown)
  return (
    <div className="assets-category" {...assetsCategory.props}>
      <div ref={list} className="assets-category-list" hidden={entry !== undefined}>
        <CategoryHead
          view={view}
          category={category}
          label={extras.label(category)}
          createForm={extras.createForm}
        />
        <div className="assets-category-slot">{extras.categorySlot(category)}</div>
        {absent !== null && (
          <NoticeLine
            notice={{
              kind: 'unavailable',
              text: `「${absent}」不在这个租户的${extras.label(category)}里。`,
            }}
          />
        )}
        <AssetList
          snapshot={snapshot}
          creatable={snapshot.kind === 'read' && snapshot.creation?.kind !== 'none'}
          view={view}
          category={category}
          extras={extras}
          enter={enter}
        />
      </div>
      {entry !== undefined && entry.row.from !== undefined && (
        <BroughtPage
          entry={entry}
          from={bringerOf(entry.row.from, extras.label)}
          label={extras.label(category)}
          open={extras.open}
          onBack={leave}
        />
      )}
      {entry !== undefined && entry.row.from === undefined && (
        <AssetPage
          entry={entry}
          view={view}
          label={extras.label(category)}
          holding={extras.holdingSlot(category, entry.row.name)}
          claimed={claimed}
          onBack={leave}
          onFollow={(to, name) => nav.follow(entry.row.name, { category: to, name })}
          {...(prev === undefined ? {} : { before: prev.name })}
        />
      )}
    </div>
  )
}

function focusAfter(
  list: HTMLElement | null,
  target: Readonly<{ name: string }> | Readonly<{ at: number }>,
): void {
  const rows = [...(list?.querySelectorAll<HTMLElement>('[data-asset-row]') ?? [])]
  const row =
    'name' in target
      ? rows.find(each => each.dataset['assetRow'] === target.name)
      : (rows[target.at] ?? rows.at(-1))
  const fallback =
    list?.querySelector<HTMLElement>('[aria-expanded]') ??
    list?.querySelector<HTMLElement>('.assets-category-title')
  ;(row ?? fallback)?.focus()
}

type Listing = Shown & { readonly enter: (name: string) => void }

function AssetList({
  snapshot,
  creatable,
  ...shown
}: Listing & { readonly snapshot: CategorySnapshot; readonly creatable: boolean }) {
  const retry = { label: '重试', onClick: shown.view.read }
  if (snapshot.kind === 'unreadable') return <NoticeLine notice={snapshot.notice} action={retry} />
  const assets = snapshot.kind === 'read' ? snapshot.assets : null
  if (assets === null || assets.kind === 'reading')
    return <LoadingState label="正在读取这一类的资产……" />
  if (assets.kind === 'unreadable') return <NoticeLine notice={assets.notice} action={retry} />
  return (
    <>
      {(snapshot.kind === 'read' && snapshot.partial) || assets.partial ? (
        <NoticeLine notice={LIST_PARTIAL} />
      ) : null}
      {assets.entries.length === 0 ? (
        <EmptyState
          icon={ResourceIcon}
          title="这一类的资产会列在这里。"
          {...(creatable && { hint: '按「新建」加第一份。' })}
        />
      ) : (
        <GlideMenu>
          <ul
            className="assets-list"
            aria-label={`${shown.extras.label(shown.category)}的资产`}
            {...assetsList.props}
          >
            {assets.entries.map(entry => (
              <AssetItem
                key={entry.row.name}
                entry={entry}
                enter={shown.enter}
                label={shown.extras.label}
              />
            ))}
          </ul>
        </GlideMenu>
      )}
    </>
  )
}

/** One row: the title and its line, the facts worth seeing before going in; the whole row goes in. */
function AssetItem({
  entry,
  enter,
  label,
}: {
  readonly entry: AssetEntry
  readonly enter: (name: string) => void
  readonly label: (category: string) => string
}) {
  const { row } = entry
  const from = row.from === undefined ? undefined : bringerOf(row.from, label)
  const marks = row.enabled ? [] : ['已禁用']
  const missing = lacksKey(entry.settings)
  const item = useRef<HTMLLIElement>(null)
  useSettleCue(item, `${row.version}\n${row.enabled}\n${row.holding}\n${missing}`)
  return (
    <li ref={item} className="assets-item" aria-label={row.name} {...assetsItem.props}>
      <ListReadingRow
        data-asset-row={row.name}
        title={row.summary?.title ?? row.name}
        {...(from !== undefined && { facts: `来自 ${from.title}「${from.name}」` })}
        {...(row.from === undefined &&
          row.summary !== null &&
          row.summary.description !== '' && { facts: row.summary.description })}
        {...((marks.length > 0 || missing) && {
          time: (
            <span className="assets-item-marks">
              {marks.map(mark => (
                <StatusPill key={mark} tone="neutral">
                  {mark}
                </StatusPill>
              ))}
              {missing && <StatusPill tone="caution">还没填密钥</StatusPill>}
            </span>
          ),
        })}
        onSelect={() => enter(row.name)}
      />
    </li>
  )
}
