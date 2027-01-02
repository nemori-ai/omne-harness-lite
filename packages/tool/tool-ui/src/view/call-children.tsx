import { LoadingIndicator, MediaPile, StateWord, type StateLabel } from '@omne-harness/ui-kit'
import type { ToolCallChild } from '@omne-harness/tool-protocol'
import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { toolCallChildren } from '../parts.ts'
import type { CallChildrenStore } from '../model/call-children.ts'
import type { ShownChild } from '../model/kept-children.ts'

/** Draws one medium the result of a position holds, by its kind. */
export type ChildMediaDraw = (kind: string, content: unknown) => ReactNode

/** Completed says nothing; running is the ink of loading, not a word. */
const WORD: Readonly<Record<ToolCallChild['state'], StateLabel | null>> = {
  queued: 'queued',
  running: null,
  waiting: 'approval',
  background: 'background',
  completed: null,
  failed: 'failed',
  denied: 'refused',
  stopped: 'stopped',
  unknown: 'unknown',
}

function ChildState({ state }: { readonly state: ToolCallChild['state'] }) {
  const word = WORD[state]
  if (word !== null) return <StateWord state={word} />
  return state === 'running' ? <LoadingIndicator size="sm" /> : null
}

const NOT_KEPT = '参数由程序给出，没有留下'

/** The calls a program made, one row each by ordinal; none draws nothing. The media their results keep for a person
 * stand under the rows, piled when there are several. */
export function ChildrenList({
  items,
  more = 0,
  media,
}: {
  readonly items: readonly ShownChild[]
  /** How many calls there were past the last one listed. */
  readonly more?: number
  readonly media?: ChildMediaDraw
}) {
  if (items.length === 0) return null
  const kept =
    media === undefined
      ? []
      : items.flatMap(item =>
          (item.media ?? []).map((one, at) => ({
            key: `${String(item.ordinal)}:${String(at)}:${one.ref.digest}`,
            content: media(one.kind, one),
          })),
        )
  return (
    <>
      <ol aria-label="子调用" className="omne-process-facts" {...toolCallChildren.props}>
        {items.map(item => (
          <li key={item.ordinal} className="omne-process-row" data-child-state={item.state}>
            <span className="omne-process-term">{item.ordinal}</span>
            <span className="omne-process-term">
              {item.command === null ? item.tool : `${item.tool} ${item.command}`}
            </span>
            <span className="omne-process-intent">{item.preview ?? NOT_KEPT}</span>
            <ChildState state={item.state} />
          </li>
        ))}
        {more === 0 ? null : <li className="omne-process-row">还有 {more} 个没有列出</li>}
      </ol>
      {kept.length === 1 ? kept[0]!.content : null}
      {kept.length > 1 ? <MediaPile label={`${String(kept.length)} 张图`} items={kept} /> : null}
    </>
  )
}

/** The positions under a call while Tool keeps them; a call with none, or one not read, draws nothing. */
export function CallChildren({
  store,
  tenant,
  reference,
  over = false,
  media,
}: {
  readonly store: CallChildrenStore
  readonly tenant: string
  readonly reference: string
  readonly over?: boolean
  readonly media?: ChildMediaDraw
}) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, reference, listener),
    [store, tenant, reference],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, reference))
  useEffect(() => {
    if (over) store.over(tenant, reference)
  }, [store, tenant, reference, over])
  return view.kind === 'listed' ? (
    <ChildrenList items={view.items} {...(media === undefined ? {} : { media })} />
  ) : null
}
