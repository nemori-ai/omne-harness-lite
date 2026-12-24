import {
  barredHold,
  type BrowserTabId,
  type PageBrief,
  type TabHold,
} from '@omne-harness/browser-contract'
import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolDecision } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type CheckpointedToolExecutor,
  type ToolExecutionContext,
  type ToolExecutionScope,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { answersOf } from '@omne-harness/tool-definitions/authoring'
import { contextPort } from '@omne-harness/tool-definitions/authoring'
import { browserFacility } from '@omne-harness/browser-contract'
import {
  BROWSER_RETURN_AFTER_DEFAULT,
  browserKeepingOf,
  returnAfterMsOf,
} from './browser-keeping.ts'
import type { Browser, BrowserAuthorEnvironment } from './environment.ts'
import { tree, type Arguments } from '@omne-harness/tool-definitions/authoring'

export type CardWaits = 'yes' | 'no' | 'unknown'
/** Where a Browser call runs: its own token for a hand-off, and whether the card of a hand-off still waits. */
export type BrowserHandoffPort = Readonly<{
  token: string
  cardWaits(token: string): Promise<CardWaits>
}>

const port = contextPort<BrowserHandoffPort>()
type Context = ToolExecutionContext | ToolSegmentContext

export function browserHandoffOf(context: Context): BrowserHandoffPort | undefined {
  return port.of(context)
}

export function attachBrowserHandoff(
  scope: ToolExecutionScope,
  value: BrowserHandoffPort,
): ToolExecutionScope {
  return port.attach(scope, value)
}

/** Who has a tab now, as the list of the session's tabs says; undefined when the list cannot be read. */
async function holdOf(browser: Browser, tab: BrowserTabId): Promise<TabHold | undefined> {
  const listed = await browser.tabs({ close: null })
  return listed.kind === 'done' ? listed.value.find(each => each.tab === tab)?.hold : undefined
}

/** A tab held for a card no longer waited on goes back to the agent; one the person waits on, took or locked stays. */
export async function takenBackIfDead(
  browser: Browser,
  context: Context,
  tab: BrowserTabId,
): Promise<'taken-back' | TabHold | undefined> {
  const hold = await holdOf(browser, tab)
  if (hold === undefined || !barredHold(hold)) return undefined
  if (hold.holder === 'agent' || hold.token === null) return hold
  const waits = await port
    .of(context)
    ?.cardWaits(hold.token)
    .catch(() => undefined)
  if (waits !== 'no') return hold
  const back = await browser.takeBack({ tab, token: hold.token, answered: false })
  return back.kind === 'done' ? 'taken-back' : hold
}

export function heldText(subject: string, hold: TabHold | undefined): string {
  const said = `rejected reason=conflict ${subject} is`
  if (hold?.locked === true)
    return `${said} locked by the person: nothing works on it until they unlock it, and you cannot; do something else, or say what you need`
  return hold?.holder === 'person' && hold.why === 'person'
    ? `${said} with the person: they took it over; do something else, or handoff to wait until they give it back`
    : `${said} with the person until they answer the hand-off card`
}

export const TAKEN_BACK =
  'taken back from the person first: the hand-off card no longer waits; the page may have changed'

type HandoffState = Readonly<{ tab: string; token: string }>
const STATE_MAX_BYTES = 4096

const GIVE_BACK = 'o1'
const CANNOT = 'o2'
/** The answers of the card, as whoever gives the tab back answers it. */
export const HANDED_BACK = Object.freeze({ done: GIVE_BACK, cannot: CANNOT })
const closedResult =
  'The hand-off was closed before the person answered: nobody came in the time the tenant allows, or it was called off. The next command on the tab takes it back, unless the person has it for themselves or locked it.'

const waitsFor = (ms: number | null): string =>
  ms === null
    ? '不处理，它会一直等你。'
    : `${String(ms / 60_000)} 分钟没人动这一页，它就不等了，自己另想办法。`

function card(reason: string, page: PageBrief, returnAfterMs: number | null) {
  const site = (() => {
    try {
      return new URL(page.url).origin
    } catch {
      return page.url
    }
  })()
  return {
    cardId: 'h1',
    kind: 'question',
    title: reason,
    description: `agent 需要你在这一页上做一件事：${reason}。到浏览器里按「接管」做完，再按「交还」；也可以在这里答一句。${waitsFor(returnAfterMs)}`,
    declineConsequence: 'agent 收到你没有答复，会接着用这一页。',
    detail: {
      state: 'given',
      rows: [
        { label: '页面', value: page.title === '' ? page.url : page.title },
        { label: '网站', value: site },
      ],
      typed: { kind: 'browser-tab', value: JSON.stringify({ tab: page.tab }) },
    },
    options: [
      { id: GIVE_BACK, label: '交回', description: '我做完了，把这一页还给 agent。' },
      { id: CANNOT, label: '做不了', description: '这件事我做不了，agent 要换个办法。' },
    ],
  }
}

const SELECTED: Readonly<Record<string, string>> = {
  [GIVE_BACK]: 'the person gave the page back',
  [CANNOT]: 'the person cannot do it; find another way',
}

function answerText(response: ToolDecision<unknown>): string {
  if (response.kind === 'declined') return 'the person declined to reply'
  const answer = answersOf(response, 1)?.[0]
  if (answer?.kind === 'text') return `the person wrote: ${JSON.stringify(answer.text)}`
  const selected = answer?.kind === 'selection' ? SELECTED[answer.optionId] : undefined
  return selected ?? 'the person did not answer'
}

const encoder = new TextEncoder()
function readState(bytes: Uint8Array): HandoffState | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const { tab, token } = JSON.parse(text) as Record<string, unknown>
    return typeof tab === 'string' && typeof token === 'string' ? { tab, token } : undefined
  } catch {
    return undefined
  }
}

const returnAfterOf = async (context: Context): Promise<number | null> => {
  const set = browserKeepingOf(context)?.returnAfterMs()
  const usual = returnAfterMsOf(BROWSER_RETURN_AFTER_DEFAULT)
  return set === undefined ? usual : set.catch(() => usual)
}

/** `handoff`: the first segment gives the tab to the person and waits on a card; the second takes it back. */
export function handoffExecutor(
  page: (brief: PageBrief, head: string) => string,
): CheckpointedToolExecutor<Arguments, string, BrowserAuthorEnvironment> {
  const done = (value: string) => succeed({ kind: 'completed' as const, value })
  const codec = describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'browser-handoff-state-json',
    revision: '1',
    changes: 'The tab and the token of one hand-off as UTF-8 JSON text.',
  })
  return {
    checkpoint: {
      schema: {
        id: '@omne-harness/tool-definitions/browser/handoff-state',
        revision: '1',
        digest: codec.digest,
      },
      codec,
      maxBytes: STATE_MAX_BYTES,
    },
    async initial(args, environment, context) {
      const browser = environment.device(browserFacility)
      const tab = args.text('tab')
      const reason = args.text('reason')
      const handoff = port.of(context)
      if (handoff === undefined)
        return done(
          `rejected reason=unavailable Browser handoff tab=${tab}: nobody can be asked here`,
        )
      const hold = await takenBackIfDead(browser, context, tab)
      const returnAfterMs = await returnAfterOf(context)
      const given = await browser.give({ tab, token: handoff.token, returnAfterMs })
      const subject = `Browser handoff tab=${tab}`
      if (given.kind === 'unknown' || given.kind === 'unresolved')
        return done(
          `unknown ${subject}: whether the tab was given is not known; list the tabs to see`,
        )
      if (given.kind === 'rejected')
        return done(
          given.reason === 'conflict'
            ? heldText(subject, hold === 'taken-back' ? undefined : hold)
            : `rejected reason=${given.reason} ${subject}`,
        )
      const state = encoder.encode(JSON.stringify({ tab, token: handoff.token }))
      return succeed({
        kind: 'suspended' as const,
        state,
        closedResult,
        wait: {
          kind: 'ask' as const,
          key: 'handoff',
          contract: hitlDecisionWait,
          request: tree({ questions: [card(reason, given.value, returnAfterMs)] }),
        },
      })
    },
    async resume({ checkpoint, response }, environment) {
      const browser = environment.device(browserFacility)
      const state = readState(checkpoint)
      if (state === undefined) return fail({ kind: 'invalid', reason: 'handoff-state-unreadable' })
      const answer = answerText(response)
      const back = await browser.takeBack({ tab: state.tab, token: state.token, answered: true })
      const head = `Browser handoff tab=${state.tab}: ${answer}`
      if (back.kind === 'done') return done(page(back.value, `done ${head}`))
      if (back.kind === 'rejected' && back.reason === 'conflict')
        return done(`failed ${head}; the person has the tab again, so it stays with them`)
      if (back.kind === 'rejected')
        return done(
          `failed ${head}; the browser that had the tab is gone: the environment was destroyed, open the page again`,
        )
      return done(`unknown ${head}; whether the tab came back is not known, read it before acting`)
    },
  }
}

export const handoffWaits = [hitlDecisionWait] as const
