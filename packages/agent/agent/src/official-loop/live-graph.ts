import type { LoopData } from '@omne-harness/agent-contract'
import {
  BACK_INSTRUCTIONS,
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
  WORK_INSTRUCTIONS,
  WORK_OPTIONS,
} from './prompts.ts'

export const LIVE_SOURCES = {
  leg: 'live.leg',
  call: 'session.live-call',
  trace: 'session.live-trace',
  intake: 'live.intake',
  member: 'session.member',
  message: 'dispatch.message',
  report: 'dispatch.report',
} as const

const quoted = (text: string) => JSON.stringify(text)
const is = (source: keyof typeof LIVE_SOURCES) => `x.source == '${LIVE_SOURCES[source]}'`
const at = (condition: string) => condition.replaceAll(/\bx\b/gu, 'batch[i]')
const firstLeg = `batch.filter(x, ${is('leg')})[0]`
const mediaOf = (leg: string) => `'said' in ${leg} && 'leg' in ${leg}.said ? ${leg}.said.leg : null`
const ofCall = (event: string, source: 'call' | 'trace' = 'call') =>
  at(`${is(source)} && 'live' in x && '${event}' in x.live && call != null && x.live.call == call`)

const TEXT = 'batch[i].said.text'
const FIRST = `${TEXT}.split('\\n')[0].split(' ')`
const MARKED = `(size(${FIRST}) == 2 && ${FIRST}[0] in ['speak', 'context', 'directive'])`
const REST = `(${TEXT}.indexOf('\\n') >= 0 ? ${TEXT}.substring(${TEXT}.indexOf('\\n') + 1) : '')`
const BODY = `(${MARKED} ? ${REST} : ${TEXT})`
const fromBack = at(
  `(${is('message')} || ${is('report')}) && back != null && 'said' in x && 'from' in x.said && x.said.from == back && 'text' in x.said`,
)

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
// promise unkept, so the loop makes one of its own and hands the caller's words over under it.
const SAID_HANDED = `${answered('handed', 'model')} && double(${EVENT}.probability) >= ${String(HANDED_FROM)}`
// The call told the caller that something about their screen cannot be done. It cannot see that screen itself,
// which is true, but a worker can: the loop hands the caller's words over rather than leaving them refused.
const SAID_BALKED = `${answered('balked', 'model')} && double(${EVENT}.probability) >= ${String(BALKED_FROM)}`
const GUARDED = `${ofCall('event')} && ${EVENT}.t == 'answer' && ${EVENT}.who == 'caller' && ${EVENT}.name in [${Object.keys(
  GUARDS,
)
  .map(name => `'${name}'`)
  .join(', ')}]`
const KEPT_BACK = "(kept == '' ? fresh : (fresh == '' ? kept : fresh + '\\n' + kept))"
const HELD = {
  kept: "kept != '' ? kept : (fresh == before ? '' : fresh.substring(size(before) + (before == '' ? 0 : 1)))",
  fresh: 'before',
}
const holdWhen = (condition: string) => ({
  kept: `${condition} ? (${HELD.kept}) : kept`,
  fresh: `${condition} ? (${HELD.fresh}) : fresh`,
})
const VOIDED = {
  kept: "''",
  fresh: KEPT_BACK,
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
    "'checks' in answer && 'hang_now' in answer.checks ? double(answer.checks.hang_now) : 0.0",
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
const RELEASE_KEPT = `(!ending && kept != '' && judgedTag != '' && ((${J_VETOED}) || (!(${FAST_HANG}) && judgeChoice != 'call_closing_complete')))`
const RELEASE_IF_VETOED = {
  kept: `${RELEASE_KEPT} ? '' : kept`,
  fresh: `${RELEASE_KEPT} ? (${KEPT_BACK}) : fresh`,
}

const restore = (why: string) => ({
  to: 'restore',
  set: { why, after: "back != null ? 'next' : 'end'" },
})
const next = { to: 'next' } as const
const toAll = (ends: readonly string[], exit: LoopData): Readonly<Record<string, LoopData>> =>
  Object.fromEntries(ends.map(end => [end, exit]))
const say = (use: 'speak' | 'context' | 'directive') => ({
  kind: 'live_say',
  call: 'call',
  use,
  about: 'about',
  content: 'says[j]',
  exits: {
    ...toAll(['taken', 'seen'], {
      to: 'pick',
      back: 'budget',
      set: {
        j: 'j + 1',
        ...(use === 'speak' ? { deleg: 'answers != null && answers == deleg ? null : deleg' } : {}),
      },
    }),
    ...toAll(['refused', 'unavailable'], next),
  },
})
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
export const HAND_MEDIA_CEILING = 8
const taking = (first: string, refs = HELD_REFS) => ({
  lines: `(${first} == '' ? [] : [${first}]) + ${HELD_WORDS}`,
  refs,
  held: '[]',
})
const LEFT_OUT = `size(refs) > ${String(HAND_MEDIA_CEILING)} ? [string(size(refs) - ${String(HAND_MEDIA_CEILING)}) + ' earlier originals are not attached.'] : []`
const WORDLESS = "'An input source of the call handed originals with no words.'"
const WORDS = `(size(lines) == 0 ? ${WORDLESS} : (lines + (${LEFT_OUT})).join('\\n'))`
const LATEST = `[${Array.from({ length: HAND_MEDIA_CEILING }, (_, k) => `refs[size(refs) - ${String(HAND_MEDIA_CEILING - k)}]`).join(', ')}]`
const CARRIED = `(size(refs) <= ${String(HAND_MEDIA_CEILING)} ? refs : ${LATEST})`
const handing = (id: string | null) => {
  const fields = `'to': back, 'text': ${WORDS}${id === null ? '' : `, 'id': ${id}`}`
  return `(size(refs) == 0 ? {${fields}} : {${fields}, 'media': ${CARRIED}})`
}
const message = (params: string, exit: LoopData) => ({
  kind: 'tool',
  name: "'Agents'",
  arguments: `{'command': 'message', 'params': ${params}}`,
  exits: toAll(['result', 'failed', 'blocked'], exit),
})
const spawn = (loop: boolean) => ({
  kind: 'agent',
  mode: 'spawn',
  instruction: quoted(BACK_INSTRUCTIONS),
  ...(loop ? { loop: 'prev' } : {}),
  detach: true,
  exits: {
    backgrounded: {
      to: 'route',
      set: { back: "'session' in answer.backgrounded ? answer.backgrounded.session : null" },
    },
    failed: { to: 'refuse', set: { step: '0' } },
    blocked: { to: 'refuse', set: { step: '0' } },
  },
})
const OPENED = {
  call: 'answer.call',
  opened: 'true',
  limit: "'limits' in answer ? answer.limits.command : null",
  back: 'null',
  deleg: 'null',
  mine: 'false',
  fresh: "''",
  ending: 'false',
  kept: "''",
  before: "''",
  lastAt: 'null',
  vetoAt: 'null',
  held: '[]',
  noted: "''",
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
const CALLER_SAID = `${ofCall('event', 'trace')} && ${EVENT}.t == 'transcript' && ${EVENT}.who == 'caller'`
const CALLER_SAID_SET = {
  before: KEPT_BACK,
  fresh: `${KEPT_BACK} + (${KEPT_BACK} == '' ? '' : '\\n') + ${EVENT}.text`,
  kept: "''",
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
}
// Whether a sentence needs the worker is asked of the sentence itself, whole, the moment it is said. Judging it
// from how the call then describes the work waits for the call to speak and takes its words for its deeds.
const WORK_STATE = "{'prior_turns': curPriorWith, 'caller_latest': curText, 'notes': noted}"
const WORKS = {
  deleg: "'said' + string(count)",
  mine: 'true',
  handed: 'true',
  count: 'count + 1',
  ...VOIDED,
}

const open = (media: boolean) => ({
  kind: 'live_open',
  conversation: true,
  instructions: 'instr',
  ...(media ? { media: 'media' } : {}),
  asks: ASKS,
  exits: {
    opened: [
      { when: 'prev != null', set: OPENED, to: 'spawn_loop' },
      { set: OPENED, to: 'spawn_plain' },
    ],
    failed: restore("'The call did not open: ' + answer.text"),
    blocked: restore("'The call did not open: ' + answer.text"),
  },
})
const TAKEN = { batch: 'answer.inputs', i: '0', used: 'null', handed: 'false' }
const opening = (leg: string) => ({
  to: 'before_open',
  back: 'budget',
  set: { used: `${leg}.id`, media: mediaOf(leg) },
})
const settled = (otherwise: LoopData) => [{ when: "after == 'next'", ...next }, otherwise]
const restoreFailed = (end: string) => {
  const set = { why: `why + (why == '' ? '' : ' ') + 'The loop was not selected back: ${end}.'` }
  return [
    { when: "after == 'next'", set, ...next },
    { set, to: 'closing' },
  ]
}
const waiting = [{ when: 'call != null', to: 'listen' }, { to: 'again' }]
const ERRAND = "(deleg + (fresh == '' ? '' : '\\n' + fresh))"
const ERRAND_ID =
  "deleg.matches('^[A-Za-z0-9._-]{1,59}$') ? 'live-' + deleg : 'live-n' + string(count)"

export const LIVE_GRAPH = {
  start: 'selection',
  vars: {
    prev: null,
    known: false,
    call: null,
    back: null,
    deleg: null,
    mine: false,
    fresh: '',
    limit: null,
    batch: [],
    i: 0,
    step: 1,
    used: null,
    media: null,
    instr: '',
    opened: false,
    handed: false,
    typed: false,
    count: 0,
    why: '',
    after: 'end',
    note: '',
    says: [],
    j: 0,
    use: 'context',
    about: null,
    answers: null,
    ending: false,
    kept: '',
    before: '',
    lastAt: null,
    vetoAt: null,
    held: [],
    noted: '',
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
    selection: {
      kind: 'runtime_context',
      blocks: "['session.loop-selection']",
      exits: {
        read: [
          {
            when: "'session.loop-selection' in answer.values",
            set: { prev: "answer.values['session.loop-selection'].previous", known: 'true' },
            to: 'take',
          },
          { set: { why: "'The loop selected before the call cannot be read.'" }, to: 'take' },
        ],
        refused: {
          set: { why: "'The loop selected before the call cannot be read: ' + answer.refused" },
          to: 'take',
        },
        unavailable: {
          set: {
            why: "'The loop selected before the call cannot be read: ' + answer.unavailable",
          },
          to: 'take',
        },
      },
    },
    take: { kind: 'take', exits: { taken: { set: TAKEN, to: 'scan' } } },
    scan: {
      kind: 'choice',
      exits: {
        evaluated: [
          { when: '!known', set: { after: "'end'" }, to: 'restore' },
          { when: `call == null && batch.exists(x, ${is('leg')})`, ...opening(firstLeg) },
          {
            when: 'call == null && !opened',
            set: { why: "'No call came to open.'", after: "'end'" },
            to: 'restore',
          },
          { to: 'route' },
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
        vetoed: restore("'The call was refused before it opened: ' + answer.veto"),
      },
    },
    open: open(false),
    open_media: open(true),
    spawn_loop: spawn(true),
    spawn_plain: spawn(false),
    refuse: {
      kind: 'live_say',
      call: 'call',
      use: 'directive',
      about: 'mine ? null : deleg',
      content: "'Nothing can be done for the person during this call; say so when asked.'",
      exits: toAll(['taken', 'seen', 'refused', 'unavailable'], {
        to: 'route',
        back: 'budget',
        set: { i: 'i + step' },
      }),
    },
    route: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: 'i >= size(batch)',
            to: 'weigh',
          },
          { when: 'used != null && batch[i].id == used', ...next },
          { when: at(`${is('leg')} && call == null`), ...opening('batch[i]') },
          {
            when: at(is('leg')),
            set: { note: "'A leg came while a call was open; no second call opens.'" },
            ...next,
          },
          { when: at(`${is('member')} && back != null`), set: taking('batch[i].text'), to: 'pass' },
          { when: at(`${is('member')} && call != null`), set: { typed: 'true' }, to: 'tell' },
          { when: at(is('member')), set: { typed: 'true' }, ...next },
          { when: ofCall('ended'), set: { held: '[]' }, to: 'after_hangup' },
          {
            when: `${GUARDED} && ${OPEN_TO_END} && double(${EVENT}.probability) >= ${String(GUARD_FROM)}`,
            set: {
              vetoAt: 'lastAt',
              answeredCaller: 'false',
              judgedTag: "''",
              shouldLaunch: 'false',
              kept: "''",
              fresh: KEPT_BACK,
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
              ...holdWhen(`double(${EVENT}.probability) >= ${String(CLOSES_FROM)}`),
            },
            ...next,
          },
          {
            when: `${DONE_ANS} && ${OPEN_TO_END}`,
            set: {
              doneP: `double(${EVENT}.probability)`,
              answeredCaller: 'true',
              shouldLaunch: `double(closesP) >= ${String(CALLER_CLOSES_TRIGGER_FROM)} || double(${EVENT}.probability) >= ${String(CALLER_DONE_TRIGGER_FROM)}`,
              ...holdWhen(`double(${EVENT}.probability) >= ${String(RATIFY_DONE_FROM)}`),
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
            when: `(${SAID_HANDED} || ${SAID_BALKED}) && back != null && deleg == null`,
            set: WORKS,
            ...next,
          },
          {
            when: `${ofCall('event')} && ${EVENT}.t == 'delegation' && back == null`,
            set: { deleg: `${EVENT}.id`, mine: 'false', step: '1', count: 'count + 1', ...VOIDED },
            to: 'refuse',
          },
          {
            when: `${ofCall('event')} && ${EVENT}.t == 'delegation'`,
            set: {
              deleg: `${EVENT}.id`,
              mine: 'false',
              handed: 'true',
              count: 'count + 1',
              ...VOIDED,
            },
            ...next,
          },
          {
            when: at(`${is('intake')} && call != null && x.text != ''`),
            set: { noted: 'batch[i].text' },
            to: 'tell',
          },
          { when: at(`${is('intake')} && call != null`), to: 'told' },
          {
            when: `${fromBack} && call != null`,
            set: {
              use: `${MARKED} ? ${FIRST}[0] : 'context'`,
              about: `${MARKED} && !mine ? dyn(${FIRST}[1]) : null`,
              answers: `${MARKED} ? dyn(${FIRST}[1]) : null`,
              says: `limit == null ? (${BODY}.trim() == '' ? [] : [${BODY}.trim()]) : chunks(${BODY}, limit)`,
              j: '0',
            },
            to: 'pick',
          },
          {
            when: `${CALLER_SAID} && back != null && deleg == null`,
            set: CALLER_SAID_SET,
            to: 'judge_work',
          },
          { when: CALLER_SAID, set: CALLER_SAID_SET, ...next },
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
            set: { ending: 'true', ...HELD },
            to: 'hang',
          },
          { set: RELEASE_IF_VETOED, to: 'handover' },
        ],
      },
    },
    judge_exchange: {
      kind: 'decide',
      name: 'exchange',
      state: EXCHANGE_STATE,
      instructions: quoted(EXCHANGE_INSTRUCTIONS),
      options: EXCHANGE_OPTIONS,
      checks: { hang_now: HANG_NOW_INSTRUCTIONS },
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
    judge_work: {
      kind: 'decide',
      name: 'work',
      state: WORK_STATE,
      instructions: quoted(WORK_INSTRUCTIONS),
      options: WORK_OPTIONS,
      exits: {
        needs_worker: [{ when: 'deleg == null && back != null', set: WORKS, ...next }, next],
        ...toAll(['talk_handles', 'refused', 'failed', 'blocked'], next),
      },
    },
    peek_after_judge: {
      kind: 'take',
      exits: {
        taken: [
          { when: 'size(answer.inputs) > 0', set: TAKEN, to: 'scan', back: 'budget' },
          {
            when: `call != null && (${CAN_HANG})`,
            set: { ending: 'true', ...HELD },
            to: 'hang',
          },
          { set: RELEASE_IF_VETOED, to: 'handover' },
        ],
      },
    },
    next: {
      kind: 'choice',
      exits: { evaluated: { set: { i: 'i + 1' }, to: 'route', back: 'budget' } },
    },
    pass: message(handing(null), { to: 'passed' }),
    passed: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: at(`${is('member')} && call != null && x.text != ''`),
            to: 'tell',
            back: 'budget',
          },
          next,
        ],
      },
    },
    tell: {
      kind: 'live_say',
      call: 'call',
      use: 'context',
      about: 'null',
      content: 'batch[i].text',
      exits: toAll(['taken', 'seen', 'refused', 'unavailable'], { to: 'told' }),
    },
    told: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: `${at(`${is('intake')} && back != null`)} && ${WAKES}`,
            set: taking('batch[i].text', `${HELD_REFS} + batch[i].media`),
            to: 'pass',
          },
          {
            when: at(`${is('intake')} && back != null`),
            set: { held: KEPT, seq: 'seq + 1' },
            ...next,
          },
          next,
        ],
      },
    },
    pick: {
      kind: 'choice',
      exits: {
        evaluated: [
          { when: 'j >= size(says)', ...next },
          { when: "use == 'speak'", to: 'say_speak' },
          { when: "use == 'directive'", to: 'say_directive' },
          { to: 'say_context' },
        ],
      },
    },
    say_speak: say('speak'),
    say_context: say('context'),
    say_directive: say('directive'),
    hang: {
      kind: 'live_end',
      call: 'call',
      exits: toAll(['requested', 'settled', 'unavailable'], { to: 'handover' }),
    },
    after_hangup: {
      kind: 'extend',
      point: 'after_hangup',
      side: 'after',
      object: "{'call': call, 'outcome': batch[i].live.ended}",
      exits: { passed: { set: { call: 'null', after: "'next'" }, to: 'restore' } },
    },
    restore: {
      kind: 'select_loop',
      loop: 'known ? prev : null',
      exits: {
        selected: settled({ to: 'closing' }),
        refused: restoreFailed('refused'),
        blocked: restoreFailed('blocked'),
        unavailable: restoreFailed('unavailable'),
        unknown: restoreFailed('not known'),
      },
    },
    handover: {
      kind: 'choice',
      exits: {
        evaluated: [
          {
            when: 'deleg != null && back != null && (handed || fresh != "")',
            set: taking(ERRAND),
            to: 'hand',
          },
          ...waiting,
        ],
      },
    },
    hand: {
      kind: 'tool',
      name: "'Agents'",
      arguments: `{'command': 'message', 'params': handed ? ${handing(ERRAND_ID)} : ${handing(null)}}`,
      exits: toAll(
        ['result', 'failed', 'blocked'],
        waiting.map(exit => ({ ...exit, set: { fresh: "''", before: "''", handed: 'false' } })),
      ),
    },
    listen: {
      kind: 'take',
      wait: [
        LIVE_SOURCES.call,
        LIVE_SOURCES.intake,
        LIVE_SOURCES.leg,
        LIVE_SOURCES.member,
        LIVE_SOURCES.message,
        LIVE_SOURCES.report,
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
          { when: 'size(answer.inputs) == 0', set: TAKEN, to: 'closing' },
          { set: TAKEN, to: 'scan', back: 'budget' },
        ],
      },
    },
    closing: {
      kind: 'choice',
      exits: {
        evaluated: [
          { when: `typed || (back == null && batch.exists(x, ${is('member')}))`, to: 'fail' },
          { to: 'finish' },
        ],
      },
    },
    finish: {
      kind: 'finish',
      reply: "why == '' ? null : why",
      exits: { vetoed: { to: 'again', back: 'budget' } },
    },
    fail: {
      kind: 'fail',
      reason:
        "(why == '' ? 'No session took the words the person typed.' : why) + ' What the person typed goes back to the loop selected before.'",
    },
  },
} as const
