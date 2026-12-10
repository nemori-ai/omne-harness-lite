import type { LoopData } from '@omne-harness/agent-contract'
import {
  BACK_INSTRUCTIONS,
  CLOSES,
  CLOSES_FROM,
  DONE,
  DONE_FROM,
  DONE_LETS_GO_FROM,
  FRONT_INSTRUCTIONS,
  GUARD_FROM,
  GUARDS,
  LETS_GO,
  LETS_GO_FROM,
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
  ...Object.entries(GUARDS).map(([name, text]) => ask(name, 'caller', text, GUARD_FROM)),
  ask('closes', 'caller', CLOSES, CLOSES_FROM),
  ask('done', 'caller', DONE, DONE_FROM),
  ask('lets_go', 'model', LETS_GO, DONE_LETS_GO_FROM),
].join(', ')}]`
const EVENT = 'batch[i].live.event'
const answered = (name: string, who: string) =>
  `${ofCall('event')} && ${EVENT}.t == 'answer' && ${EVENT}.name == '${name}' && ${EVENT}.who == '${who}'`
const CLOSED = answered('closes', 'caller')
const DONE_ANS = answered('done', 'caller')
const LET_GO = answered('lets_go', 'model')
const STRONG_LET_GO = `double(${EVENT}.probability) >= ${String(LETS_GO_FROM)}`
const GUARDED = `${ofCall('event')} && ${EVENT}.t == 'answer' && ${EVENT}.who == 'caller' && ${EVENT}.name in [${Object.keys(
  GUARDS,
)
  .map(name => `'${name}'`)
  .join(', ')}]`
const KEPT_BACK = "(kept == '' ? fresh : (fresh == '' ? kept : fresh + '\\n' + kept))"
const VOIDED = {
  bye: 'false',
  doneBye: 'false',
  kept: "''",
  fresh: KEPT_BACK,
  letGoTo: 'null',
  acceptTo: 'null',
  vetoAt: 'lastAt',
}
const HELD = {
  kept: "kept != '' ? kept : (fresh == before ? '' : fresh.substring(size(before) + (before == '' ? 0 : 1)))",
  fresh: 'before',
}
const NOW = `${EVENT}.startMs == lastAt && !ending && lastAt != null`
const REPLY_COUNTS = `!ending && (lastAt == null || ${EVENT}.endMs >= lastAt)`
const OPEN_TO_END = `${NOW} && (vetoAt == null || vetoAt != lastAt)`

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
        ...(use === 'speak' ? { deleg: 'about != null && about == deleg ? null : deleg' } : {}),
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
  fresh: "''",
  bye: 'false',
  doneBye: 'false',
  ending: 'false',
  kept: "''",
  lastAt: 'null',
  letGoTo: 'null',
  acceptTo: 'null',
  vetoAt: 'null',
  held: '[]',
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
    bye: false,
    doneBye: false,
    ending: false,
    kept: '',
    before: '',
    lastAt: null,
    letGoTo: null,
    acceptTo: null,
    vetoAt: null,
    held: [],
    seq: 0,
    lines: [],
    refs: [],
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
      about: 'deleg',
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
            to: 'handover',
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
            when: `${GUARDED} && ${NOW}`,
            set: { vetoAt: 'lastAt', bye: 'false', doneBye: 'false' },
            ...next,
          },
          {
            when: `((${CLOSED} && ((letGoTo != null && letGoTo >= lastAt) || (doneBye && acceptTo != null && acceptTo >= lastAt))) || (${DONE_ANS} && acceptTo != null && acceptTo >= lastAt)) && ${OPEN_TO_END}`,
            set: { ending: 'true', ...HELD },
            to: 'hang',
          },
          { when: `${CLOSED} && ${OPEN_TO_END}`, set: { bye: 'true', ...HELD }, ...next },
          { when: `${DONE_ANS} && ${OPEN_TO_END}`, set: { doneBye: 'true', ...HELD }, ...next },
          {
            when: `${LET_GO} && ${REPLY_COUNTS} && ((bye && ${STRONG_LET_GO}) || doneBye)`,
            set: { ending: 'true' },
            to: 'hang',
          },
          {
            when: `${LET_GO} && ${REPLY_COUNTS}`,
            set: {
              letGoTo: `${STRONG_LET_GO} ? ${EVENT}.endMs : letGoTo`,
              acceptTo: `${EVENT}.endMs`,
            },
            ...next,
          },
          {
            when: `${ofCall('event')} && batch[i].live.event.t == 'delegation' && back == null`,
            set: { deleg: 'batch[i].live.event.id', step: '1', count: 'count + 1', ...VOIDED },
            to: 'refuse',
          },
          {
            when: `${ofCall('event')} && batch[i].live.event.t == 'delegation'`,
            set: {
              deleg: 'batch[i].live.event.id',
              handed: 'true',
              count: 'count + 1',
              ...VOIDED,
            },
            ...next,
          },
          { when: at(`${is('intake')} && call != null && x.text != ''`), to: 'tell' },
          { when: at(`${is('intake')} && call != null`), to: 'told' },
          {
            when: `${fromBack} && call != null`,
            set: {
              use: `${MARKED} ? ${FIRST}[0] : 'context'`,
              about: `${MARKED} ? dyn(${FIRST}[1]) : null`,
              says: `limit == null ? (${BODY}.trim() == '' ? [] : [${BODY}.trim()]) : chunks(${BODY}, limit)`,
              j: '0',
            },
            to: 'pick',
          },
          {
            when: `${ofCall('event', 'trace')} && batch[i].live.event.t == 'transcript' && batch[i].live.event.who == 'caller'`,
            set: {
              before: KEPT_BACK,
              fresh: `${KEPT_BACK} + (${KEPT_BACK} == '' ? '' : '\\n') + batch[i].live.event.text`,
              kept: "''",
              bye: 'false',
              doneBye: 'false',
              lastAt: `${EVENT}.startMs`,
              letGoTo: `letGoTo != null && letGoTo >= ${EVENT}.startMs ? letGoTo : null`,
              acceptTo: `acceptTo != null && acceptTo >= ${EVENT}.startMs ? acceptTo : null`,
            },
            ...next,
          },
          next,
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
      exits: toAll(['requested', 'settled', 'unavailable'], next),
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
