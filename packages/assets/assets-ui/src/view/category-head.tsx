import { Button, DisclosureContent, reachable } from '@omne-harness/ui-kit'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
} from 'react'
import type { CategoryGovernance } from '../model/governance.ts'
import { assetsCategoryCreate, assetsCategoryHead } from '../parts.ts'
import { CreateForm } from './create-form.tsx'

/** The form under 新建: the one the category gives, else the generic form it is handed. */
export type CreateFormSlot = (category: string, generic: ReactNode) => ReactNode

type HeadProps = Readonly<{
  view: CategoryGovernance
  category: string
  label: string
  createForm: CreateFormSlot
}>

/** How many times the person has left the page the heads are on: a form open then is shut. */
export type PageLeaves = Readonly<{ count(): number; subscribe(listener: () => void): () => void }>

export const PageLeavesContext = createContext<PageLeaves>({
  count: () => 0,
  subscribe: () => () => undefined,
})

const rowOf = (name: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(`[data-asset-row="${CSS.escape(name)}"]`)].find(
    reachable,
  )

/** A creation that went through with nothing left to do, or a leave of the page, shuts the form; the new row takes focus when it arrives. */
function useShutAfter(
  view: CategoryGovernance,
  snapshot: ReturnType<CategoryGovernance['getSnapshot']>,
  shut: () => void,
): void {
  const leaves = useContext(PageLeavesContext)
  const left = useSyncExternalStore(leaves.subscribe, leaves.count)
  const seen = useRef(left)
  const arriving = useRef<string | null>(null)
  const done =
    snapshot.kind === 'read' &&
    snapshot.creating.kind === 'done' &&
    snapshot.creating.steps !== true &&
    snapshot.creating.notice === undefined
      ? snapshot.creating
      : null
  useEffect(() => {
    if (left === seen.current && done === null) return
    seen.current = left
    arriving.current = done?.name ?? null
    shut()
    view.dismissCreate()
  }, [left, done, view, shut])
  useEffect(() => {
    const name = arriving.current
    const row = name === null ? undefined : rowOf(name)
    if (row === undefined) return
    arriving.current = null
    row.focus()
  })
}

/** The head of every pane of a category, its own page or the generic one: its name, and 新建 when it can be made here. */
export function CategoryHead({ view, category, label, createForm }: HeadProps): JSX.Element {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const [creating, setCreating] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  // Opened by hand, the form takes focus in its first field; closed, focus stays on 新建.
  useEffect(() => {
    if (creating) form.current?.querySelector<HTMLElement>('input:not([hidden]),textarea')?.focus()
  }, [creating])
  const toggle = useRef<HTMLButtonElement>(null)
  const shut = useCallback(() => {
    setCreating(false)
    if (form.current?.contains(document.activeElement) === true) toggle.current?.focus()
  }, [])
  useShutAfter(view, snapshot, shut)
  const creation =
    snapshot.kind === 'read' && snapshot.creation?.kind !== 'none' ? snapshot.creation : null
  const entries =
    snapshot.kind === 'read' && snapshot.assets.kind === 'read' ? snapshot.assets.entries : null
  const listed = (name: string) => entries?.some(each => each.row.name === name) ?? false
  return (
    <>
      <header className="assets-category-head" {...assetsCategoryHead.props}>
        <h2 className="assets-category-title" tabIndex={-1}>
          {label}
        </h2>
        {creation !== null && (
          <Button
            ref={toggle}
            variant={creating ? 'ghost' : 'outline'}
            aria-expanded={creating}
            {...assetsCategoryCreate.props}
            onClick={() => {
              if (creating) view.dismissCreate()
              setCreating(!creating)
            }}
          >
            {creating ? '收起' : '新建'}
          </Button>
        )}
      </header>
      {creation !== null && (
        <DisclosureContent open={creating}>
          <div ref={form}>
            {creating &&
              snapshot.kind === 'read' &&
              createForm(
                category,
                <CreateForm
                  view={view}
                  creation={creation}
                  hint={snapshot.hint}
                  creating={snapshot.creating}
                  listed={listed}
                />,
              )}
          </div>
        </DisclosureContent>
      )}
    </>
  )
}
