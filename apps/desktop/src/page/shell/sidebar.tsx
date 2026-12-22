import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from 'react'
import type { PageItem, SidebarItem, SidebarSide } from '@omne-harness/shell-contract'
import {
  ActionTooltip,
  ConnectionIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FigureSeat,
  FoldIcon,
  GlideMenu,
  IconButton,
  LoadingState,
  MenuIcon,
  NamedIcon,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TurnIcon,
  ViewIcon,
  focusSurface,
  type ResolvedTheme,
  type SizeController,
  type SizeTier,
  type ThemeChoice,
} from '@omne-harness/ui-kit'
import type { Connectivity } from '../connectivity.ts'
import { goHome } from './home.ts'
import { useSlot, useWatched } from './hooks.ts'
import { Item } from './item.tsx'
import { keyOfAction } from './keys.ts'
import { useSidebarFoldMotion, type SidebarWidth } from './sidebar-motion.ts'
import {
  shellSidebar,
  shellSidebarAppearance,
  shellSidebarFold,
  shellSidebarFooter,
  shellSidebarHome,
  shellSidebarMenu,
  shellSidebarNav,
  shellSidebarNavRow,
  shellSidebarTurn,
  shellSidebarUtility,
} from './parts.ts'
import type { ShellState } from './state.ts'

export type ThemeSwitch = {
  current(): ThemeChoice
  select(choice: ThemeChoice): ResolvedTheme
  subscribe(listener: () => void): () => void
}

export type SizeSwitch = Pick<SizeController, 'current' | 'set' | 'subscribe'>

export const RECONNECTING_TEXT = '连不上服务。正在重连……'
export const GIVEN_UP_TEXT = '连不上服务了，不再自动重试。选「再试一次」'
export const CONNECTING_TEXT = '正在连接服务……'

const THEMES: readonly (readonly [ThemeChoice, string])[] = [
  ['light', '浅色'],
  ['dark', '深色'],
  ['system', '跟随系统'],
]

const SIZES: readonly (readonly [SizeTier, string])[] = [
  ['small', '小楷'],
  ['medium', '中楷'],
  ['large', '大楷'],
  ['reading', '老花'],
]

export type SidebarProps = Readonly<{
  appName: string
  state: ShellState
  connectivity: Connectivity
  theme: ThemeSwitch
  size: SizeSwitch
  pages: readonly PageItem[]
  shown: string | undefined
  /** The page the home goes to: the one waiting for an answer, or the earliest. */
  homePage: string | undefined
}>

type Segment = 'primary' | 'utility'

const Toward = createContext<'left' | 'right'>('right')
const towardOf = (side: SidebarSide): 'left' | 'right' => (side === 'end' ? 'left' : 'right')

const segmentOf = (item: { readonly group?: Segment | undefined }): Segment =>
  item.group ?? 'primary'

/** A cropped row's name, and only then: a labelled row gets no floating copy of its own name. */
function RowHint(props: { expanded: boolean; label: string; children: ReactNode }) {
  const toward = useContext(Toward)
  return (
    <Tooltip {...(props.expanded ? { open: false } : {})}>
      <TooltipTrigger asChild>{props.children}</TooltipTrigger>
      {props.expanded ? null : (
        <TooltipContent side={toward} sideOffset={4} className="omne-action-tooltip">
          {props.label}
        </TooltipContent>
      )}
    </Tooltip>
  )
}

/** Pages are not addresses: pressing a link to a page chooses the page here instead of following the link. */
function follow(choose: (id: string) => void, id: string | undefined) {
  return (event: MouseEvent<HTMLAnchorElement>): void => {
    event.preventDefault()
    if (id !== undefined) choose(id)
  }
}

const hrefOf = (id: string | undefined): string | undefined =>
  id === undefined ? undefined : `#${id}`

/** The figure's home: its seat and nothing written beside it; the app's name is its name and its hint. */
function Home(props: {
  appName: string
  selected: boolean
  page: string | undefined
  go: () => void
  seat?: boolean
}) {
  const toward = useContext(Toward)
  return (
    <ActionTooltip label={props.appName} side={toward}>
      <a
        href={hrefOf(props.page)}
        className="shell-home"
        {...shellSidebarHome.props}
        data-control="row"
        data-selected={props.selected}
        aria-current={props.selected ? 'page' : undefined}
        aria-label={props.appName}
        draggable={false}
        onClick={event => {
          event.preventDefault()
          props.go()
        }}
      >
        {props.seat === false ? (
          <span className="shell-home-seat" />
        ) : (
          <FigureSeat key={toward} name="home" className="shell-home-seat" />
        )}
      </a>
    </ActionTooltip>
  )
}

const SCROLLERS = ['.shell-navigation-main', '.shell-navigation-content'] as const

function keepInColumnView(row: HTMLElement): () => void {
  const columns = SCROLLERS.flatMap(name => row.closest<HTMLElement>(name) ?? [])
  const reveal = (): void => {
    for (const column of columns) {
      const { top, bottom } = row.getBoundingClientRect()
      const within = column.getBoundingClientRect()
      if (top < within.top) column.scrollTop -= within.top - top
      else if (bottom > within.bottom) column.scrollTop += bottom - within.bottom
    }
  }
  reveal()
  const resized = new ResizeObserver(reveal)
  for (const watched of [row, ...columns]) resized.observe(watched)
  return () => resized.disconnect()
}

function PageRow(props: {
  page: PageItem
  scope: string | undefined
  selected: boolean
  expanded: boolean
  choose: (id: string) => void
  glide: boolean
}) {
  const { page, scope, selected } = props
  const { badge } = page
  const row = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => {
    const element = row.current
    if (!selected || element === null) return undefined
    return keepInColumnView(element)
  }, [selected])
  return (
    <RowHint expanded={props.expanded} label={page.title}>
      <a
        ref={row}
        href={hrefOf(page.id)}
        className={props.selected ? 'shell-nav-link active' : 'shell-nav-link'}
        {...shellSidebarNavRow.props}
        data-glide-row={props.glide ? '' : undefined}
        data-control="row"
        data-selected={props.selected}
        aria-current={props.selected ? 'page' : undefined}
        data-page={page.id}
        draggable={false}
        onClick={follow(props.choose, page.id)}
      >
        <NamedIcon name={page.icon} aria-hidden="true" />
        <span className="shell-link-label">{page.title}</span>
        {badge === undefined ? null : (
          <span className="shell-nav-badge">
            <Item
              quiet
              scope={scope}
              at={{ point: 'shell.pages', id: page.id }}
              render={() => badge({ scope })}
            />
          </span>
        )}
      </a>
    </RowHint>
  )
}

function PageRows(props: {
  label: string
  pages: readonly PageItem[]
  scope: string | undefined
  shown: string | undefined
  expanded: boolean
  choose: (id: string) => void
  utility: boolean
}) {
  const rows = props.pages.map(page => (
    <PageRow
      key={page.id}
      page={page}
      scope={props.scope}
      selected={page.id === props.shown}
      expanded={props.expanded}
      choose={props.choose}
      glide={!props.utility}
    />
  ))
  return props.utility ? (
    <nav className="shell-utility-nav" aria-label={props.label} {...shellSidebarUtility.props}>
      {rows}
    </nav>
  ) : (
    <nav className="shell-nav" aria-label={props.label} {...shellSidebarNav.props}>
      <GlideMenu className="shell-nav-rows">{rows}</GlideMenu>
    </nav>
  )
}

/** One item of the sidebar slot: its own rendering while labelled, its rail one on the rail, none if it gave none. */
function SidebarEntry(props: { item: SidebarItem; scope: string | undefined; expanded: boolean }) {
  const { item, scope, expanded } = props
  const { rail } = item
  if (!expanded && rail === undefined) return null
  return (
    <div className="shell-sidebar-item" data-item={item.id} data-rail={expanded ? undefined : ''}>
      <Item
        key={expanded ? 'labelled' : 'rail'}
        scope={scope}
        at={{ point: 'shell.sidebar', id: item.id }}
        render={() => (expanded || rail === undefined ? item.render({ scope }) : rail({ scope }))}
      />
    </div>
  )
}

function Appearance(props: { theme: ThemeSwitch; size: SizeSwitch; expanded: boolean }) {
  const { size, theme } = props
  const choice = useSyncExternalStore(theme.subscribe, () => theme.current())
  const tier = useSyncExternalStore(
    listener => size.subscribe(() => listener()),
    () => size.current(),
  )
  const toward = useContext(Toward)
  const side = props.expanded ? 'top' : toward
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          label="外观"
          tooltipSide={side}
          className="shell-appearance"
          data-appearance=""
          {...shellSidebarAppearance.props}
        >
          <ViewIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align="end">
        <DropdownMenuLabel>主题</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={choice}
          onValueChange={value => {
            const next = THEMES.find(([name]) => name === value)?.[0]
            if (next === undefined) return
            theme.select(next)
          }}
        >
          {THEMES.map(([name, label]) => (
            <DropdownMenuRadioItem key={name} value={name}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>字号</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={tier}
          onValueChange={value => {
            const next = SIZES.find(([name]) => name === value)?.[0]
            if (next !== undefined) size.set(next)
          }}
        >
          {SIZES.map(([name, label]) => (
            <DropdownMenuRadioItem key={name} value={name}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export const TURN_LABEL = '翻到反面'

function TurnMark(props: { state: ShellState; expanded: boolean }) {
  const toward = useContext(Toward)
  const two = useWatched(props.state.face.two)
  if (!two) return null
  return (
    <IconButton
      label={TURN_LABEL}
      tooltipSide={props.expanded ? 'top' : toward}
      shortcut={keyOfAction(props.state, 'shell.turn-face')}
      className="shell-turn"
      data-turn=""
      {...shellSidebarTurn.props}
      onClick={() => props.state.face.turn()}
    >
      <TurnIcon aria-hidden="true" />
    </IconButton>
  )
}

export function Reconnecting(props: { connectivity: Connectivity }) {
  if (props.connectivity === 'disconnected')
    return <LoadingState className="shell-reconnecting" label={RECONNECTING_TEXT} />
  if (props.connectivity !== 'given-up') return null
  return (
    <span role="status" aria-label={GIVEN_UP_TEXT} className="shell-reconnecting shell-given-up">
      <ConnectionIcon aria-hidden="true" />
      <span>{GIVEN_UP_TEXT}</span>
    </span>
  )
}

function SidebarBody(props: SidebarProps & { expanded: boolean; choose: (id: string) => void }) {
  const { state, pages, expanded } = props
  const items = useSlot(state.slots, 'sidebar')
  const scope = useWatched(state.scope)
  const rest = pages.slice(1)
  const primary = rest.filter(page => segmentOf(page) === 'primary')
  const utility = rest.filter(page => segmentOf(page) === 'utility')
  const primaryItems = items.filter(item => segmentOf(item) === 'primary')
  const entries = (segment: Segment) =>
    items
      .filter(item => segmentOf(item) === segment)
      .map(item => <SidebarEntry key={item.id} item={item} scope={scope} expanded={expanded} />)
  const rows = (label: string, list: readonly PageItem[], utility: boolean) => (
    <PageRows
      label={label}
      pages={list}
      scope={scope}
      shown={props.shown}
      expanded={expanded}
      choose={props.choose}
      utility={utility}
    />
  )
  return (
    <div
      className="shell-navigation-content"
      data-expanded={expanded ? 'true' : 'false'}
      data-count-dots={expanded ? undefined : ''}
    >
      <div className="shell-navigation-main">
        {rows('页面', primary, false)}
        <div className="shell-sidebar-primary">
          {expanded && props.connectivity !== 'connected' && primaryItems.length === 0 ? (
            <LoadingState className="shell-connecting" label={CONNECTING_TEXT} />
          ) : (
            entries('primary')
          )}
        </div>
      </div>
      <div className="shell-secondary">
        {utility.length === 0 ? null : rows('次要页面', utility, true)}
        <div className="shell-footer-row" {...shellSidebarFooter.props}>
          <div className="shell-footer-items">{entries('utility')}</div>
          <TurnMark state={state} expanded={expanded} />
          <Appearance theme={props.theme} size={props.size} expanded={expanded} />
        </div>
      </div>
    </div>
  )
}

const homeSelected = (props: SidebarProps): boolean =>
  props.pages[0] !== undefined && props.shown === props.pages[0].id

export function Sidebar(
  props: SidebarProps & {
    width: SidebarWidth
    setWidth: (width: SidebarWidth) => void
    sidebar: RefObject<HTMLElement | null>
    told: ReactNode
    side: SidebarSide
  },
) {
  const fold = useSidebarFoldMotion(props.sidebar, props.width)
  const expanded = props.width === 'expanded'
  return (
    <Toward.Provider value={towardOf(props.side)}>
      <aside
        ref={props.sidebar}
        className="shell-sidebar"
        {...shellSidebar.props}
        data-keyboard-region="sidebar"
        tabIndex={-1}
        data-width={props.width}
        data-labels={fold.labels ? 'shown' : 'hidden'}
        data-fold-ready={fold.ready ? 'true' : 'false'}
      >
        <div className="shell-window-strip" aria-hidden="true" />
        <div className="shell-brand-row">
          <Home
            appName={props.appName}
            selected={homeSelected(props)}
            page={props.homePage}
            go={() => goHome(props.state)}
          />
          {props.told}
          <IconButton
            label={expanded ? '收起侧栏' : '展开侧栏'}
            tooltipSide={towardOf(props.side)}
            shortcut={keyOfAction(props.state, 'shell.sidebar')}
            className="shell-fold"
            {...shellSidebarFold.props}
            onClick={() => {
              fold.prepare()
              props.setWidth(expanded ? 'rail' : 'expanded')
            }}
          >
            <FoldIcon aria-hidden="true" data-icon-reversed={expanded ? undefined : ''} />
          </IconButton>
          <Reconnecting connectivity={props.connectivity} />
        </div>
        <SidebarBody {...props} expanded={fold.labels} choose={props.state.page.choose} />
      </aside>
    </Toward.Provider>
  )
}

export const SHEET_LABEL = '展开或收起导航'

function useArrived(open: boolean): [RefCallback<HTMLDivElement>, boolean] {
  const [inside, setInside] = useState<HTMLDivElement | null>(null)
  const [arrived, setArrived] = useState(false)
  useLayoutEffect(() => {
    setArrived(false)
    const sheet = inside?.closest<HTMLElement>('[data-slot="sheet-content"]')
    if (!open || sheet == null) return undefined
    if (!sheet.getAnimations().some(animation => animation.playState === 'running')) {
      setArrived(true)
      return undefined
    }
    const landed = (event: AnimationEvent): void => {
      if (event.target === sheet) setArrived(true)
    }
    sheet.addEventListener('animationend', landed)
    sheet.addEventListener('animationcancel', landed)
    return () => {
      sheet.removeEventListener('animationend', landed)
      sheet.removeEventListener('animationcancel', landed)
    }
  }, [open, inside])
  return [setInside, open && arrived]
}

function SheetNavigation(
  props: SidebarProps & {
    inside: RefCallback<HTMLDivElement>
    seat: boolean
    choose: (id: string) => void
    home: () => void
  },
) {
  return (
    <div ref={props.inside} className="shell-sheet-navigation">
      <div className="shell-brand-row">
        <Home
          appName={props.appName}
          selected={homeSelected(props)}
          page={props.homePage}
          go={props.home}
          seat={props.seat}
        />
        <Reconnecting connectivity={props.connectivity} />
      </div>
      <SidebarBody {...props} expanded choose={props.choose} />
    </div>
  )
}

type OpenedOn = Readonly<{ page: string | undefined; choices: number }>

function toPage(): void {
  const main = document.getElementById('shell-content')
  const page = main?.querySelector<HTMLElement>('[data-page]:not([hidden])')
  if (page != null) focusSurface(page)
  if (!main?.contains(document.activeElement)) main?.focus({ preventScroll: true })
}

/** Below 768 a sheet over an inert page; the home beside its toggle is the seat until the sheet's own has come in. */
export function NarrowNavigation(props: SidebarProps & { covering: (open: boolean) => void }) {
  const choices = useWatched(props.state.page.choices)
  const [openedOn, setOpenedOn] = useState<OpenedOn | null>(null)
  const [chose, setChose] = useState(false)
  if (openedOn !== null && (openedOn.page !== props.shown || openedOn.choices !== choices)) {
    setOpenedOn(null)
    setChose(true)
  }
  const open = openedOn !== null
  const [inside, arrived] = useArrived(open)
  const { covering, ...navigation } = props
  useEffect(() => {
    covering(open)
    return () => covering(false)
  }, [covering, open])
  return (
    <Toward.Provider value="right">
      <aside
        className="shell-sidebar"
        data-keyboard-region="sidebar"
        tabIndex={-1}
        data-width="sheet"
      >
        <Home
          appName={navigation.appName}
          selected={homeSelected(navigation)}
          page={navigation.homePage}
          go={() => goHome(navigation.state)}
          seat={!arrived}
        />
        <Sheet
          open={open}
          onOpenChange={opening => {
            setChose(false)
            setOpenedOn(opening ? { page: navigation.shown, choices } : null)
          }}
        >
          <SheetTrigger asChild>
            <IconButton
              label={SHEET_LABEL}
              tooltipSide="bottom"
              className="shell-menu"
              {...shellSidebarMenu.props}
            >
              <MenuIcon aria-hidden="true" />
            </IconButton>
          </SheetTrigger>
          <SheetContent
            side="right"
            className="shell-sheet"
            {...shellSidebar.props}
            closeLabel={SHEET_LABEL}
            aria-describedby={undefined}
            onCloseAutoFocus={event => {
              if (!chose) return
              event.preventDefault()
              toPage()
            }}
          >
            <SheetTitle className="sr-only">{navigation.appName}</SheetTitle>
            <SheetNavigation
              {...navigation}
              inside={inside}
              seat={arrived}
              choose={navigation.state.page.choose}
              home={() => goHome(navigation.state)}
            />
          </SheetContent>
        </Sheet>
        {open ? null : <Reconnecting connectivity={navigation.connectivity} />}
      </aside>
    </Toward.Provider>
  )
}
