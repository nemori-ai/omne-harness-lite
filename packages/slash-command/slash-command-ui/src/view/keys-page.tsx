import {
  chordLabel,
  chordOf,
  judgeBinding,
  keymapOf,
  type ActionItem,
  type KeymapRow,
} from '@omne-harness/shell-contract'
import {
  CommandsIcon,
  DirectorySearch,
  EditIcon,
  IconButton,
  InlineConfirm,
  InlineNotice,
  KeyCap,
  PageColumn,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableRow,
  UndoIcon,
  ValuePill,
} from '@omne-harness/ui-kit'
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyBindings } from '../model/bindings.ts'

type Actions = Readonly<{
  items(): readonly ActionItem[]
  subscribe(listener: () => void): () => void
}>

type KeysNow = Readonly<{
  now(): Readonly<Record<string, string | null>>
  subscribe(listener: () => void): () => void
}>

const UNLISTED = '打开一段会话才列得出：这一组的命令随会话而定'

const GROUPS: readonly (readonly [string, (action: ActionItem) => boolean, string?])[] = [
  ['系统命令', action => action.kind === 'command' && action.group === '系统命令', UNLISTED],
  ['提示词命令', action => action.kind === 'command' && action.group === '提示词命令', UNLISTED],
  ['控制', action => action.kind === 'control'],
  ['界面动作', action => action.kind === 'ui'],
]
const BLOCK_ABOVE = { paddingTop: 'var(--omne-space-block)' } as const

const slashOf = (action: ActionItem): string =>
  action.slash ?? `/${action.id.slice(action.id.lastIndexOf('.') + 1)}`

type Asking =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'key'; action: ActionItem }>
  | Readonly<{ kind: 'which' }>
type Told =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'refused'; action: string; why: string; swap?: () => void }>
  | Readonly<{ kind: 'found'; text: string }>

/** Waits for one key in the capture phase, ahead of the dispatcher; Escape gives up. */
function useOneKey(asking: Asking, mac: boolean, take: (chord: string | null) => void): void {
  useEffect(() => {
    if (asking.kind === 'idle') return
    const onKey = (event: KeyboardEvent): void => {
      if (event.isComposing) return
      const chord = chordOf(event, mac)
      if (chord === null) return
      event.preventDefault()
      event.stopPropagation()
      take(chord === 'Escape' ? null : chord)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [asking, mac, take])
}

const SPOKEN: Readonly<Record<string, string>> = {
  Mod: 'Command',
  Ctrl: 'Control',
  Alt: 'Option',
  Enter: 'Return',
}

/** A chord as a screen reader says it: Command K, not the glyphs. */
const spokenChord = (chord: string, mac: boolean): string =>
  chord
    .split('+')
    .map(part => (mac ? (SPOKEN[part] ?? part) : part === 'Mod' ? 'Ctrl' : part))
    .join(' ')

/** One cap for each key held, then the key pressed. */
const capsOf = (chord: string, mac: boolean): readonly string[] =>
  mac
    ? (chordLabel(chord, mac).match(/[⌘⌃⌥⇧]|[^⌘⌃⌥⇧]+/gu) ?? [])
    : chordLabel(chord, mac).split('+')

function SpokenChord({ chord, mac }: { readonly chord: string; readonly mac: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="inline-flex gap-1">
        {capsOf(chord, mac).map(cap => (
          <KeyCap key={cap}>{cap}</KeyCap>
        ))}
      </span>
      <span className="sr-only">{spokenChord(chord, mac)}</span>
    </>
  )
}

type Row = Readonly<{
  action: ActionItem
  keyed: KeymapRow | undefined
  changed: boolean
  waiting: boolean
  mac: boolean
  onRebind: () => void
  onReset: () => void
}>

// Both stand in one grid cell, so the column is as wide as the wider: asking for a key moves nothing.
const STACKED = { gridArea: '1 / 1' } as const
const shownIf = (on: boolean) => ({ ...STACKED, visibility: on ? 'visible' : 'hidden' }) as const

function KeyOfRow({ keyed, waiting, mac }: Pick<Row, 'keyed' | 'waiting' | 'mac'>) {
  return (
    <span style={{ display: 'inline-grid' }}>
      <span style={shownIf(!waiting)}>
        {keyed === undefined ? (
          <span className="text-ink-muted">未设</span>
        ) : (
          <SpokenChord chord={keyed.chord} mac={mac} />
        )}
      </span>
      <span className="text-ink-muted" style={shownIf(waiting)} data-waiting={waiting}>
        按新键…（Esc 放弃）
      </span>
    </span>
  )
}

function ActionRow({ action, keyed, changed, waiting, mac, onRebind, onReset }: Row) {
  return (
    <TableRow aria-busy={waiting || undefined}>
      <TableCell>
        <code>{slashOf(action)}</code>
      </TableCell>
      <TableCell>{action.title}</TableCell>
      <TableCell>
        <KeyOfRow keyed={keyed} waiting={waiting} mac={mac} />
        {changed ? <ValuePill>改过</ValuePill> : null}
      </TableCell>
      <TableCell>
        {action.kind === 'command' ? null : (
          <IconButton label="改键" size="icon-compact" data-rebind={action.id} onClick={onRebind}>
            <EditIcon aria-hidden="true" />
          </IconButton>
        )}
        {changed ? (
          <IconButton label="恢复缺省" size="icon-compact" onClick={onReset}>
            <UndoIcon aria-hidden="true" />
          </IconButton>
        ) : null}
      </TableCell>
    </TableRow>
  )
}

/** The look-up asked from the header answers under it; a row's own key is asked and refused in that row. */
function Notices({
  asking,
  told,
  dismiss,
}: {
  readonly asking: Asking
  readonly told: Told
  readonly dismiss: () => void
}) {
  return (
    <>
      {asking.kind === 'which' ? (
        <InlineNotice tone="info" title="请按一个键">
          Esc 放弃。
        </InlineNotice>
      ) : null}
      {told.kind === 'found' ? (
        <InlineNotice tone="neutral" title={told.text} onDismiss={dismiss} />
      ) : null}
    </>
  )
}

function Refusal({ told, dismiss }: { readonly told: Told; readonly dismiss: () => void }) {
  if (told.kind !== 'refused') return null
  return (
    <TableRow>
      <TableCell colSpan={4}>
        <InlineNotice
          tone="caution"
          title={told.why}
          {...(told.swap === undefined ? {} : { action: { label: '换过来', onClick: told.swap } })}
          onDismiss={dismiss}
        />
      </TableCell>
    </TableRow>
  )
}

/** What one key pressed for a row or for a look-up comes to: a change, a refusal that may swap, or who holds it. */
function useKeyAnswers(
  all: readonly ActionItem[],
  bindings: KeyBindings,
  keys: KeysNow,
  mac: boolean,
  backTo: (action: string) => void,
) {
  const changes = useSyncExternalStore(bindings.subscribe, bindings.changes)
  const now = useSyncExternalStore(keys.subscribe, keys.now)
  const [asking, setAsking] = useState<Asking>({ kind: 'idle' })
  const [told, setTold] = useState<Told>({ kind: 'none' })
  const keymap = keymapOf(all, { ...now, ...changes }, mac)
  const keyOf = (id: string): KeymapRow | undefined => keymap.find(row => row.action === id)
  const give = (action: ActionItem, chord: string): void => {
    const judged = judgeBinding(
      keymap,
      action,
      chord,
      id => all.find(each => each.id === id)?.title,
      key => chordLabel(key, mac),
    )
    if (judged.ok) return void bindings.change({ ...changes, [action.id]: judged.chord })
    const { clash } = judged
    const mine = keyOf(action.id)?.chord ?? null
    const swap = (other: string) => () => {
      void bindings.change({ ...changes, [action.id]: chord, [other]: mine })
      setTold({ kind: 'none' })
      backTo(action.id)
    }
    setTold({
      kind: 'refused',
      action: action.id,
      why: judged.why,
      ...(clash === undefined ? {} : { swap: swap(clash) }),
    })
  }
  const holders = (chord: string): string => {
    const held = keymap.filter(row => row.chord === chord).map(row => row.action)
    const names = held.map(id => all.find(action => action.id === id)?.title ?? id)
    return `${chordLabel(chord, mac)}：${names.length === 0 ? '没有绑到任何命令' : names.join('、')}`
  }
  useOneKey(asking, mac, chord => {
    const now = asking
    setAsking({ kind: 'idle' })
    if (chord === null) return
    if (now.kind === 'key') give(now.action, chord)
    if (now.kind === 'which') setTold({ kind: 'found', text: holders(chord) })
  })
  const reset = (id: string): void => {
    const { [id]: _gone, ...rest } = changes
    void bindings.change(rest)
  }
  return { changes, asking, setAsking, told, setTold, keyOf, reset }
}

export function KeysPage({
  actions,
  bindings,
  keys,
  mac,
}: {
  readonly actions: Actions
  readonly bindings: KeyBindings
  readonly keys: KeysNow
  readonly mac: boolean
}) {
  const all = useSyncExternalStore(actions.subscribe, actions.items)
  const state = useSyncExternalStore(bindings.subscribe, bindings.state)
  const root = useRef<HTMLDivElement>(null)
  const backTo = (id: string): void =>
    root.current?.querySelector<HTMLElement>(`[data-rebind="${CSS.escape(id)}"]`)?.focus()
  const { changes, asking, setAsking, told, setTold, keyOf, reset } = useKeyAnswers(
    all,
    bindings,
    keys,
    mac,
    backTo,
  )
  const dismiss = (): void => setTold({ kind: 'none' })
  const [sought, setSought] = useState('')
  const wanted = sought.trim().toLowerCase()
  const found = all.filter(action =>
    `${slashOf(action)} ${action.title}`.toLowerCase().includes(wanted),
  )
  return (
    <PageColumn ref={root}>
      <PageHeader
        title="命令与快捷键"
        {...(state.kind === 'unsaved' && { description: state.why })}
        actions={
          <>
            <DirectorySearch
              value={sought}
              onChange={setSought}
              label="按命令或做什么找"
              clearLabel="清空"
            />
            <IconButton label="按一个键查它绑在哪" onClick={() => setAsking({ kind: 'which' })}>
              <CommandsIcon aria-hidden="true" />
            </IconButton>
            <InlineConfirm
              tone="default"
              aria-label="全部恢复缺省"
              disabled={Object.keys(changes).length === 0}
              confirmLabel={`恢复 ${String(Object.keys(changes).length)} 处改过的键`}
              onConfirm={() => void bindings.change({})}
            >
              <UndoIcon aria-hidden="true" />
            </InlineConfirm>
          </>
        }
      />
      <Notices asking={asking} told={told} dismiss={dismiss} />
      <Table>
        {GROUPS.map(([group, belongs, unlisted], at) => {
          const members = found.filter(belongs)
          if (members.length === 0 && (unlisted === undefined || wanted !== '')) return null
          return (
            <TableBody key={group} aria-label={group}>
              <tr>
                <td colSpan={4} style={at === 0 ? undefined : BLOCK_ABOVE}>
                  <h2 className="omne-section-title">{group}</h2>
                </td>
              </tr>
              {members.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-ink-muted">
                    {unlisted}
                  </TableCell>
                </TableRow>
              ) : null}
              {members.map(action => (
                <Fragment key={action.id}>
                  <ActionRow
                    action={action}
                    keyed={keyOf(action.id)}
                    changed={Object.hasOwn(changes, action.id)}
                    waiting={asking.kind === 'key' && asking.action.id === action.id}
                    mac={mac}
                    onRebind={() => {
                      setTold({ kind: 'none' })
                      setAsking({ kind: 'key', action })
                    }}
                    onReset={() => reset(action.id)}
                  />
                  {told.kind === 'refused' && told.action === action.id ? (
                    <Refusal told={told} dismiss={dismiss} />
                  ) : null}
                </Fragment>
              ))}
            </TableBody>
          )
        })}
      </Table>
      {found.length === 0 && wanted !== '' ? (
        <p className="text-ink-muted" role="status">
          没有找到「{sought.trim()}」。
        </p>
      ) : null}
    </PageColumn>
  )
}
