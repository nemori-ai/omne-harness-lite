import type { LoopData } from '@omne-harness/agent-contract'
import {
  CALLER_CLOSES_TRIGGER_FROM,
  CALLER_DONE_TRIGGER_FROM,
  CLOSES,
  CLOSES_FROM,
  DONE,
  DONE_FROM,
  DONE_LETS_GO_FROM,
  EXCHANGE_INSTRUCTIONS,
  EXCHANGE_OPTIONS,
  FRONT_INSTRUCTIONS,
  GUARD_FROM,
  GUARDS,
  BALKED,
  BALKED_FROM,
  HANDED,
  HANDED_FROM,
  HANG_NOW_INSTRUCTIONS,
  LETS_GO,
  LETS_GO_FROM,
  MODEL_LETS_GO_TRIGGER_FROM,
  RATIFY_DONE_FROM,
  RATIFY_DONE_LETS_GO_FROM,
  RATIFY_HANG_FROM,
  RATIFY_HOLD_PROB_CEIL,
  RATIFY_MUTUAL_LETS_GO_FROM,
  RATIFY_ORDER1_CLOSE_PROB_FROM,
  RATIFY_ORDER2_CLOSE_PROB_FROM,
  RATIFY_STRONG_REPLY_HANG_FROM,
  RESCUE_GUARD_CEIL,
  VETO_HOLD_PROB_FROM,
  VETO_OPENING_TASK_PROB_FROM,
  VETO_ORDER1_TASK_PROB_FROM,
  VETO_ORDER2_HANG_BELOW,
  VETO_ORDER2_TASK_PROB_FROM,
} from './prompts.ts'

export const LIVE_SOURCES = {
  leg: 'live.leg',
  call: 'session.live-call',
  trace: 'session.live-trace',
  intake: 'live.intake',
  line: 'live.line',
} as const

const quoted = (text: string) => JSON.stringify(text)
const is = (source: keyof typeof LIVE_SOURCES) => `x.source == '${LIVE_SOURCES[source]}'`
const at = (condition: string) => condition.replaceAll(/\bx\b/gu, 'batch[i]')
const firstLeg = `batch.filter(x, ${is('leg')})[0]`
const mediaOf = (leg: string) => `'said' in ${leg} && 'leg' in ${leg}.said ? ${leg}.said.leg : null`
const ofCall = (event: string, source: 'call' | 'trace' = 'call') =>
  at(`${is(source)} && 'live' in x && '${event}' in x.live && call != null && x.live.call == call`)

// What the side of the call is given word by word: that it opened, what was said, what is missing, how it ended.
const TOLD = `('ended' in x.live || 'gap' in x.live || ('event' in x.live && x.live.event.t in ['started', 'transcript']))`
const HEARD = `batch.filter(x, (${is('call')} || ${is('trace')}) && 'live' in x && x.live.call == opened && ${TOLD}).map(x, x.live)`

const ask = (name: string, about: 'caller' | 'model', instructions: string, from: number) =>
  `{'name': '${name}', 'about': '${about}', 'instructions': ${quoted(instructions)}, 'from': ${String(from)}}`
const ASKS = `[${[
  ...Object.entries(GUARDS).map(([name, text]) => ask(name, 'caller', text, RESCUE_GUARD_CEIL)),
  ask('closes', 'caller', CLOSES, CALLER_CLOSES_TRIGGER_FROM),
  ask('done', 'caller', DONE, CALLER_DONE_TRIGGER_FROM),
  ask('lets_go', 'model', LETS_GO, 0),
  ask('handed', 'model', HANDED, HANDED_FROM),
  ask('balked', 'model', BALKED, BALKED_FROM),
].join(', ')}]`
const EVENT = 'batch[i].live.event'
const answered = (name: string, who: string) =>
  `${ofCall('event')} && ${EVENT}.t == 'answer' && ${EVENT}.name == '${name}' && ${EVENT}.who == '${who}'`
const CLOSED = answered('closes', 'caller')
const DONE_ANS = answered('done', 'caller')
const LET_GO = answered('lets_go', 'model')
// The call told the caller the work is with someone else. A delegation the upstream never made would leave that
// promise unkept, so the loop makes one of its own.
const SAID_HANDED = `${answered('handed', 'model')} && double(${EVENT}.probability) >= ${String(HANDED_FROM)}`
// The call told the caller that something about their screen cannot be done. It cannot see that screen itself,
// which is true, but a worker can: the loop hands it over rather than leaving it refused.
const SAID_BALKED = `${answered('balked', 'model')} && double(${EVENT}.probability) >= ${String(BALKED_FROM)}`
const GUARDED = `${ofCall('event')} && ${EVENT}.t == 'answer' && ${EVENT}.who == 'caller' && ${EVENT}.name in [${Object.keys(
  GUARDS,
)
  .map(name => `'${name}'`)
  .join(', ')}]`
/** Work the call hands over: `up` when the call itself numbered it, so that an answer can name it to the call. */
const errand = (id: string, up: boolean) => ({
  due: `due + [{'id': ${id}, 'seq': batch[i].live.seq}]`,
  open: `open.filter(o, o.id != ${id}) + [{'id': ${id}, 'up': ${String(up)}}]`,
})
const VOIDED = {
  vetoAt: 'lastAt',
  hadDeleg: 'true',
  answeredCaller: 'false',
  closesP: '0.0',
  doneP: '0.0',
  guardHigh: 'false',
  strongEndMs: '-1',
  acceptEndMs: '-1',
  latestLetsGo: '0.0',
  replyEndMs: '-1',
  shouldLaunch: 'false',
  judgeTag: "''",
  launchedTags: '[]',
  failedTags: '[]',
  judgedTag: "''",
}
const NOW = `${EVENT}.startMs == lastAt && !ending && lastAt != null`
const REPLY_COUNTS = `!ending && (lastAt == null || ${EVENT}.endMs >= lastAt)`
const OPEN_TO_END = `${NOW} && (vetoAt == null || vetoAt != lastAt)`

const last8Turns = (xs: string) =>
  `[0, 1, 2, 3, 4, 5, 6, 7].filter(k, k < size(${xs})).map(k, {'who': (${xs})[size(${xs}) > 8 ? size(${xs}) - 8 + k : k].who, 'text': (${xs})[size(${xs}) > 8 ? size(${xs}) - 8 + k : k].text})`
const OVERLAPPING = `turns.filter(s, s.who == 'model' && s.endMs >= ${EVENT}.startMs)`
const NON_OVERLAPPING = `turns.filter(s, !(s.who == 'model' && s.endMs >= ${EVENT}.startMs))`
const NEW_CALLER_SEG = `{'seq': turnSeq, 'who': 'caller', 'text': ${EVENT}.text, 'startMs': ${EVENT}.startMs, 'endMs': ${EVENT}.endMs}`
const NEW_MODEL_SEG = `{'seq': turnSeq, 'who': 'model', 'text': ${EVENT}.text, 'startMs': ${EVENT}.startMs, 'endMs': ${EVENT}.endMs}`

const ACTIVE_REPLIES = '(size(postModels) > 0 ? postModels : overlapModels)'
const LAST_ACTIVE = `${ACTIVE_REPLIES}[size(${ACTIVE_REPLIES}) - 1]`
const CURRENT_TAG = `(lastAt != null && size(${ACTIVE_REPLIES}) > 0 ? string(curSeq) + ':' + string(${LAST_ACTIVE}.seq) : '')`
const IS_LATEST_ACTIVE = `(size(${ACTIVE_REPLIES}) > 0 && ${LAST_ACTIVE}.startMs == ${EVENT}.startMs && ${LAST_ACTIVE}.endMs == ${EVENT}.endMs)`

const EXCHANGE_STATE = `{'had_delegation_earlier_in_call': curHadDeleg, 'prior_turns': size(postModels) > 0 ? curPriorWith : curPriorWithout, 'caller_latest': curText, 'assistant_reply': ${ACTIVE_REPLIES}.map(s, s.text).join(' ')}`

const probOf = (key: keyof typeof EXCHANGE_OPTIONS) =>
  `('probabilities' in answer && '${key}' in answer.probabilities ? double(answer.probabilities.${key}) : (answer.choice == '${key}' ? 1.0 : 0.0))`

const JUDGE_SUCCEEDED = {
  launchedTags: 'launchedTags + [judgeTag]',
  judgedTag: 'judgeTag',
  judgeChoice: 'answer.choice',
  pTask: probOf('ongoing_task_or_substep'),
  pHold: probOf('hold_quote_or_aside'),
  pClose: probOf('call_closing_complete'),
  hangNow:
    "'answers' in answer && 'hang_now' in answer.answers ? double(answer.answers.hang_now.noul) : 0.0",
}

const LAUNCH_EXCHANGE = `!ending && shouldLaunch && ${CURRENT_TAG} != '' && !(${CURRENT_TAG} in launchedTags) && !(${CURRENT_TAG} in failedTags)`
const HAS_J = `(${CURRENT_TAG} != '' && judgedTag == ${CURRENT_TAG})`
const WAIT_J = `(${CURRENT_TAG} != '' && (${CURRENT_TAG} in launchedTags) && judgedTag != ${CURRENT_TAG})`
const J_VETOED = [
  `double(pHold) >= ${String(VETO_HOLD_PROB_FROM)}`,
  `(double(pTask) >= ${String(VETO_ORDER1_TASK_PROB_FROM)} && double(doneP) < ${String(RATIFY_DONE_FROM)})`,
  `(double(pTask) >= ${String(VETO_ORDER2_TASK_PROB_FROM)} && double(hangNow) < ${String(VETO_ORDER2_HANG_BELOW)} && double(doneP) >= ${String(RATIFY_DONE_FROM)})`,
  `(curOpening && double(pTask) >= ${String(VETO_OPENING_TASK_PROB_FROM)})`,
].join(' || ')
const FAST_HANG = `(double(closesP) >= ${String(CLOSES_FROM)} && strongEndMs >= lastAt) || (double(doneP) >= ${String(DONE_FROM)} && acceptEndMs >= lastAt)`
const RATIFIED_HANG = `(${HAS_J} && judgeChoice == 'call_closing_complete' && !guardHigh && double(pHold) < ${String(RATIFY_HOLD_PROB_CEIL)} && (${[
  `(double(latestLetsGo) >= ${String(LETS_GO_FROM)} && double(closesP) >= ${String(CALLER_CLOSES_TRIGGER_FROM)} && double(pClose) >= ${String(RATIFY_ORDER1_CLOSE_PROB_FROM)} && double(hangNow) >= ${String(RATIFY_STRONG_REPLY_HANG_FROM)})`,
  `(double(doneP) >= ${String(RATIFY_DONE_FROM)} && double(latestLetsGo) >= ${String(RATIFY_DONE_LETS_GO_FROM)} && double(pClose) >= ${String(RATIFY_ORDER2_CLOSE_PROB_FROM)} && double(hangNow) >= ${String(RATIFY_HANG_FROM)})`,
  `(double(closesP) >= ${String(CLOSES_FROM)} && double(latestLetsGo) >= ${String(RATIFY_MUTUAL_LETS_GO_FROM)} && double(pClose) >= ${String(RATIFY_ORDER1_CLOSE_PROB_FROM)} && double(hangNow) >= ${String(RATIFY_HANG_FROM)})`,
].join(' || ')}))`
const CAN_HANG = [
  '!ending',
  'lastAt != null',
  '(vetoAt == null || vetoAt != lastAt)',
  'answeredCaller',
  'replyEndMs >= lastAt',
  `(size(${ACTIVE_REPLIES}) == 0 || replyEndMs >= ${LAST_ACTIVE}.endMs)`,
  `!(${WAIT_J})`,
  `!(judgedTag != '' && (${J_VETOED}))`,
  `((${FAST_HANG}) || ${RATIFIED_HANG})`,
].join(' && ')
const next = { to: 'next' } as const
const toAll = (ends: readonly string[], exit: LoopData): Readonly<Record<string, LoopData>> =>
  Object.fromEntries(ends.map(end => [end, exit]))
const SAID = ['taken', 'seen', 'refused', 'unavailable']
const GIVEN = ['given', 'refused']
const ended = (why: string) => ({ set: { why }, to: 'finish' })
const SOURCE = 'batch[i].said.source'
const NEWER = `held.filter(g, g.ref == null && g.source == ${SOURCE} && g.seq > h.seq)`
const KEPT = [
  `held.filter(h, h.source != ${SOURCE} || size(${NEWER}) < batch[i].said.carry - 1)`,
  `[{'source': ${SOURCE}, 'seq': seq, 'text': batch[i].text, 'ref': null}]`,
  `batch[i].media.map(r, {'source': ${SOURCE}, 'seq': seq, 'text': '', 'ref': r})`,
].join(' + ')
const HELD_WORDS = "held.filter(h, h.ref == null && h.text != '').map(h, h.text)"
const HELD_REFS = 'held.filter(h, h.ref != null).map(h, h.ref)'
const WAKES = "'wake' in batch[i].said && batch[i].said.wake"
const QUIET = "'quiet' in batch[i].said && batch[i].said.quiet"
export const HAND_MEDIA_CEILING = 8
const LEFT_OUT = `size(refs) > ${String(HAND_MEDIA_CEILING)} ? [string(size(refs) - ${String(HAND_MEDIA_CEILING)}) + ' earlier originals are not attached.'] : []`
const WORDS = `(lines + (${LEFT_OUT})).join('\\n')`
const LATEST = `[${Array.from({ length: HAND_MEDIA_CEILING }, (_, k) => `refs[size(refs) - ${String(HAND_MEDIA_CEILING - k)}]`).join(', ')}]`
const CARRIED = `(size(refs) <= ${String(HAND_MEDIA_CEILING)} ? refs : ${LATEST})`
const HAND = `{'id': due[0].id, 'seq': due[0].seq, 'text': size(lines) == 0 && size(refs) <= ${String(HAND_MEDIA_CEILING)} ? null : dyn(${WORDS}), 'media': ${CARRIED}}`
const SETTLED = 'open.filter(o, o.up && o.id in batch[i].said.settles)'
const OPENED = {
  call: 'answer.call',
  opened: 'answer.call',
  due: '[]',
  open: '[]',
  ending: 'false',
  lastAt: 'null',
  vetoAt: 'null',
  held: '[]',
  turns: '[]',
  turnSeq: '0',
  curSeq: '-1',
  curText: "''",
  curHadDeleg: 'false',
  curOpening: 'false',
  curPriorWith: '[]',
  curPriorWithout: '[]',
  overlapModels: '[]',
  postModels: '[]',
  hadDeleg: 'false',
  answeredCaller: 'false',
  closesP: '0.0',
  doneP: '0.0',
  guardHigh: 'false',
  strongEndMs: '-1',
  acceptEndMs: '-1',
  latestLetsGo: '0.0',
  replyEndMs: '-1',
  shouldLaunch: 'false',
  judgeTag: "''",
  launchedTags: '[]',
  failedTags: '[]',
  judgedTag: "''",
  judgeChoice: "''",
  pTask: '0.0',
  pHold: '0.0',
  pClose: '0.0',
  hangNow: '0.0',
}
const open = (media: boolean) => ({
  kind: 'live_open',
  conversation: true,
  instructions: 'instr',
  ...(media ? { media: 'media' } : {}),
  asks: ASKS,
  exits: {
    opened: { set: OPENED, to: 'forward' },
    ...toAll(['failed', 'blocked'], ended("'The call did not open: ' + answer.text")),
  },
})
const TAKEN = { batch: 'answer.inputs', i: '0' }
const opening = (leg: string) => ({
  to: 'before_open',
  back: 'budget',
  set: { media: mediaOf(leg) },
})

const say = (use: 'speak' | 'context') => ({
  kind: 'live_say',
  call: 'call',
  use,
  about: 'about',
  content: 'batch[i].text.trim()',
  exits: toAll(SAID, next),
})

const waiting = [{ when: 'call != null', to: 'listen' }, { to: 'again' }]

export const LIVE_GRAPH = {
  start: 'take',
  vars: {
    call: null,
    due: [],
    open: [],
    batch: [],
    i: 0,
    media: null,
    instr: '',
    opened: null,
    count: 0,
    why: '',
    about: null,
    ending: false,
    lastAt: null,
    vetoAt: null,
    held: [],
    seq: 0,
    lines: [],
    refs: [],
    turns: [],
    turnSeq: 0,
    curSeq: -1,
    curText: '',
    curHadDeleg: false,
    curOpening: false,
    curPriorWith: [],
    curPriorWithout: [],
    overlapModels: [],
    postModels: [],
    hadDeleg: false,
    answeredCaller: false,
    closesP: 0,
    doneP: 0,
    guardHigh: false,
    strongEndMs: -1,
    acceptEndMs: -1,
    latestLetsGo: 0,
    replyEndMs: -1,
    shouldLaunch: false,
    judgeTag: '',
    launchedTags: [],
    failedTags: [],
    judgedTag: '',
    judgeChoice: '',
    pTask: 0,
    pHold: 0,
    pClose: 0,
    hangNow: 0,
  },
  nodes: {
    take: { kind: 'take', exits: { taken: { set: TAKEN, to: 'scan' } } },
    scan: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: `opened == null && why == '' && batch.exists(x, ${is('leg')})`,
            ...opening(firstLeg),
          },
          { when: 'opened == null', ...ended("why == '' ? 'No call came to open.' : why") },
          { to: 'forward' },
        ],
      },
    },
    before_open: {
      kind: 'extend',
      point: 'before_open',
      side: 'before',
      object: `{'voice': null, 'instructions': ${quoted(FRONT_INSTRUCTIONS)}}`,
      exits: {
        passed: [
          { when: 'media != null', set: { instr: 'answer.object.instructions' }, to: 'open_media' },
          { set: { instr: 'answer.object.instructions' }, to: 'open' },
        ],
        vetoed: ended("'The call was refused before it opened: ' + answer.veto"),
      },
    },
    open: open(false),
    open_media: open(true),
    forward: {
      kind: 'choice',
      exits: { evaluated: [{ when: `size(${HEARD}) > 0`, to: 'relay' }, { to: 'route' }] },
    },
    relay: {
      kind: 'live_relay',
      call: 'opened',
      heard: HEARD,
      wake: 'size(open) > 0',
      exits: toAll(GIVEN, { to: 'route' }),
    },
    route: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: 'i >= size(batch)',
            to: 'weigh',
          },
          { when: ofCall('ended'), set: { held: '[]' }, to: 'after_hangup' },
          {
            when: `${GUARDED} && ${OPEN_TO_END} && double(${EVENT}.probability) >= ${String(GUARD_FROM)}`,
            set: {
              vetoAt: 'lastAt',
              answeredCaller: 'false',
              judgedTag: "''",
              shouldLaunch: 'false',
            },
            ...next,
          },
          {
            when: `${GUARDED} && ${OPEN_TO_END} && double(${EVENT}.probability) >= ${String(RESCUE_GUARD_CEIL)}`,
            set: { guardHigh: 'true' },
            ...next,
          },
          {
            when: `${CLOSED} && ${OPEN_TO_END}`,
            set: {
              closesP: `double(${EVENT}.probability)`,
              answeredCaller: 'true',
              shouldLaunch: `double(${EVENT}.probability) >= ${String(CALLER_CLOSES_TRIGGER_FROM)} || double(doneP) >= ${String(CALLER_DONE_TRIGGER_FROM)}`,
            },
            ...next,
          },
          {
            when: `${DONE_ANS} && ${OPEN_TO_END}`,
            set: {
              doneP: `double(${EVENT}.probability)`,
              answeredCaller: 'true',
              shouldLaunch: `double(closesP) >= ${String(CALLER_CLOSES_TRIGGER_FROM)} || double(${EVENT}.probability) >= ${String(CALLER_DONE_TRIGGER_FROM)}`,
            },
            ...next,
          },
          {
            when: `${LET_GO} && ${REPLY_COUNTS}`,
            set: {
              strongEndMs: `double(${EVENT}.probability) >= ${String(LETS_GO_FROM)} && ${EVENT}.endMs > strongEndMs ? ${EVENT}.endMs : strongEndMs`,
              acceptEndMs: `double(${EVENT}.probability) >= ${String(DONE_LETS_GO_FROM)} && ${EVENT}.endMs > acceptEndMs ? ${EVENT}.endMs : acceptEndMs`,
              latestLetsGo: `(lastAt == null || ${IS_LATEST_ACTIVE} || replyEndMs < lastAt) ? double(${EVENT}.probability) : double(latestLetsGo)`,
              replyEndMs: `${EVENT}.endMs > replyEndMs ? ${EVENT}.endMs : replyEndMs`,
              shouldLaunch: `lastAt != null && (vetoAt == null || vetoAt != lastAt) && (double(${EVENT}.probability) >= ${String(MODEL_LETS_GO_TRIGGER_FROM)} || (answeredCaller && (double(closesP) >= ${String(CALLER_CLOSES_TRIGGER_FROM)} || double(doneP) >= ${String(CALLER_DONE_TRIGGER_FROM)})))`,
            },
            ...next,
          },
          {
            when: `(${SAID_HANDED} || ${SAID_BALKED}) && size(open) == 0`,
            set: { ...errand("'said' + string(count)", false), count: 'count + 1', ...VOIDED },
            ...next,
          },
          {
            when: `${ofCall('event')} && ${EVENT}.t == 'delegation'`,
            set: { ...errand(`${EVENT}.id`, true), ...VOIDED },
            ...next,
          },
          {
            when: `${at(`${is('intake')} && call != null && x.text != ''`)} && !(${QUIET})`,
            to: 'tell',
          },
          { when: at(`${is('intake')} && call != null`), to: 'told' },
          {
            when: at(`${is('line')} && call != null && 'over' in x.said`),
            set: { ending: 'true' },
            to: 'hang_up',
          },
          {
            when: at(`${is('line')} && call != null`),
            set: {
              about: `size(${SETTLED}) == 0 ? null : dyn(${SETTLED}[size(${SETTLED}) - 1].id)`,
              open: 'open.filter(o, !(o.id in batch[i].said.settles))',
            },
            to: 'say',
          },
          {
            when: `${ofCall('event', 'trace')} && ${EVENT}.t == 'transcript' && ${EVENT}.who == 'caller'`,
            set: {
              lastAt: `${EVENT}.startMs`,
              curSeq: 'turnSeq',
              curText: `${EVENT}.text`,
              curHadDeleg: 'hadDeleg',
              curOpening: `turnSeq == size(${OVERLAPPING})`,
              curPriorWith: last8Turns('turns'),
              curPriorWithout: last8Turns(NON_OVERLAPPING),
              overlapModels: OVERLAPPING,
              postModels: '[]',
              vetoAt: 'null',
              answeredCaller: 'false',
              closesP: '0.0',
              doneP: '0.0',
              guardHigh: 'false',
              strongEndMs: `strongEndMs < ${EVENT}.startMs ? -1 : strongEndMs`,
              acceptEndMs: `acceptEndMs < ${EVENT}.startMs ? -1 : acceptEndMs`,
              latestLetsGo: `replyEndMs < ${EVENT}.startMs ? 0.0 : double(latestLetsGo)`,
              replyEndMs: `replyEndMs < ${EVENT}.startMs ? -1 : replyEndMs`,
              shouldLaunch: 'false',
              judgeTag: "''",
              launchedTags: '[]',
              failedTags: '[]',
              judgedTag: "''",
              turns: `turns.filter(s, s.seq >= turnSeq - 15) + [${NEW_CALLER_SEG}]`,
              turnSeq: 'turnSeq + 1',
            },
            ...next,
          },
          {
            when: `${ofCall('event', 'trace')} && ${EVENT}.t == 'transcript' && ${EVENT}.who == 'model'`,
            set: {
              turns: `turns.filter(s, s.seq >= turnSeq - 15) + [${NEW_MODEL_SEG}]`,
              turnSeq: 'turnSeq + 1',
              postModels: `lastAt != null && ${EVENT}.endMs >= lastAt ? postModels.filter(s, s.seq >= turnSeq - 15) + [${NEW_MODEL_SEG}] : postModels`,
              shouldLaunch: `lastAt != null && ${EVENT}.endMs >= lastAt ? false : shouldLaunch`,
            },
            ...next,
          },
          next,
        ],
      },
    },
    weigh: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: `call != null && (${LAUNCH_EXCHANGE})`,
            set: {
              judgeTag: CURRENT_TAG,
              shouldLaunch: 'false',
            },
            to: 'judge_exchange',
          },
          {
            when: `call != null && (${CAN_HANG})`,
            set: { ending: 'true' },
            to: 'hang',
          },
          { to: 'handover' },
        ],
      },
    },
    judge_exchange: {
      kind: 'decide',
      name: 'exchange',
      state: EXCHANGE_STATE,
      instructions: quoted(EXCHANGE_INSTRUCTIONS),
      options: EXCHANGE_OPTIONS,
      questions: { hang_now: { type: 'noul', instructions: HANG_NOW_INSTRUCTIONS } },
      exits: {
        ...toAll(Object.keys(EXCHANGE_OPTIONS), {
          set: JUDGE_SUCCEEDED,
          to: 'peek_after_judge',
        }),
        ...toAll(['refused', 'failed', 'blocked'], {
          set: { failedTags: 'failedTags + [judgeTag]' },
          to: 'peek_after_judge',
        }),
      },
    },
    peek_after_judge: {
      kind: 'take',
      exits: {
        taken: [
          { when: 'size(answer.inputs) > 0', set: TAKEN, to: 'scan', back: 'budget' },
          {
            when: `call != null && (${CAN_HANG})`,
            set: { ending: 'true' },
            to: 'hang',
          },
          { to: 'handover' },
        ],
      },
    },
    next: {
      kind: 'choice',
      exits: { evaluated: { set: { i: 'i + 1' }, to: 'route', back: 'budget' } },
    },
    tell: {
      kind: 'live_say',
      call: 'call',
      use: 'context',
      about: 'null',
      content: 'batch[i].text',
      exits: toAll(SAID, { to: 'told' }),
    },
    told: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: WAKES,
            set: {
              due: `due + [{'id': 'shown' + string(count), 'seq': null, 'lines': (batch[i].text == '' ? [] : [batch[i].text]) + ${HELD_WORDS}, 'refs': ${HELD_REFS} + batch[i].media}]`,
              count: 'count + 1',
              held: '[]',
            },
            ...next,
          },
          { set: { held: KEPT, seq: 'seq + 1' }, ...next },
        ],
      },
    },
    say: {
      kind: 'choice',
      exits: {
        evaluated: [
          { when: "batch[i].text.trim() == ''", ...next },
          { when: 'batch[i].said.speak', to: 'say_speak' },
          { to: 'say_context' },
        ],
      },
    },
    say_speak: say('speak'),
    say_context: say('context'),
    hang: {
      kind: 'live_end',
      call: 'call',
      exits: toAll(['requested', 'settled', 'unavailable'], { to: 'handover' }),
    },
    hang_up: {
      kind: 'live_end',
      call: 'call',
      exits: toAll(['requested', 'settled', 'unavailable'], next),
    },
    after_hangup: {
      kind: 'extend',
      point: 'after_hangup',
      side: 'after',
      object: "{'call': call, 'outcome': batch[i].live.ended}",
      exits: { passed: { set: { call: 'null' }, ...next } },
    },
    handover: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: "size(due) > 0 && 'refs' in due[0]",
            set: { lines: 'due[0].lines', refs: 'due[0].refs' },
            to: 'hand',
          },
          {
            when: 'size(due) > 0',
            set: { lines: HELD_WORDS, refs: HELD_REFS, held: '[]' },
            to: 'hand',
          },
          ...waiting,
        ],
      },
    },
    hand: {
      kind: 'live_relay',
      call: 'opened',
      errand: HAND,
      exits: toAll(GIVEN, {
        set: { due: 'due.filter(d, d.id != due[0].id)' },
        to: 'handover',
        back: 'budget',
      }),
    },
    listen: {
      kind: 'take',
      wait: [
        LIVE_SOURCES.call,
        LIVE_SOURCES.trace,
        LIVE_SOURCES.intake,
        LIVE_SOURCES.line,
        LIVE_SOURCES.leg,
      ],
      exits: {
        taken: { set: TAKEN, to: 'scan', back: 'budget' },
        unreachable: { to: 'again' },
      },
    },
    again: {
      kind: 'take',
      exits: {
        taken: [
          { when: 'size(answer.inputs) == 0', set: TAKEN, to: 'finish' },
          { set: TAKEN, to: 'scan', back: 'budget' },
        ],
      },
    },
    finish: {
      kind: 'finish',
      reply: "why == '' ? null : why",
      exits: { vetoed: { to: 'again', back: 'budget' } },
    },
  },
} as const
