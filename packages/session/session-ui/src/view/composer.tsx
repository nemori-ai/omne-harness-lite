import type { KeyPress, Reader } from '@omne-harness/shell-contract'
import { Button, GlideMenu, reachable, Textarea } from '@omne-harness/ui-kit'
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  NO_ASSIST,
  type Assist,
  type AssistAnswer,
  type AssistKey,
  type ComposerAssistant,
  type ComposerHelper,
} from '../model/composer-assistant.ts'
import { stopFace } from '../model/composer.ts'
import type { ComposerDraftStore } from '../model/composer-drafts.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import { underWay, type Open } from '../model/session-machine.ts'
import { sessionComposer, sessionComposerInput } from '../parts.ts'
import { isForTheSystem, mentionOf } from '../model/looking-at.ts'
import type { ComposerHandles, SendWay } from '../model/composer-handles.ts'
import { ComposerActionSlot } from './composer-action-slot.tsx'
import { Attached } from './given-back.tsx'
import { callOpen } from '../model/live-call.ts'
import { PartDrawContext } from './part-draw.ts'
import { LookingChip, useLookingAt } from './looking-chip.tsx'
import { SendWays } from './send-ways.tsx'
import { AGENT_NAME } from './side-frame.tsx'

const KEYS: Readonly<Record<string, AssistKey>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  Tab: 'tab',
  Enter: 'enter',
  Escape: 'escape',
}
const NOBODY: Reader<ComposerAssistant> = { get: () => undefined, subscribe: () => () => {} }
const IDLE = { subscribe: () => () => {}, read: () => NO_ASSIST }

const placeholderOf = (waiting: number): string =>
  waiting > 0 ? `发消息给${AGENT_NAME}，不算回答上面的问题` : `发消息给${AGENT_NAME}`

/** The helper of this composer while there is an assistant and a tenant; none otherwise. */
function useHelper(
  reader: Reader<ComposerAssistant>,
  scope: string | undefined,
  session: string,
): ComposerHelper | null {
  const assistant = useSyncExternalStore(reader.subscribe, reader.get)
  const [helper, setHelper] = useState<ComposerHelper | null>(null)
  useEffect(() => {
    if (assistant === undefined || scope === undefined) {
      setHelper(null)
      return undefined
    }
    const opened = assistant.open(scope, session)
    setHelper(opened)
    return () => opened.close()
  }, [assistant, scope, session])
  return helper
}

/** Tells the helper once of each input the server refused for a reason. */
function useRefusals(state: Open, helper: ComposerHelper | null): void {
  const told = useRef(new Set<string>())
  useEffect(() => {
    for (const input of state.inputs) {
      const reason = input.status === 'refused' ? input.notice?.reason : undefined
      if (reason === undefined || told.current.has(input.acceptId)) continue
      told.current.add(input.acceptId)
      helper?.refused(reason)
    }
  }, [state.inputs, helper])
}

function Marks({ text, assist }: { readonly text: string; readonly assist: Assist }) {
  const parts: ReactNode[] = []
  let at = 0
  for (const mark of assist.marks) {
    if (mark.from < at) continue
    parts.push(text.slice(at, mark.from))
    parts.push(
      <mark key={mark.from} data-tone={mark.tone} title={mark.label}>
        {text.slice(mark.from, mark.to)}
      </mark>,
    )
    at = mark.to
  }
  parts.push(text.slice(at))
  return (
    <>
      {parts.map((part, n) => (
        <Fragment key={n}>{part}</Fragment>
      ))}
      {assist.ghost === '' ? null : <span data-ghost="">{assist.ghost}</span>}
      {'​'}
    </>
  )
}

const optionId = (menu: string, at: number): string => `${menu}-${String(at)}`

function Menu({
  assist,
  id,
  onTake,
}: {
  readonly assist: Assist
  readonly id: string
  readonly onTake: (at: number) => void
}) {
  const menu = assist.menu
  if (menu === null) return null
  return (
    <div className="omne-composer-menu">
      <GlideMenu activeId={menu.items.length === 0 ? undefined : optionId(id, menu.selected)}>
        <ul id={id} role="listbox" aria-label="能点名的">
          {menu.items.map((item, n) => (
            <Fragment key={item.id}>
              {item.kind === menu.items[n - 1]?.kind ? null : (
                <li role="presentation" data-group="">
                  {item.kind}
                </li>
              )}
              <li
                id={optionId(id, n)}
                role="option"
                aria-selected={n === menu.selected}
                aria-disabled={item.unavailable !== null}
                data-glide-row=""
                data-selected={n === menu.selected}
                onMouseDown={event => {
                  event.preventDefault()
                  onTake(n)
                }}
              >
                <code>{item.label}</code>
                <span title={item.title}>{item.title}</span>
                {item.unavailable === null ? null : <span data-why="">{item.unavailable}</span>}
              </li>
            </Fragment>
          ))}
        </ul>
      </GlideMenu>
      <p>{menu.note}</p>
    </div>
  )
}

/** Why the words cannot go as they are, with the way to send them as plain words; hidden while the menu is open. */
function Blocked({
  assist,
  onLiteral,
}: {
  readonly assist: Assist
  readonly onLiteral: () => void
}) {
  if (assist.blocked === null || assist.menu !== null) return null
  return (
    <p className="omne-composer-blocked" role="status">
      {assist.blocked}
      <Button type="button" variant="link" size="compact" onClick={onLiteral}>
        按原样发送
      </Button>
    </p>
  )
}

const CONTROLS =
  'button, a, input, textarea, select, label, [role], [tabindex], .omne-composer-menu'

export type ComposerProps = Readonly<{
  state: Open
  claim?: boolean
  driver: SessionDriver
  scope: string | undefined
  status: ReactNode
  waiting: number
  call?: ReactNode
  drafts: ComposerDraftStore
  attachments: (session: string, draft: string) => ReactNode
  assistant?: Reader<ComposerAssistant>
  workspaces?: ReactNode
}>

/** The module's side of the composer's keys: where it shows itself, and which way a key sends now. */
export type ComposerKeys = Readonly<{
  handles: ComposerHandles
  wayOf: (press: KeyPress) => SendWay | null
  keyOf: (action: string) => string | null
}>

/** Without it plain Enter sends and no action reaches the composer. */
export const ComposerKeysContext = createContext<ComposerKeys | null>(null)

type Latest = Readonly<{
  sendAs: (way: SendWay) => true | string
  write: (next: string, caret: number) => void
  say: (words: string) => void
  text: string
}>

/** Puts the caret where a write asked once that write is drawn, in the same task, so no keystroke comes between. */
function useCaret(field: RefObject<HTMLTextAreaElement | null>) {
  const pending = useRef<Readonly<{ text: string; caret: number }> | null>(null)
  useLayoutEffect(() => {
    const want = pending.current
    pending.current = null
    if (want !== null && field.current?.value === want.text)
      field.current.setSelectionRange(want.caret, want.caret)
  })
  return (text: string, caret: number): void => {
    if (field.current?.value !== text) pending.current = { text, caret }
    else field.current.setSelectionRange(caret, caret)
  }
}

function useComposerHandle(
  keys: ComposerKeys | null,
  session: string,
  field: RefObject<HTMLTextAreaElement | null>,
  now: Latest,
): void {
  const latest = useRef(now)
  latest.current = now
  useEffect(
    () =>
      keys?.handles.show({
        session,
        reachable: () => reachable(field.current),
        focus: () => field.current?.focus(),
        insert: words => {
          const { text, write } = latest.current
          const at = field.current?.selectionStart ?? text.length
          write(text.slice(0, at) + words + text.slice(at), at + words.length)
        },
        send: way => latest.current.sendAs(way),
        write: words => {
          const { text, write } = latest.current
          const next = `${words}${text.trimStart()}`
          field.current?.focus()
          write(next, next.length)
        },
        putBack: words => {
          const { text, write } = latest.current
          const rest =
            text.trim() === '' || words === '' ? text.trimStart() : `\n\n${text.trimStart()}`
          field.current?.focus()
          write(words + rest, words.length)
        },
        say: words => latest.current.say(words),
      }),
    [keys, session, field],
  )
}

function useClaim(field: RefObject<HTMLTextAreaElement | null>, claim: boolean): void {
  useEffect(() => {
    const active = document.activeElement
    if (claim && (active === null || active.contains(field.current))) field.current?.focus()
  }, [field, claim])
}

function focusFromCard(
  event: MouseEvent<HTMLFormElement>,
  field: HTMLTextAreaElement | null,
): void {
  const control = event.target instanceof Element ? event.target.closest(CONTROLS) : null
  if (!(event.target instanceof Element) || event.currentTarget.contains(control)) return
  event.preventDefault()
  field?.focus()
}

function useCallOpen(entries: Open['content']['entries']): boolean {
  return useMemo(() => callOpen(entries), [entries])
}

function useHelped(assistant: Reader<ComposerAssistant>, scope: string | undefined, state: Open) {
  const helper = useHelper(assistant, scope, state.session)
  const held = helper ?? IDLE
  const assist = useSyncExternalStore(held.subscribe, held.read)
  useRefusals(state, helper)
  return { helper, assist }
}

function useAlongside(assist: Assist) {
  const { desk, now } = useLookingAt()
  const looking = isForTheSystem(assist.seen?.command) ? null : now
  return {
    chip: looking === null ? null : <LookingChip now={looking} leaveOut={() => desk?.leaveOut()} />,
    take() {
      desk?.sent()
      return looking === null ? undefined : [mentionOf(looking)]
    },
  }
}

export function Composer({
  state,
  claim = false,
  driver,
  scope,
  status,
  waiting,
  call = null,
  drafts,
  attachments,
  assistant = NOBODY,
  workspaces = null,
}: ComposerProps) {
  const keys = useContext(ComposerKeysContext)
  const drawer = useContext(PartDrawContext)
  const { session } = state
  const running = underWay(state.run)
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const place = useCaret(field)
  const layer = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(session))
  useEffect(() => () => drafts.drop(session), [drafts, session])
  const { helper, assist } = useHelped(assistant, scope, state)
  const alongside = useAlongside(assist)
  const canSend =
    draft.ready &&
    assist.blocked === null &&
    (text.trim().length > 0 || draft.attachments.length > 0)
  const write = (next: string, caret: number) => {
    setText(next)
    helper?.input(next, caret)
    place(next, caret)
  }
  const send = (words: string, seen = assist.seen, how?: SendWay) => {
    const way = how === 'send' ? undefined : how
    void driver.send(words, drafts.take(session), seen ?? undefined, way, alongside.take())
    setText('')
    helper?.input('', 0)
  }
  const sendAs = (way: SendWay): true | string => {
    if (!canSend) return assist.blocked ?? '没有要发的内容'
    send(text, assist.seen, way)
    return true
  }
  const submit = () => void sendAs('send')
  const say = (words: string) => void driver.send(words, [], undefined)
  useComposerHandle(keys, session, field, { sendAs, write, say, text })
  useClaim(field, claim)
  const follow = (answer: AssistAnswer) => {
    if (answer.kind === 'edit') write(answer.text, answer.caret)
    if (answer.kind === 'send') submit()
  }
  const helped = (event: KeyboardEvent<HTMLTextAreaElement>, plainEnter: boolean): boolean => {
    const key = KEYS[event.key]
    if (key === undefined || helper === null || (event.key === 'Enter' && !plainEnter)) return false
    const answer = helper.key(key)
    if (answer.kind === 'pass') return false
    event.preventDefault()
    follow(answer)
    return true
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    const plainEnter = event.key === 'Enter' && !event.shiftKey
    if (helped(event, plainEnter)) return
    const way = keys === null ? (plainEnter ? 'send' : null) : keys.wayOf(event.nativeEvent)
    if (way === null) return
    event.preventDefault()
    void sendAs(way)
  }
  const keyOf = (action: string): string | null => keys?.keyOf(action) ?? null
  const builtIn = () => (
    <form
      className="omne-composer"
      {...sessionComposer.props}
      onMouseDown={event => focusFromCard(event, field.current)}
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      <Menu assist={assist} id={menuId} onTake={at => helper !== null && follow(helper.take(at))} />
      <div className="omne-composer-field">
        <div className="omne-composer-marks" aria-hidden="true">
          <div ref={layer}>
            <Marks text={text} assist={assist} />
          </div>
        </div>
        <Textarea
          {...sessionComposerInput.props}
          ref={field}
          aria-label="输入消息"
          aria-controls={assist.menu === null ? undefined : menuId}
          aria-expanded={assist.menu !== null}
          aria-activedescendant={
            assist.menu === null || assist.menu.items.length === 0
              ? undefined
              : optionId(menuId, assist.menu.selected)
          }
          placeholder={placeholderOf(waiting)}
          rows={1}
          value={text}
          onChange={event => {
            setText(event.target.value)
            helper?.input(event.target.value, event.target.selectionStart)
          }}
          onSelect={() => helper?.input(text, field.current?.selectionStart ?? text.length)}
          onScroll={event => {
            const top = event.currentTarget.scrollTop
            if (layer.current !== null)
              layer.current.style.transform = `translateY(${String(-top)}px)`
          }}
          onCompositionStart={() => helper?.composing(true)}
          onCompositionEnd={event => {
            helper?.input(event.currentTarget.value, event.currentTarget.selectionStart)
            helper?.composing(false)
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <Blocked assist={assist} onLiteral={() => send(helper?.literal(text) ?? text, null)} />
      <div className="omne-composer-actions">
        {alongside.chip}
        <Attached drafts={drafts} session={session} picked={attachments(session, draft.draft)} />
        <div className="omne-session-status">{status}</div>
        {running ? (
          <SendWays
            keyOf={keyOf}
            canSend={canSend}
            onSend={way => void sendAs(way)}
            onForceStop={() => driver.cancel('force')}
          />
        ) : null}
        {call}
        <ComposerActionSlot
          keyOf={keyOf}
          face={stopFace(state.run)}
          canSend={canSend}
          onStop={() => driver.cancel()}
          inCall={useCallOpen(state.content.entries)}
        />
      </div>
      {workspaces}
    </form>
  )
  if (drawer === null) return builtIn()
  return sessionComposer.draw(drawer, builtIn, { running, empty: text.trim().length === 0 })
}
