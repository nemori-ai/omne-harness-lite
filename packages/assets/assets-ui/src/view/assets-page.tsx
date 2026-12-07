import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { AttachedEntry, AttachedLayout } from '@omne-harness/shell-contract'
import {
  EmptyState,
  LoadingState,
  BackIcon,
  IconButton,
  PageColumn,
  PageHeader,
  RailPane,
  ReadingToolbar,
  NoticeLine,
  ResourceIcon,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import type { CategoriesRead, CategoryNames } from '../model/category-names.ts'
import type { GovernanceModel } from '../model/governance.ts'
import { NO_CLAIMS, type HoldingClaims } from '../model/holding-claims.ts'
import { assetsPage, assetsPanel, assetsTabs, assetsTabsTab } from '../parts.ts'
import type { CreateFormSlot } from './category-head.tsx'
import { NO_TRAIL, before, stepTrail, type Trail, type TrailEvent } from '../model/trail.ts'
import { CategoryPage, CategoryPageHead, type CategoryNav, type Extras } from './category-page.tsx'

export type AssetsPageProps = Readonly<{
  governance: GovernanceModel
  tenant: string
  categoryNames?: CategoryNames
  categorySlot?: (category: string) => ReactNode
  createFormSlot?: CreateFormSlot
  holdingSlot?: (category: string, name: string) => ReactNode
  /** The settings items the items of `assets.holding` claim; none without it. */
  claims?: HoldingClaims
  pages?: (layout: AttachedLayout, asset?: string) => ReactNode
  /** Goes to one asset of a category, where it is changed: the plugin that brought another. */
  open?: (category: string, name: string) => void
  /** A category or category:name; pointRequest identifies each explicit navigation, including the same target. */
  pointAt?: string
  pointRequest?: object
}>

const nothing = (): null => null
const nowhere = (): void => undefined
const genericForm: CreateFormSlot = (_category, generic) => generic
const noPages = (layout: AttachedLayout): ReactNode => layout([])

type Categories = Readonly<{ kind: 'reading' }> | CategoriesRead

const READING: Categories = { kind: 'reading' }
const NONE: Categories = { kind: 'read', names: new Map() }

function useCategories(
  source: CategoryNames | undefined,
  tenant: TenantId | undefined,
): [Categories, () => void] {
  const [held, setHeld] = useState<Readonly<{ tenant?: TenantId; read: Categories }>>({
    read: source === undefined ? NONE : READING,
  })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (source === undefined || tenant === undefined) {
      setHeld({ ...(tenant !== undefined && { tenant }), read: NONE })
      return
    }
    // Every read takes a turn; only the answer of the last turn is shown.
    let turn = 0
    const read = (): void => {
      const mine = ++turn
      void source.read(tenant).then(found => {
        if (mine === turn) setHeld({ tenant, read: found })
      })
    }
    setHeld({ tenant, read: READING })
    read()
    const stop = source.changed?.(read)
    return () => {
      turn = -1
      stop?.()
    }
  }, [source, tenant, round])
  const categories = source === undefined ? NONE : held.tenant === tenant ? held.read : READING
  return [categories, () => setRound(count => count + 1)]
}

/** The page keeps the tenant's settings read while it is open, so changing tabs does not read again. */
function useTenantHold(governance: GovernanceModel, tenant: TenantId | undefined): void {
  useEffect(() => {
    if (tenant === undefined) return
    return governance.openAll(tenant).close
  }, [governance, tenant])
}

export function AssetsPage(props: AssetsPageProps): JSX.Element {
  const tenant = useMemo(() => readTenantText(props.tenant), [props.tenant])
  const [categories, retry] = useCategories(props.categoryNames, tenant)
  useTenantHold(props.governance, tenant)
  if (tenant === undefined)
    return (
      <PageColumn className="assets-page" {...assetsPage.props}>
        <PageHeader title="资产" />
        <NoticeLine
          notice={{ kind: 'refused', text: '认不出现在登录的是谁，资产页打不开。重新登录再试。' }}
        />
      </PageColumn>
    )
  const names = categories.kind === 'read' ? categories.names : NONE_NAMES
  const extras: Extras = {
    label: category => names.get(category) ?? category,
    categorySlot: props.categorySlot ?? nothing,
    holdingSlot: props.holdingSlot ?? nothing,
    claims: props.claims ?? NO_CLAIMS,
    open: props.open ?? nowhere,
    createForm: props.createFormSlot ?? genericForm,
  }
  const generic = (category: string, nav: CategoryNav) => (
    <CategoryPage
      key={category}
      governance={props.governance}
      tenant={tenant}
      category={category}
      extras={extras}
      nav={nav}
    />
  )
  const head = (category: string, label: string) => (
    <CategoryPageHead
      governance={props.governance}
      tenant={tenant}
      category={category}
      extras={extras}
      label={label}
    />
  )
  return (
    <PageColumn className="assets-page" {...assetsPage.props}>
      <PageHeader title="资产" />
      {categories.kind === 'failed' && (
        <NoticeLine notice={categories.notice} action={{ label: '重试', onClick: retry }} />
      )}
      <Overview
        tenant={props.tenant}
        categories={categories}
        extras={extras}
        pages={props.pages ?? noPages}
        generic={generic}
        head={head}
        pointAt={props.pointAt}
        pointRequest={props.pointRequest}
      />
    </PageColumn>
  )
}

const NONE_NAMES: ReadonlyMap<string, string> = new Map()

const byCodeUnit = (left: string, right: string): number =>
  left === right ? 0 : left < right ? -1 : 1

type OverviewProps = Readonly<{
  tenant: string
  categories: Categories
  extras: Extras
  pages: (layout: AttachedLayout, asset?: string) => ReactNode
  generic: (category: string, nav: CategoryNav) => ReactNode
  head: (category: string, label: string) => ReactNode
  pointAt: string | undefined
  pointRequest: object | undefined
}>

function useTrail(
  tenant: string,
  pointed: string | undefined,
  asset: string | undefined,
  pointRequest: object | undefined,
) {
  const [trail, setTrail] = useState<Trail>(NO_TRAIL)
  const step = useCallback((event: TrailEvent) => setTrail(now => stepTrail(now, event)), [])
  useEffect(() => {
    const to =
      pointed === undefined || asset === undefined ? null : { category: pointed, name: asset }
    step({ kind: 'point', to })
  }, [pointed, asset, pointRequest, step])
  const lastTenant = useRef(tenant)
  useEffect(() => {
    if (lastTenant.current === tenant) return
    lastTenant.current = tenant
    step({ kind: 'point', to: null })
  }, [tenant, step])
  const navOf = (category: string): CategoryNav => {
    const ref = (name: string) => ({ category, name })
    const { point } = trail
    return {
      point: point?.category === category ? { name: point.name, seq: point.seq } : undefined,
      before: name => before(trail, ref(name)),
      follow: (from, to) => step({ kind: 'follow', from: ref(from), to }),
      back: from => {
        step({ kind: 'back', from: ref(from) })
        return before(trail, ref(from)) !== undefined
      },
      missing: name => step({ kind: 'missing', ref: ref(name) }),
    }
  }
  return { trail, step, navOf }
}

function Overview({
  tenant,
  categories,
  extras,
  pages,
  generic,
  head,
  pointAt,
  pointRequest,
}: OverviewProps) {
  const colon = pointAt?.indexOf(':') ?? -1
  const pointed = colon < 0 ? pointAt : pointAt?.slice(0, colon)
  const asset = colon < 0 ? undefined : pointAt?.slice(colon + 1)
  const [chosen, setChosen] = useState<string | null>(pointed ?? null)
  const { trail, step, navOf } = useTrail(tenant, pointed, asset, pointRequest)
  useEffect(() => {
    if (pointed !== undefined) setChosen(pointed)
  }, [pointed, pointRequest])
  const goal = trail.point?.category
  useEffect(() => {
    if (goal !== undefined) setChosen(goal)
  }, [goal])
  const choose = useCallback(
    (category: string) => {
      setChosen(category)
      step({ kind: 'point', to: null })
    },
    [step],
  )
  const lead = (category: string): ReactNode => {
    const { at } = trail
    const prev = at?.category === category ? trail.trail.at(-1) : undefined
    if (at === null || prev === undefined) return null
    return (
      <div className="assets-trail-line">
        <ReadingToolbar
          name={prev.name}
          back={
            <IconButton
              label={`回到 ${prev.name}`}
              onClick={() => step({ kind: 'back', from: at })}
            >
              <BackIcon aria-hidden="true" />
            </IconButton>
          }
        />
      </div>
    )
  }
  const data = categories.kind === 'read' ? [...categories.names.keys()].sort(byCodeUnit) : []
  return pages(
    entries => (
      <Rail
        entries={entries}
        data={data}
        reading={categories.kind === 'reading'}
        chosen={chosen}
        choose={choose}
        extras={extras}
        generic={category => generic(category, navOf(category))}
        head={head}
        lead={lead}
      />
    ),
    trail.point?.name,
  )
}

type RailProps = Readonly<{
  entries: readonly AttachedEntry[]
  data: readonly string[]
  reading: boolean
  chosen: string | null
  choose: (category: string) => void
  extras: Extras
  generic: (category: string) => ReactNode
  head: (category: string, label: string) => ReactNode
  lead: (category: string) => ReactNode
}>

function Rail({ entries, data, reading, chosen, choose, extras, generic, head, lead }: RailProps) {
  const contributed = new Map(entries.map(entry => [entry.id, entry]))
  const ids = [...contributed.keys(), ...data.filter(category => !contributed.has(category))]
  const shown = chosen !== null && ids.includes(chosen) ? chosen : ids[0]
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set())
  // The first one shown counts as chosen: a category that arrives later does not take the pane away.
  useEffect(() => {
    if (chosen === null && shown !== undefined) choose(shown)
  }, [shown, chosen, choose])
  useEffect(() => {
    if (shown !== undefined && !visited.has(shown)) setVisited(new Set([...visited, shown]))
  }, [shown, visited])
  if (shown === undefined)
    return reading ? (
      <LoadingState label="正在读取资产……" />
    ) : (
      <EmptyState
        icon={ResourceIcon}
        title="资产的各个类别会列在这里。"
        hint="这个部署还没有登记任何类别。"
      />
    )
  const labelOf = (category: string) => contributed.get(category)?.label ?? extras.label(category)
  const paneOf = (category: string): ReactNode => {
    const page = contributed.get(category)
    if (page !== undefined)
      return (
        <>
          {lead(category)}
          {head(category, labelOf(category))}
          <div className="assets-category-slot">{extras.categorySlot(category)}</div>
          {page.node}
        </>
      )
    return category === shown || visited.has(category) ? generic(category) : null
  }
  return (
    <RailPane
      className="assets-page-body"
      label="资产的类别"
      selected={shown}
      onSelect={choose}
      railData={assetsTabs.props}
      rowData={assetsTabsTab.props}
      paneData={assetsPanel.props}
      items={ids.map(category => ({
        id: category,
        label: labelOf(category),
        pane: paneOf(category),
      }))}
    />
  )
}
