import { Component, createContext, useContext, type ReactNode } from 'react'
import { DRAWN_BY_ATTRIBUTE } from '@omne-harness/shell-contract'
import { InlineNotice } from '@omne-harness/ui-kit'

export const ITEM_FAILED_TEXT = '这一块读不出'

type Failed = (error: unknown) => ReactNode

type Told = (error: unknown) => void

type BoundaryProps = Readonly<{
  resetKey: string
  fallback: Failed
  told?: Told | undefined
  children: ReactNode
}>

type BoundaryState = Readonly<{ failed: boolean; error: unknown; resetKey: string }>

class ItemBoundary extends Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props)
    this.state = { failed: false, error: undefined, resetKey: props.resetKey }
  }

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { failed: true, error }
  }

  // Catching is not reporting: without this the thrown words reach the screen and nobody else.
  override componentDidCatch(error: unknown): void {
    this.props.told?.(error)
  }

  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState,
  ): BoundaryState | null {
    return props.resetKey === state.resetKey
      ? null
      : { failed: false, error: undefined, resetKey: props.resetKey }
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback(this.state.error) : this.props.children
  }
}

function Rendered(props: { render: () => ReactNode }): ReactNode {
  return props.render()
}

const failedNotice = (
  <InlineNotice tone="danger" role="status" className="shell-item-failed" still>
    {ITEM_FAILED_TEXT}
  </InlineNotice>
)

type Telling = (point: string, id: string, moment: 'draw' | 'event') => Told
type DrawnByLookup = (point: string, id: string) => string | undefined

const NOBODY: Telling = () => () => undefined
const NO_PLUGIN: DrawnByLookup = () => undefined

/** Where an item that threw goes. The shell puts its own in; without one, a trial draws as it always did. */
export const Troubles = createContext<Telling>(NOBODY)
export const DrawnBy = createContext<DrawnByLookup>(NO_PLUGIN)

export type ItemProps = Readonly<{
  /** The place this item sits in. Named, what it throws becomes a trouble of that place. */
  at?: Readonly<{ point: string; id: string }>
  scope?: string | undefined
  subject?: string
  quiet?: boolean
  failed?: Failed
  told?: Told
  render: () => ReactNode
}>

export function Item(props: ItemProps) {
  const fallback: Failed = props.failed ?? (() => (props.quiet === true ? null : failedNotice))
  const telling = useContext(Troubles)
  const drawnBy = useContext(DrawnBy)
  const { at } = props
  const told = props.told ?? (at === undefined ? undefined : telling(at.point, at.id, 'draw'))
  const plugin = at === undefined ? undefined : drawnBy(at.point, at.id)
  const inner = (
    <ItemBoundary
      resetKey={JSON.stringify([props.scope, props.subject])}
      fallback={fallback}
      told={told}
    >
      <Rendered render={props.render} />
    </ItemBoundary>
  )
  return plugin === undefined ? (
    inner
  ) : (
    <div className="contents" {...{ [DRAWN_BY_ATTRIBUTE]: plugin }}>
      {inner}
    </div>
  )
}

export const pageFailedText = (title: string): string => `「${title}」这一页读不出。`

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** A page that broke says which page, keeps what was thrown under 详情, and gives the way to the home. */
export function PageFailed(props: {
  title: string
  error: unknown
  home: Readonly<{ title: string; go: () => void }> | undefined
}): ReactNode {
  const { title, error, home } = props
  return (
    <InlineNotice
      tone="danger"
      role="status"
      className="shell-page-failed"
      still
      detail={errorText(error)}
      {...(home !== undefined && { action: { label: `去${home.title}`, onClick: home.go } })}
    >
      {pageFailedText(title)}
    </InlineNotice>
  )
}

/** React boundaries do not catch what an event handler throws: wrapped, it tells the same listener and ends quietly. */
export function telling<A extends unknown[]>(
  told: Told | undefined,
  handler: (...args: A) => unknown,
): (...args: A) => void {
  return (...args: A) => {
    try {
      const answered = handler(...args)
      if (answered instanceof Promise) void answered.catch((error: unknown) => told?.(error))
    } catch (error) {
      told?.(error)
    }
  }
}
