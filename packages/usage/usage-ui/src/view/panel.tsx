import type { AttachedEntry, PointHost } from '@omne-harness/shell-contract'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
  InlineConfirm,
  InlineNotice,
  MoreIcon,
  PageColumn,
  PageHeader,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useSettleCue,
  type SegmentedOption,
} from '@omne-harness/ui-kit'
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  addTo,
  arrange,
  type Arranged,
  layoutOf,
  moveAt,
  presentAt,
  removeAt,
  resizeAt,
  WIDTHS,
  type Layout,
  type Layouts,
  type Position,
  type Shape,
  type Width,
} from '../model/layout.ts'
import { RANGE_LABELS, RANGES, type RangeChoice } from '../model/range.ts'
import { usageCard, usagePanel, usagePanelBar, usagePanelMenu } from '../parts.ts'
import { usagePresentation, usageWidget, type WidgetSubject } from '../points.ts'
import { CardNote, ItemContext, NO_ITEM, PanelContext, type ItemValue } from './present.tsx'
import type { UsageReads } from './reads.ts'

import type { LayoutStore } from '../model/stored.ts'

export type { LayoutStore }

export type PanelSources = Readonly<{
  module: Layouts
  periodless: ReadonlySet<string>
  assembly?: Layouts | undefined
  store: LayoutStore
}>

class CardBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  override render(): ReactNode {
    return this.state.failed ? (
      <InlineNotice tone="danger">这张卡片出错了。</InlineNotice>
    ) : (
      this.props.children
    )
  }
}

const RANGE_OPTIONS: readonly SegmentedOption<RangeChoice>[] = RANGES.map(value => ({
  value,
  label: RANGE_LABELS[value],
}))
const WIDTH_LABELS: Readonly<Record<Width, string>> = { 1: '窄', 2: '中', 3: '宽' }
const DEFAULT_PRESENTATION = '::default'

type Edit = (next: Layout | undefined) => void

/** The presentations registered for a shape, the card's default first. */
function PresentationChoice({
  shell,
  shape,
  value,
  onChange,
}: {
  readonly shell: PointHost
  readonly shape: Shape
  readonly value: string | null
  readonly onChange: (presentation: string | null) => void
}): ReactNode {
  return usagePresentation.slot(shell, shape, {}, entries => (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>画法</DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={value ?? DEFAULT_PRESENTATION}
          onValueChange={picked => onChange(picked === DEFAULT_PRESENTATION ? null : picked)}
        >
          <DropdownMenuRadioItem value={DEFAULT_PRESENTATION}>默认</DropdownMenuRadioItem>
          {entries.map(entry => (
            <DropdownMenuRadioItem key={entry.id} value={entry.id}>
              {entry.label ?? entry.id}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  ))
}

/** A card's `⋯` while editing: its place, its width, its presentation, and taking it off the panel. */
function CardMenu({
  shell,
  layout,
  placed,
  label,
  shape,
  save,
}: {
  readonly shell: PointHost
  readonly layout: Layout
  readonly placed: Arranged
  readonly label: string
  readonly shape: Shape | undefined
  readonly save: Edit
}): ReactNode {
  const { index, item } = placed
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`编辑「${label}」`} size="icon-compact" className="usage-card-menu">
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={index === 0} onSelect={() => save(moveAt(layout, index, -1))}>
          上移
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={index === layout.length - 1}
          onSelect={() => save(moveAt(layout, index, 1))}
        >
          下移
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>宽度</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={String(item.width)}
              onValueChange={width => save(resizeAt(layout, index, Number(width) as Width))}
            >
              {WIDTHS.map(width => (
                <DropdownMenuRadioItem key={width} value={String(width)}>
                  {WIDTH_LABELS[width]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {shape === undefined ? null : (
          <PresentationChoice
            shell={shell}
            shape={shape}
            value={item.presentation}
            onChange={value => save(presentAt(layout, index, value))}
          />
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => save(removeAt(layout, index))}>去掉</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function CardSlot({
  shell,
  layout,
  placed,
  entry,
  shape,
  item,
  editing,
  save,
}: {
  readonly shell: PointHost
  readonly layout: Layout
  readonly placed: Arranged
  readonly entry: AttachedEntry | undefined
  readonly shape: Shape | undefined
  readonly item: ItemValue
  readonly editing: boolean
  readonly save: Edit
}): ReactNode {
  const node = useRef<HTMLElement>(null)
  useSettleCue(node, placed.index, { disabled: !editing })
  const missing = entry === undefined
  return (
    <article
      ref={node}
      className="usage-card"
      {...usageCard.props}
      data-width={placed.item.width}
      data-widget={placed.item.widget}
    >
      {editing ? (
        <CardMenu
          shell={shell}
          layout={layout}
          placed={placed}
          label={entry?.label ?? placed.item.widget}
          shape={shape}
          save={save}
        />
      ) : null}
      {missing ? (
        <CardNote onDrop={item.remove}>这张卡片现在用不了：提供它的功能已不在。</CardNote>
      ) : (
        <ItemContext.Provider value={item}>
          <CardBoundary>{entry.node}</CardBoundary>
        </ItemContext.Provider>
      )}
    </article>
  )
}

/** The foot of the panel while editing: a card to add, and going back to the default, asked first. */
function EditBar({
  layout,
  absent,
  save,
}: {
  readonly layout: Layout
  readonly absent: readonly AttachedEntry[]
  readonly save: Edit
}): ReactNode {
  return (
    <footer className="usage-edit-bar">
      {absent.length === 0 ? null : (
        <Select key={layout.length} onValueChange={widget => save(addTo(layout, widget))}>
          <SelectTrigger aria-label="加一张" size="sm">
            <SelectValue placeholder="加一张" />
          </SelectTrigger>
          <SelectContent>
            {absent.map(entry => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.label ?? entry.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <InlineConfirm
        tone="default"
        confirmLabel="恢复默认"
        consequence="你摆的卡片、宽度与画法都会丢掉，回到默认。"
        onConfirm={() => save(undefined)}
      >
        恢复默认
      </InlineConfirm>
    </footer>
  )
}

/** The occasional actions at the top of a panel, behind one `⋯` (A2): editing the panel, and reading it again. */
function PanelMenu({
  editing,
  onEdit,
  onRefresh,
}: {
  readonly editing: boolean
  readonly onEdit: () => void
  readonly onRefresh: () => void
}): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="更多" {...usagePanelMenu.props}>
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}>{editing ? '完成' : '编辑面板'}</DropdownMenuItem>
        <DropdownMenuItem onSelect={onRefresh}>刷新</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Each card's key is its widget, counted when the layout holds it twice, so a move keeps what the card holds. */
function keysOf(layout: Layout): readonly string[] {
  const seen = new Map<string, number>()
  return layout.map(item => {
    const count = seen.get(item.widget) ?? 0
    seen.set(item.widget, count + 1)
    return `${item.widget}#${String(count)}`
  })
}

export function Panel({
  shell,
  reads,
  tenant,
  position,
  session,
  sources,
}: {
  readonly shell: PointHost
  readonly reads: UsageReads
  readonly tenant: string
  readonly position: Position
  readonly session: string | null
  readonly sources: PanelSources
}): ReactNode {
  const [range, setRange] = useState<RangeChoice>('week')
  const [user, setUser] = useState<Layouts>(() => sources.store.read())
  const [editing, setEditing] = useState(false)
  const [shapes, setShapes] = useState<Readonly<Record<string, Shape>>>({})
  const layout = layoutOf(position, { module: sources.module, assembly: sources.assembly, user })
  const keys = keysOf(layout)
  const ranged = layout.some(item => !sources.periodless.has(item.widget))
  const foot = position === 'session' && !ranged
  const subject: WidgetSubject = useMemo(() => ({ session, range }), [session, range])
  const panel = useMemo(() => ({ shell, reads, tenant }), [shell, reads, tenant])
  const save: Edit = next => {
    const { [position]: _dropped, ...rest } = user
    const layouts: Layouts = next === undefined ? rest : { ...rest, [position]: next }
    setUser(layouts)
    sources.store.write(layouts)
  }
  const items = useMemo(
    () =>
      layout.map((item, index): ItemValue => ({
        presentation: item.presentation,
        report: (shape: Shape) => {
          const key = keys[index] ?? ''
          setShapes(known => (known[key] === shape ? known : { ...known, [key]: shape }))
        },
        remove: () => save(removeAt(layout, index)),
        forget: () => save(presentAt(layout, index, null)),
      })),
    [layout, user],
  )
  const bar =
    position === 'status' ? null : (
      <div className="usage-panel-bar" data-foot={foot || undefined} {...usagePanelBar.props}>
        {ranged ? (
          <Segmented
            label="时间段"
            value={range}
            onValueChange={setRange}
            options={RANGE_OPTIONS}
          />
        ) : null}
        <PanelMenu
          editing={editing}
          onEdit={() => setEditing(on => !on)}
          onRefresh={() => reads.refresh()}
        />
      </div>
    )
  const cards = usageWidget.slot(shell, position, subject, entries => {
    const byId = new Map(entries.map(entry => [entry.id, entry]))
    return (
      <>
        <div className="usage-grid">
          {arrange(layout, new Set(byId.keys())).map(placed => {
            const key = keys[placed.index] ?? placed.item.widget
            return (
              <CardSlot
                key={key}
                shell={shell}
                layout={layout}
                placed={placed}
                entry={byId.get(placed.item.widget)}
                shape={shapes[key]}
                item={items[placed.index] ?? NO_ITEM}
                editing={editing}
                save={save}
              />
            )
          })}
        </div>
        {editing ? (
          <EditBar
            layout={layout}
            absent={entries.filter(entry => !layout.some(item => item.widget === entry.id))}
            save={save}
          />
        ) : null}
      </>
    )
  })
  const own = { ...usagePanel.props, 'data-position': position, 'data-editing': editing }
  return (
    <PanelContext.Provider value={panel}>
      {position === 'tenant' ? (
        <PageColumn className="usage-panel" {...own}>
          <PageHeader title="用量" actions={bar} />
          {cards}
        </PageColumn>
      ) : (
        <section className="usage-panel" {...own}>
          {foot ? null : bar}
          {cards}
          {foot ? bar : null}
        </section>
      )}
    </PanelContext.Provider>
  )
}

/** Several panels share one set of reads: the first whose turn comes reads for them all, while it is seen. */
export function useRefreshEvery(
  reads: UsageReads,
  every: number | undefined,
  shown: boolean,
): void {
  useEffect(() => {
    if (every === undefined || !shown) return undefined
    const again = (): void => {
      if (document.visibilityState === 'visible') reads.refreshOlderThan(every * 0.9)
    }
    again()
    const timer = setInterval(again, every)
    return () => clearInterval(timer)
  }, [reads, every, shown])
}

export function useSeen(
  asked: boolean,
): readonly [React.RefObject<HTMLDivElement | null>, boolean] {
  const element = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(!asked)
  useEffect(() => {
    const target = element.current
    if (target === null || !asked) return undefined
    const observer = new IntersectionObserver(entries => {
      const last = entries.at(-1)
      if (last !== undefined) setSeen(last.isIntersecting)
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [asked])
  return [element, seen]
}
