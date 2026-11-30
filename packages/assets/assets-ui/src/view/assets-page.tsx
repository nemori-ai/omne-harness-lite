import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { AttachedEntry, AttachedLayout } from '@omne-harness/shell-contract'
import { Button, EmptyState, LoadingState, PageColumn, PageHeader } from '@omne-harness/ui-kit'
import { useEffect, useMemo, useState, type JSX, type ReactNode } from 'react'
import type { CategoriesRead, CategoryNames } from '../model/category-names.ts'
import type { GovernanceModel } from '../model/governance.ts'
import { NO_CLAIMS, type HoldingClaims } from '../model/holding-claims.ts'
import { assetsPage, assetsPanel, assetsTabs, assetsTabsTab } from '../parts.ts'
import type { CreateFormSlot } from './category-head.tsx'
import { CategoryPage, CategoryPageHead, type Extras } from './category-page.tsx'
import { NoticeLine } from './notice.tsx'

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
  /** The category the shell points at, with `:<name>` when it points at one of it: the category is chosen when it is there. */
  pointAt?: string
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
        <NoticeLine notice={{ kind: 'refused', text: '外壳给的租户读不懂，资产页不能工作。' }} />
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
  const generic = (category: string, asset: string | undefined) => (
    <CategoryPage
      key={category}
      governance={props.governance}
      tenant={tenant}
      category={category}
      extras={extras}
      pointAt={asset}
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
      <PageHeader title="资产" description="这一层：当前租户" />
      {categories.kind === 'failed' && (
        <NoticeLine notice={categories.notice} action={{ label: '重试', onClick: retry }} />
      )}
      <Overview
        categories={categories}
        extras={extras}
        pages={props.pages ?? noPages}
        generic={generic}
        head={head}
        pointAt={props.pointAt}
      />
    </PageColumn>
  )
}

const NONE_NAMES: ReadonlyMap<string, string> = new Map()

const byCodeUnit = (left: string, right: string): number =>
  left === right ? 0 : left < right ? -1 : 1

type OverviewProps = Readonly<{
  categories: Categories
  extras: Extras
  pages: (layout: AttachedLayout, asset?: string) => ReactNode
  generic: (category: string, asset: string | undefined) => ReactNode
  head: (category: string, label: string) => ReactNode
  pointAt: string | undefined
}>

function Overview({ categories, extras, pages, generic, head, pointAt }: OverviewProps) {
  const colon = pointAt?.indexOf(':') ?? -1
  const pointed = colon < 0 ? pointAt : pointAt?.slice(0, colon)
  const asset = colon < 0 ? undefined : pointAt?.slice(colon + 1)
  const [chosen, setChosen] = useState<string | null>(pointed ?? null)
  useEffect(() => {
    if (pointed !== undefined) setChosen(pointed)
  }, [pointed])
  const data = categories.kind === 'read' ? [...categories.names.keys()].sort(byCodeUnit) : []
  return pages(
    entries => (
      <Tabs
        entries={entries}
        data={data}
        reading={categories.kind === 'reading'}
        chosen={chosen}
        choose={setChosen}
        extras={extras}
        generic={category => generic(category, category === pointed ? asset : undefined)}
        head={head}
      />
    ),
    asset,
  )
}

type TabsProps = Readonly<{
  entries: readonly AttachedEntry[]
  data: readonly string[]
  reading: boolean
  chosen: string | null
  choose: (category: string) => void
  extras: Extras
  generic: (category: string) => ReactNode
  head: (category: string, label: string) => ReactNode
}>

function Tabs({ entries, data, reading, chosen, choose, extras, generic, head }: TabsProps) {
  const contributed = new Map(entries.map(entry => [entry.id, entry]))
  const ids = [...contributed.keys(), ...data.filter(category => !contributed.has(category))]
  const shown = chosen !== null && ids.includes(chosen) ? chosen : ids[0]
  // The first one shown counts as chosen: a category that arrives later does not take the pane away.
  useEffect(() => {
    if (chosen === null && shown !== undefined) choose(shown)
  }, [shown, chosen, choose])
  if (shown === undefined)
    return reading ? (
      <LoadingState label="正在读取资产……" />
    ) : (
      <EmptyState title="这一层还没有可以管的资产，也没有类别带来自己的页面。" />
    )
  const selected = shown
  const labelOf = (category: string) => contributed.get(category)?.label ?? extras.label(category)
  return (
    <div className="assets-page-body">
      <div
        role="tablist"
        aria-label="资产的类别"
        className="assets-page-tabs"
        {...assetsTabs.props}
      >
        {ids.map(category => (
          <Button
            key={category}
            role="tab"
            variant="ghost"
            className="assets-page-tab"
            {...assetsTabsTab.props}
            aria-selected={category === selected}
            data-active={category === selected}
            onClick={() => choose(category)}
          >
            {labelOf(category)}
          </Button>
        ))}
      </div>
      {ids.map(category => {
        const page = contributed.get(category)
        if (page === undefined && category !== selected) return null
        return (
          <section
            key={category}
            role="tabpanel"
            aria-label={labelOf(category)}
            hidden={category !== selected}
            className="assets-page-panel"
            {...assetsPanel.props}
          >
            {page === undefined ? (
              generic(category)
            ) : (
              <>
                {head(category, labelOf(category))}
                {page.node}
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
