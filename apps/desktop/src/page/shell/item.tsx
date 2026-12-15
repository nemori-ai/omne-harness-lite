import { Component, type ReactNode } from 'react'
import { InlineNotice } from '@omne-harness/ui-kit'

export const ITEM_FAILED_TEXT = '这一块读不出'

type Failed = (error: unknown) => ReactNode

type Told = (error: unknown) => void

type BoundaryProps = Readonly<{
  resetKey: string
  fallback: Failed
  told?: Told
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

export type ItemProps = Readonly<{
  scope?: string | undefined
  subject?: string
  quiet?: boolean
  failed?: Failed
  told?: Told
  render: () => ReactNode
}>

export function Item(props: ItemProps) {
  const fallback: Failed = props.failed ?? (() => (props.quiet === true ? null : failedNotice))
  return (
    <ItemBoundary
      resetKey={JSON.stringify([props.scope, props.subject])}
      fallback={fallback}
      told={props.told}
    >
      <Rendered render={props.render} />
    </ItemBoundary>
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

/**
 * React boundaries do not catch what an event handler throws: a press would do nothing and leave no trace.
 * A handler wrapped here tells the same listener the boundary tells, and the press ends quietly for the person.
 */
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
