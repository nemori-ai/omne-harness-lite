import type { KeyPress, Reader } from '@omne-harness/shell-contract'
import {
  createContext,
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
import { useThingDrops } from './thing-drops.ts'
import { PartDrawContext } from './part-draw.ts'
import { LookingChip, useLookingAt } from './looking-chip.tsx'
import { SendWays } from './send-ways.tsx'
import { AGENT_NAME } from './side-frame.tsx'
import {
  isBlank,
  isFull,
  mentionsIn,
  NO_WORDS,
  rewritten,
  TOO_MANY,
  wordsOf,
  type Words,
} from '../model/words.ts'
import type { MentionMenu } from '../model/mention-finder.ts'
import { Blocked, Menu, optionId } from './composer-menu.tsx'
import {
  MentionList,
  mentionKeyOf,
  selectedRow,
  useMentionFinder,
  useRowInSight,
} from './mention-picker.tsx'
import { useChipChecks, type CheckChips } from './chip-checks.ts'
import { useChipMenu } from './chip-menu.tsx'
import { DraftNotes, useKeptDraft } from './kept-draft.tsx'
import type { WordsEditor } from './words-editor.ts'
import { MovedThings } from './moved-things.tsx'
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
  check: CheckChips,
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
        point: (pointed, isLate = false) => {
          if (!isLate) field.current?.focus()
          return field.current?.point(pointed) === true ? true : TOO_MANY
        },
        exchange: (attached, pointed) => {
          field.current?.focus()
          return field.current?.pointInstead(attached, pointed) === true ? true : TOO_MANY
        },
        version: (pointed, version) => field.current?.version(pointed, version),
        send: way => latest.current.sendAs(way),
        write: words => {
          field.current?.focus()
          field.current?.begin(wordsOf(words))
        },
        putBack: words => {
          field.current?.focus()
          field.current?.putBack(words)
          check(
            words.chips.map(({ pointed }) => pointed),
            true,
          )
        },
        check,
        say: words => latest.current.say(words),
      }),
    [keys, session, field, check],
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

function useAlongside(assist: Assist, words: Words) {
  const { chips } = words
  const { desk, now } = useLookingAt()
  const isPointedAt = chips.some(
    ({ pointed }) => pointed.source === now?.source && pointed.identity === now.identity,
  )
  const looking = isPointedAt || isForTheSystem(assist.seen?.command) ? null : now
  return {
    chip:
      looking === null ? null : (
        <LookingChip now={looking} isFull={isFull(words)} leaveOut={() => desk?.leaveOut()} />
      ),
    isDrafted: (identity: string) => desk?.isDrafted(identity) ?? false,
    take() {
      desk?.sent()
      return looking === null || isFull(words) ? [] : [mentionOf(looking)]
    },
  }
}

/** What a screen reader hears of the field, and of the row the menu stands on. */
function fieldAttributes(
  { menu }: Assist,
  found: MentionMenu | null,
  menuId: string,
  placeholder: string,
) {
  const isOpen = menu !== null || found !== null
  const inMenu = menu === null || menu.items.length === 0 ? null : optionId(menuId, menu.selected)
  const row = found === null ? inMenu : (selectedRow(menuId, found) ?? null)
  return {
    ...sessionComposerInput.props,
    role: 'combobox',
    'aria-haspopup': 'listbox',
    'aria-autocomplete': 'list',
    'aria-label': '输入消息',
    'aria-placeholder': placeholder,
    'aria-expanded': String(isOpen),
    'data-control': 'field',
    ...(isOpen ? { 'aria-controls': menuId } : {}),
    ...(row === null ? {} : { 'aria-activedescendant': row }),
  }
}

function helperKeys(helper: ComposerHelper | null, field: Field, submit: () => void) {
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
  return { follow, helped }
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
  const drops = useThingDrops()
  const drawer = useContext(PartDrawContext)
  const { session } = state
  const running = underWay(state.run)
  const [words, setWords] = useState(NO_WORDS)
  const [full, sayFull] = useState<string | null>(null)
  const field = useRef<WordsEditor>(null)
  const menuId = useId()
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(session))
  const says = useKeptDraft(drafts, scope, session, field)
  const { helper, assist } = useHelped(assistant, scope, state)
  const alongside = useAlongside(assist, words)
  const check = useChipChecks(field, driver, state)
  const chipMenu = useChipMenu(field, drafts, session)
  const { entries } = state.content
  const finding = { field, driver, scope, session, words, entries }
  const { finder, menu: found } = useMentionFinder(finding)
  const shown = found === null ? assist : { ...assist, menu: null, ghost: '' }
  const canSend =
    draft.ready && assist.blocked === null && (!isBlank(words) || draft.attachments.length > 0)
  const send = (written: Words, seen = assist.seen, way: SendWay = 'send') => {
    const mentions = [...mentionsIn(written, alongside.isDrafted), ...alongside.take()]
    void driver.send({
      words: written,
      attachments: drafts.take(session),
      ...(mentions.length === 0 ? {} : { mentions }),
      ...(seen === null ? {} : { seen }),
      ...(way === 'send' ? {} : { how: way }),
    })
    field.current?.start(NO_WORDS)
  }
  const sendAs = (way: SendWay): true | string => {
    if (!canSend) return assist.blocked ?? (draft.ready ? '没有要发的内容' : '有附件还没好')
    send(words, assist.seen, way)
    return true
  }
  const submit = () => void sendAs('send')
  const say = (text: string) => void driver.send({ words: wordsOf(text) })
  useComposerHandle(keys, session, field, check, { sendAs, say })
  useClaim(field, claim)
  const { follow, helped } = helperKeys(helper, field, submit)
  const pressed = (event: KeyboardEvent): boolean => {
    const key = mentionKeyOf(event)
    if (key !== undefined && finder?.key(key)) return true
    const isPlainEnter = event.key === 'Enter' && !event.shiftKey
    if (helped(event, isPlainEnter)) return true
    const way = keys === null ? (isPlainEnter ? 'send' : null) : keys.wayOf(event)
    if (way === null) return false
    void sendAs(way)
    return true
  }
  useRowInSight(found === null ? undefined : selectedRow(menuId, found))
  const keyOf = (action: string): string | null => keys?.keyOf(action) ?? null
  const builtIn = () => (
    <form
      className="omne-composer"
      {...sessionComposer.props}
      onMouseDown={event => focusFromCard(event, field.current)}
      {...drops}
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      {found === null ? null : (
        <MentionList menu={found} id={menuId} onTake={option => finder?.take(option)} />
      )}
      <Menu assist={shown} id={menuId} onTake={at => helper !== null && follow(helper.take(at))} />
      <div className="omne-composer-field">
        <WordsField
          field={field}
          start={NO_WORDS}
          marks={assist.marks}
          ghost={shown.ghost}
          attributes={fieldAttributes(shown, found, menuId, placeholderOf(waiting))}
          changed={(next, caret, isTyped) => {
            finder?.input(next, caret, isTyped)
            setWords(next)
            if (scope !== undefined) drafts.desk.write(scope, session, field.current?.all() ?? next)
            helper?.input(next.text, caret)
          }}
          composing={on => {
            finder?.composing(on)
            helper?.composing(on)
          }}
          pressed={pressed}
          carried={check}
          full={sayFull}
          {...chipMenu.hooks}
        />
      </div>
      <Blocked
        assist={assist}
        isReady={draft.ready}
        onLiteral={() => send(rewritten(words, helper?.literal(words.text) ?? words.text), null)}
      />
      {chipMenu.menu}
      <DraftNotes
        says={says}
        also={[isBlank(words) ? null : chipMenu.said, isFull(words) ? full : null]}
      />
      <MovedThings {...{ words, driver, session, field }} />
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
          inCall={useCallOpen(entries)}
        />
      </div>
      {workspaces}
    </form>
  )
  if (drawer === null) return builtIn()
  return sessionComposer.draw(drawer, builtIn, { running, empty: isBlank(words) })
}
