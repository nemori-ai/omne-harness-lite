import { LoadingIndicator, MediaPile, StateWord, type StateLabel } from '@omne-harness/ui-kit'
import type { ToolCallChild } from '@omne-harness/tool-protocol'
import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { toolCallChildren } from '../parts.ts'
import type { CallChildrenStore } from '../model/call-children.ts'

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

/** The positions under a call, one row each by ordinal; a call with none, or one not read, draws nothing.
 * The media their results keep for a person stand under the rows, piled when there are several. */
export function CallChildren({
  store,
  tenant,
  reference,
  media,
}: {
  readonly store: CallChildrenStore
  readonly tenant: string
  readonly reference: string
  readonly media?: ChildMediaDraw
}) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, reference, listener),
    [store, tenant, reference],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, reference))
  if (view.kind !== 'listed' || view.items.length === 0) return null
  const kept =
    media === undefined
      ? []
      : view.items.flatMap(item =>
          (item.media ?? []).map((one, at) => ({
            key: `${String(item.ordinal)}:${String(at)}:${one.ref.digest}`,
            content: media(one.kind, one),
          })),
        )
  return (
    <>
      <ol aria-label="子调用" className="omne-process-facts" {...toolCallChildren.props}>
        {view.items.map(item => (
          <li key={item.ordinal} className="omne-process-row" data-child-state={item.state}>
            <span className="omne-process-term">{item.ordinal}</span>
            <span className="omne-process-term">
              {item.command === null ? item.tool : `${item.tool} ${item.command}`}
            </span>
            <span className="omne-process-intent">{item.preview}</span>
            <ChildState state={item.state} />
          </li>
        ))}
      </ol>
      {kept.length === 1 ? kept[0]!.content : null}
      {kept.length > 1 ? <MediaPile label={`${String(kept.length)} 张图`} items={kept} /> : null}
    </>
  )
}
