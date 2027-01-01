import { hitlBackgroundWait } from '@omne-harness/human-intervention-tool'
import {
  askIdOf,
  type Ask,
  type AskId,
  type Done,
  type Hand,
  type LongRunOutcome,
} from '@omne-harness/long-run-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  describedAdoption,
  type CallFailure,
  type CheckpointedToolExecutor,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import {
  answeredLine,
  decodeAsked,
  encodeAsked,
  letCard,
  questionCard,
  repliesOf,
  type Asked,
} from './cards.ts'
import { longRunOf, type Reached } from './port.ts'
import {
  tree,
  type ArgumentsOf,
  type LongRunArguments,
  type LongRunCommandName,
} from './protocol.ts'
import { refusalOf } from './refusals.ts'
import { notedText, openedText, shownText, wroteText } from './words.ts'

type Answer = Outcome<string, CallFailure>
const SILENT: CallFailure = {
  kind: 'fault',
  what: 'the book cannot be read or written now',
  effect: 'none',
}
const unwritten = (said: string, lasting = false): CallFailure => ({
  kind: 'fault',
  what: `the book was not written: ${said}${lasting ? '; asking again does not help' : ''}`,
  effect: 'none',
})
const NOT_SET_UP: CallFailure = {
  kind: 'closed',
  why: 'books are not set up here',
  instead: 'go on without one, and tell the person',
}
const RESEND: CallFailure = { kind: 'resend', what: 'the book was written' }
const NOT_AN_ANSWER: CallFailure = {
  kind: 'fault',
  what: 'what came back is not the answer to the card of this call',
  effect: 'done',
}
const completed = (command: LongRunCommandName, text: string): Answer =>
  succeed(`done LongRun ${command}\n${text}`)

function answered<T>(
  command: LongRunCommandName,
  outcome: LongRunOutcome<T>,
  text: (value: T, recalled: boolean) => string,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(command, text(outcome.value, outcome.recalled))
    case 'refused':
      return fail(refusalOf(outcome.reason))
    case 'unknown':
      return fail(RESEND)
    case 'basis-unavailable':
      return fail(outcome.said === undefined ? SILENT : unwritten(outcome.said, outcome.lasting))
  }
}

export async function reach(
  context: Pick<ToolSegmentContext, 'signal'>,
): Promise<Outcome<Reached, CallFailure>> {
  const bound = longRunOf(context)
  if (bound === undefined) return fail(NOT_SET_UP)
  const reached = await bound.reach()
  if (reached === 'unavailable') return fail(SILENT)
  return reached === 'forbidden' ? fail(refusalOf({ kind: 'denied' })) : succeed(reached)
}

const unknown = () => ({ kind: 'unknown' }) as const
const unread = () => ({ kind: 'basis-unavailable' }) as const
const at = ({ session, call }: Reached, part = '') => ({ session, operation: `${call}${part}` })

type New = Readonly<{ asks?: readonly string[] | undefined; rules?: readonly string[] | undefined }>
const newOf = ({ asks = [], rules = [] }: New) => [
  ...asks.map(says => ({ says })),
  ...rules.map(says => ({ says, holds: true as const })),
]
type Plain = Exclude<LongRunArguments, { command: 'help' | 'record' | 'wait' }>
/** One call is one read or one write. The commands that may ask the person have their own two segments. */
export async function run(reached: Reached, args: Plain): Promise<Answer> {
  const { longRuns, caller, session, call } = reached
  switch (args.command) {
    case 'show': {
      const shown = await longRuns.view(caller, session).catch(unread)
      return answered('show', shown, value => shownText(value, args.params.asks))
    }
    case 'open': {
      const asks = newOf(args.params)
      const opened = await longRuns.open(caller, { ...at(reached), call, asks }).catch(unknown)
      return answered('open', opened, (value, recalled) =>
        openedText(value, recalled, reached.now()),
      )
    }
    case 'done': {
      const met = await longRuns
        .meet(caller, { ...at(reached), proofs: args.params.asks })
        .catch(unknown)
      return answered('done', met, value => wroteText(value, '', reached.now()))
    }
  }
}

const stateAdoption = describedAdoption({
  owner: '@omne-harness/long-run-tools',
  name: 'asked-state',
  revision: '1',
  changes: 'What a suspended call asked the person, and what it had done before.',
})
const closedText = (asks: readonly AskId[]): string =>
  `The card was closed before the person answered it. ${asks.join(', ')} came back to you as it stood: ask again only if it still matters.`

type Card = ReturnType<typeof letCard> | ReturnType<typeof questionCard>
function suspended(cards: readonly Card[], before: string) {
  const asked: Asked = { asks: cards.map(card => card.asked) as Asked['asks'], before }
  return succeed({
    kind: 'suspended' as const,
    state: encodeAsked(asked),
    closedResult: closedText(asked.asks.map(({ ask }) => ask)),
    wait: {
      kind: 'ask' as const,
      key: 'person',
      contract: hitlBackgroundWait,
      request: tree({ questions: cards.map(({ card }) => card) }),
    },
  })
}
const whole = (answer: Answer) =>
  'failure' in answer ? answer : succeed({ kind: 'completed' as const, value: answer.ok })

const NO_CARD: CallFailure = {
  kind: 'fault',
  what: 'a card of this call could not be taken back later, so none was put up',
  effect: 'none',
}
const askOf = (done: Done, id: AskId): Ask | undefined =>
  done.book.asks.find(ask => askIdOf(ask.no) === id)

/** Puts asks in the hands of the person and then the cards up. The book is written first: a card that can be answered is always one an ask waits on. */
async function asking(
  reached: Reached,
  command: 'record' | 'wait',
  hands: readonly Hand[],
  before: string,
  cardOf: (ask: Ask) => Card,
) {
  const { longRuns, caller } = reached
  const put = await longRuns.wait(caller, { ...at(reached, '/asks'), hands }).catch(unknown)
  if (put.kind !== 'done') return whole(answered(command, put, () => ''))
  const cards = hands.flatMap(({ ask: id }) => {
    const ask = askOf(put.value, id)
    return ask === undefined ? [] : [cardOf(ask)]
  })
  return cards.length === 0 ? fail(NOT_AN_ANSWER) : suspended(cards, before)
}

async function recording(reached: Reached, { params }: ArgumentsOf<'record'>) {
  const { longRuns, caller, reference } = reached
  const { rules: _rules, ...said } = params
  const recording = {
    ...said,
    asks: newOf(params),
    changes: params.changes?.map(({ ask, says, looser }) =>
      looser === true ? { ask, says, looser } : { ask, says },
    ),
  }
  const wrote = await longRuns.record(caller, { ...at(reached), recording }).catch(unknown)
  const noted = (params.next ?? []).map(({ ask }) => ask)
  const told = (value: Done) => {
    const now = reached.now()
    return [wroteText(value, '', now), notedText(value, noted, now)].filter(Boolean).join('\n')
  }
  const text = answered('record', wrote, told)
  if (wrote.kind !== 'done' || wrote.value.lets.length === 0) return whole(text)
  if (reference === undefined) return fail(NO_CARD)
  const { lets } = wrote.value
  const hands = lets.map(({ ask, lets: what }): Hand => {
    const wait = {
      for: 'person',
      call: reference,
      question: what.kind,
      ifNoAnswer: 'kept',
      lets: what,
    } as const
    return { ask, wait }
  })
  const before = told(wrote.value)
  return asking(reached, 'record', hands, before, ask => {
    const found = lets.find(each => each.ask === askIdOf(ask.no))
    return letCard(ask, found?.lets ?? { kind: 'drop' })
  })
}

async function waiting(reached: Reached, { params }: ArgumentsOf<'wait'>) {
  const { ask, for: what } = params
  if (what !== null && 'person' in what) {
    const { reference: call } = reached
    if (call === undefined) return fail(NO_CARD)
    const { question, ifNoAnswer } = what.person
    const wait = { for: 'person', call, question, ifNoAnswer, lets: null } as const
    return asking(reached, 'wait', [{ ask, wait }], '', row => questionCard(row, what.person))
  }
  const wait =
    what === null
      ? null
      : 'until' in what
        ? ({ for: 'time', until: what.until } as const)
        : ({ for: 'event', event: what.event } as const)
  const put = await reached.longRuns
    .wait(reached.caller, { ...at(reached), hands: [{ ask, wait }] })
    .catch(unknown)
  return whole(answered('wait', put, value => wroteText(value, '', reached.now())))
}

type Asking = ArgumentsOf<'record'> | ArgumentsOf<'wait'>
/** record and wait: what they write is written at once; where the person has to decide, the call then waits for the answer. */
export const askingExecutor: CheckpointedToolExecutor<Asking, string, null> = {
  checkpoint: {
    schema: {
      id: '@omne-harness/long-run-tools/asked-state',
      revision: '1',
      digest: stateAdoption.digest,
    },
    codec: stateAdoption,
    maxBytes: 262_144,
  },
  async initial(args, _environment, context) {
    const reached = await reach(context)
    if ('failure' in reached) return reached
    return args.command === 'record' ? recording(reached.ok, args) : waiting(reached.ok, args)
  },
  async resume({ checkpoint, response }, _environment, context) {
    const asked = decodeAsked(checkpoint)
    const replies = asked === undefined ? undefined : repliesOf(asked, response)
    if (asked === undefined || replies === undefined) return fail(NOT_AN_ANSWER)
    const reached = await reach(context)
    if ('failure' in reached) return reached
    const { longRuns, caller, session, reference: call = '', now } = reached.ok
    const taken = await longRuns.answered(caller, { session, call, replies }).catch(unknown)
    const said = replies.map(({ ask, reply }) => answeredLine(ask, reply))
    const before = [asked.before, ...said].filter(line => line !== '').join('\n')
    return whole(answered('wait', taken, value => wroteText(value, before, now())))
  },
}
