import { GlideMenu, NamedIcon } from '@omne-harness/ui-kit'
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import type { HistoryEntry } from '../model/content.ts'
import { MentionFinder, type MentionKey, type MentionMenu } from '../model/mention-finder.ts'
import { groupOf, whyHere, type AtHand, type Option } from '../model/mention-list.ts'
import { pointedBefore } from '../model/pointed-before.ts'
import type { PointingPorts } from '../model/pointing-ports.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { Words } from '../model/words.ts'
import { LookingContext } from './looking-chip.tsx'
import type { WordsEditor } from './words-editor.ts'

export const PointingContext = createContext<PointingPorts | null>(null)

const MOST_RECENT = 32
const KEYS: Readonly<Record<string, MentionKey>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  Tab: 'tab',
  Enter: 'enter',
  Escape: 'escape',
  '/': 'slash',
  Backspace: 'backspace',
}

export const mentionKeyOf = (event: KeyboardEvent): MentionKey | undefined =>
  event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ? undefined : KEYS[event.key]

const latestOnce = (things: readonly AtHand[]): readonly AtHand[] =>
  [
    ...new Map(
      things
        .toReversed()
        .map(thing => [JSON.stringify([thing.source, thing.identity]), thing] as const),
    ).values(),
  ]
    .toReversed()
    .slice(0, MOST_RECENT)

type Finding = Readonly<{
  field: RefObject<WordsEditor | null>
  driver: SessionDriver
  scope: string | undefined
  session: string
  words: Words
  entries: readonly HistoryEntry[]
}>

const CLOSED = { subscribe: () => () => undefined, read: () => null }

export function useMentionFinder(finding: Finding) {
  const { field, driver, scope, session } = finding
  const ports = useContext(PointingContext)
  const desk = useContext(LookingContext)
  const latest = useRef({ ...finding, ports, desk })
  latest.current = { ...finding, ports, desk }
  const [finder, setFinder] = useState<MentionFinder | null>(null)
  useEffect(() => {
    if (scope === undefined) return undefined
    const at = { tenant: scope, session }
    const opened = new MentionFinder(
      {
        find: asked => driver.findMentions(session, asked),
        locate: named => driver.locateMention(session, named),
        recent: () => {
          const { ports: known, desk: seen, entries, words } = latest.current
          const open = seen?.open() ?? null
          return latestOnce([
            ...(open === null ? [] : [{ ...open, why: 'open' } as const]),
            ...(known?.changed(at) ?? []).map(each => ({ ...each, why: 'changed' }) as const),
            ...pointedBefore(entries, words).map(each => ({ ...each, why: 'pointed' }) as const),
          ])
        },
        used: () => latest.current.ports?.used(scope) ?? [],
        attach: async (target, name) =>
          (await latest.current.ports?.attach(at, target, name)) ?? false,
      },
      {
        point: (from, was, pointed) => field.current?.pointAt(from, was, pointed),
        rewrite: (from, to, text) => field.current?.rewriteAt(from, to, text),
        version: (pointed, version) => field.current?.version(pointed, version),
      },
    )
    setFinder(opened)
    return () => {
      setFinder(null)
      opened.close()
    }
  }, [field, driver, scope, session])
  const held = finder ?? CLOSED
  return { finder, menu: useSyncExternalStore(held.subscribe, held.read) }
}

const rowId = (menu: string, at: number): string => `${menu}-pointed-${String(at)}`

/** The row the list stands on, as the field names it to a screen reader. */
export function selectedRow(id: string, { options, selected }: MentionMenu): string | undefined {
  const at = options.findIndex(option => option.id === selected)
  return at === -1 ? undefined : rowId(id, at)
}

function Row({ option }: Readonly<{ option: Option }>) {
  const { icon, name, directory, workspace } = option.thing
  const why = whyHere(option)
  const where = [workspace === name ? null : workspace, directory].filter(
    each => each !== null && each !== '' && each !== '.',
  )
  return (
    <>
      <NamedIcon name={icon} aria-hidden="true" />
      <span className="omne-mention-name">{name}</span>
      <span data-where="" title={where.join(' / ')}>
        {where.join(' / ')}
      </span>
      {why === null ? null : <span data-hint="">{why}</span>}
    </>
  )
}

/** What a person can point at, as they look for it: the focus stays in the field. */
export function MentionList({
  menu,
  id,
  onTake,
}: Readonly<{ menu: MentionMenu; id: string; onTake: (option: string) => void }>) {
  const { options, selected, note, isBusy } = menu
  return (
    <div className="omne-composer-menu omne-mention-menu" aria-busy={isBusy || undefined}>
      <GlideMenu activeId={selectedRow(id, menu)}>
        <ul id={id} role="listbox" aria-label="能指给 agent 的">
          {options.map((option, at) => {
            const group = groupOf(option)
            const before = options[at - 1]
            const isFirst = before === undefined || groupOf(before) !== group
            return (
              <Fragment key={option.id}>
                {group === null || !isFirst ? null : (
                  <li role="presentation" data-group="">
                    {group}
                  </li>
                )}
                <li
                  id={rowId(id, at)}
                  role="option"
                  aria-selected={option.id === selected}
                  data-glide-row=""
                  data-selected={option.id === selected}
                  onMouseDown={event => {
                    event.preventDefault()
                    onTake(option.id)
                  }}
                >
                  <Row option={option} />
                </li>
              </Fragment>
            )
          })}
        </ul>
      </GlideMenu>
      {note === null ? null : <p role="status">{note}</p>}
    </div>
  )
}

/** Has the row the list stands on in sight. */
export function useRowInSight(row: string | undefined): void {
  useEffect(() => {
    if (row !== undefined) document.getElementById(row)?.scrollIntoView?.({ block: 'nearest' })
  }, [row])
}
