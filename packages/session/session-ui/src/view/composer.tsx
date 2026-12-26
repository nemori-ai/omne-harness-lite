import type { KeyPress, Reader } from '@omne-harness/shell-contract'
import { Button, GlideMenu } from '@omne-harness/ui-kit'
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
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
import { isBlank, NO_WORDS, wordsOf } from '../model/words.ts'
import type { WordsEditor } from './words-editor.ts'
import { isReachable, WordsField } from './words-field.tsx'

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
  say: (words: string) => void
}>
type Field = RefObject<WordsEditor | null>

function useComposerHandle(
  keys: ComposerKeys | null,
  session: string,
  field: Field,
  now: Latest,
): void {
  const latest = useRef(now)
  latest.current = now
  useEffect(
    () =>
      keys?.handles.show({
        session,
        reachable: () => isReachable(field),
        focus: () => field.current?.focus(),
        insert: words => field.current?.insert(wordsOf(words)),
        point: pointed => {
          field.current?.focus()
          field.current?.point(pointed)
        },
        send: way => latest.current.sendAs(way),
        write: words => {
          field.current?.focus()
          field.current?.begin(wordsOf(words))
        },
        putBack: words => {
          field.current?.focus()
          field.current?.putBack(wordsOf(words))
        },
        say: words => latest.current.say(words),
      }),
    [keys, session, field],
  )
}

function useClaim(field: Field, claim: boolean): void {
  useEffect(() => {
    const active = document.activeElement
    if (claim && (active === null || active.contains(field.current?.element ?? null)))
      field.current?.focus()
  }, [field, claim])
}

function focusFromCard(event: MouseEvent<HTMLFormElement>, field: WordsEditor | null): void {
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

/** What a screen reader hears of the field, and of the row the menu stands on. */
function fieldAttributes({ menu }: Assist, menuId: string, placeholder: string) {
  const row = menu === null || menu.items.length === 0 ? null : optionId(menuId, menu.selected)
  return {
    ...sessionComposerInput.props,
    'aria-label': '输入消息',
    'aria-placeholder': placeholder,
    'aria-expanded': String(menu !== null),
    'data-control': 'field',
    ...(menu === null ? {} : { 'aria-controls': menuId }),
    ...(row === null ? {} : { 'aria-activedescendant': row }),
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
  const [words, setWords] = useState(NO_WORDS)
  const field = useRef<WordsEditor>(null)
  const menuId = useId()
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(session))
  useEffect(() => () => drafts.drop(session), [drafts, session])
  const { helper, assist } = useHelped(assistant, scope, state)
  const alongside = useAlongside(assist)
  const canSend =
    draft.ready && assist.blocked === null && (!isBlank(words) || draft.attachments.length > 0)
  const send = (text: string, seen = assist.seen, how?: SendWay) => {
    const way = how === 'send' ? undefined : how
    void driver.send(text, drafts.take(session), seen ?? undefined, way, alongside.take())
    field.current?.start(NO_WORDS)
  }
  const sendAs = (way: SendWay): true | string => {
    if (!canSend) return assist.blocked ?? '没有要发的内容'
    send(words.text, assist.seen, way)
    return true
  }
  const submit = () => void sendAs('send')
  const say = (text: string) => void driver.send(text, [], undefined)
  useComposerHandle(keys, session, field, { sendAs, say })
  useClaim(field, claim)
  const follow = (answer: AssistAnswer) => {
    if (answer.kind === 'edit') field.current?.rewrite(answer.text, answer.caret)
    if (answer.kind === 'send') submit()
  }
  const helped = (event: KeyboardEvent, isPlainEnter: boolean): boolean => {
    const key = KEYS[event.key]
    if (key === undefined || helper === null || (event.key === 'Enter' && !isPlainEnter))
      return false
    const answer = helper.key(key)
    if (answer.kind === 'pass') return false
    follow(answer)
    return true
  }
  const pressed = (event: KeyboardEvent): boolean => {
    const isPlainEnter = event.key === 'Enter' && !event.shiftKey
    if (helped(event, isPlainEnter)) return true
    const way = keys === null ? (isPlainEnter ? 'send' : null) : keys.wayOf(event)
    if (way === null) return false
    void sendAs(way)
    return true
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
        <WordsField
          field={field}
          start={NO_WORDS}
          marks={assist.marks}
          ghost={assist.ghost}
          attributes={fieldAttributes(assist, menuId, placeholderOf(waiting))}
          changed={(next, caret) => {
            setWords(next)
            helper?.input(next.text, caret)
          }}
          composing={on => helper?.composing(on)}
          pressed={pressed}
        />
      </div>
      <Blocked
        assist={assist}
        onLiteral={() => send(helper?.literal(words.text) ?? words.text, null)}
      />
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
  return sessionComposer.draw(drawer, builtIn, { running, empty: isBlank(words) })
}
