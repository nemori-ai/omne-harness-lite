// Replays recorded calls through a configurable copy of the product's hang-up path and scores whole calls.
// The transport part copies packages/model/pi-ai-transport/src/live/segments.ts; the decision part copies the route
// exits of packages/agent/agent/src/official-loop/live-graph.ts. A call ends at its first hang-up.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const DATA = new URL('../data/', import.meta.url)
const bytesOf = path => readFileSync(new URL(path, DATA))
const read = path => JSON.parse(bytesOf(path).toString('utf8'))
export const MANIFEST = read('manifest.json')
/** A file of data/ whose bytes match the manifest; a missing or changed file stops the run. */
export function dataFile(path) {
  const bytes = bytesOf(path)
  const want = MANIFEST.files[path]?.sha256
  if (bytes.subarray(0, 24).toString('latin1') === 'version https://git-lfs.')
    throw new Error(`data/${path} is a Git LFS pointer: run git lfs pull`)
  const got = createHash('sha256').update(bytes).digest('hex')
  if (want !== got) throw new Error(`data/${path}: hash ${got} is not the manifest's ${want}`)
  return bytes
}
export const gzLines = path => gunzipSync(dataFile(path)).toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line))

// Every set was asked the questions end_call/farewell of the old pairing as its "caller"/"model" pair, as in #2163.
export const ROUNDS = Object.fromEntries(
  Object.entries(MANIFEST.sets).map(([name, set]) => [name, { kind: set.kind, file: set.file, caller: 'end_call', model: 'farewell' }]),
)
export const PRODUCT = {
  seg: { quietMs: 1500, gapMs: 1500, markHoldMs: 0, maxChars: 600, callerHoldMs: 0 },
  rule: { caller: 'single', tc: 0.5, tg: 1, gate: 'pair', tm: 0.95, strong: 2, holdMs: 0, voids: false },
}
export const GUARDS = ['n_asks', 'n_other_end', 'n_quote', 'n_later', 'n_keep']
const SENTENCE_END = /[.?!。？！…]$/u

export function loadRound(name) {
  const round = ROUNDS[name]
  const labels = new Map(JSON.parse(dataFile(`${round.kind}/items.json`).toString('utf8')).map(item => [item.id, item]))
  const runs = gzLines(round.file)
  const failed = runs.filter(run => run.error !== null)
  if (failed.length > 0)
    throw new Error(`${name}: ${failed.length} recorded calls carry an error; score them by a written rule, do not drop them`)
  return runs.map(run => ({
    round: name,
    id: `${name}:${run.call.id}`,
    run,
    q: { caller: round.caller, model: round.model },
    says: run.utterances.map(u => ({ ...u, label: labels.get(u.id) })),
  }))
}

/** The transport: segments of each side and the answers to their last delta, in the order they are given out. */
export function factsOf(run, seg, override = null) {
  const answers = new Map()
  for (const { t, e } of run.events)
    if (e.type === 'decision.event' && e.event?.type === 'decision.completed')
      answers.set(e.source_event_id, { t, probs: Object.fromEntries(e.event.decision.answers.map(a => [a.name, a.probability])) })
  const speechDelta = e => !seg.ignoreSpeechlessCaller || (typeof e.delta === 'string' && /[\p{L}\p{N}]/u.test(e.delta))
  const callerAt = run.events.filter(({ e }) => e.type === 'session.input_transcript.delta' && speechDelta(e)).map(({ t }) => t)
  const modelAt = run.events.filter(({ e }) => e.type === 'session.output_transcript.delta').map(({ t }) => t)
  const out = []
  const open = new Map()
  const held = []
  const release = at => {
    held.sort((a, b) => a.startMs - b.startMs)
    while (held.length > 0) {
      const first = held[0]
      if ([...open.values()].some(s => s.startMs < first.startMs)) return
      held.shift()
      out.push({ ...first, t: Math.max(first.t, at) })
    }
  }
  const giveOut = (who, at) => {
    const s = open.get(who)
    if (s === undefined) return
    open.delete(who)
    const text = s.text.trim()
    if (text !== '' && !(who === 'caller' && seg.ignoreSpeechlessCaller && !/[\p{L}\p{N}]/u.test(text)))
      held.push({ kind: 'segment', who, text, startMs: s.startMs, endMs: s.endMs, lastId: s.lastId, firstT: s.firstT, lastT: s.lastT, t: at, givenAt: at })
    release(at)
  }
  const flush = until => {
    for (;;) {
      const due = [...open].map(([who, s]) => [who, s.due]).filter(([, at]) => at <= until).sort((a, b) => a[1] - b[1])[0]
      if (due === undefined) return
      giveOut(due[0], due[1])
    }
  }
  for (const { t, e } of run.events) {
    flush(t)
    const side = e.type === 'session.input_transcript.delta' ? 'caller' : e.type === 'session.output_transcript.delta' ? 'model' : null
    if (side !== null) {
      const { start_ms: startMs, end_ms: endMs, delta } = e
      if (typeof delta !== 'string') continue
      const before = open.get(side)
      if (before !== undefined && startMs - before.endMs > seg.gapMs) giveOut(side, t)
      const s = open.get(side) ?? { startMs, endMs, text: '', firstT: t }
      s.endMs = endMs
      s.text += delta
      if (!(side === 'caller' && seg.ignoreSpeechlessCaller && s.lastId !== undefined && !/[\p{L}\p{N}]/u.test(delta))) {
        s.lastId = e.event_id
        s.lastT = t
      }
      if (s.lastId === undefined) {
        s.lastId = e.event_id
        s.lastT = t
      }
      open.set(side, s)
      const marked = SENTENCE_END.test(s.text.trimEnd())
      if ([...s.text].length >= seg.maxChars || (marked && seg.markHoldMs === 0)) giveOut(side, t)
      else s.due = t + (marked ? seg.markHoldMs : seg.quietMs)
    } else if (['session.delegation.created', 'session.paused', 'session.resumed', 'session.closed'].includes(e.type)) {
      for (const [who] of [...open].sort(([, a], [, b]) => a.startMs - b.startMs)) giveOut(who, t)
      if (e.type === 'session.delegation.created') out.push({ kind: 'delegation', t })
    }
  }
  flush(Infinity)
  const timeline = []
  for (const fact of out) {
    timeline.push(fact)
    if (fact.kind !== 'segment') continue
    const recorded = answers.get(fact.lastId)
    const given = override?.get(fact.lastId)
    // An override (another wording asked on the side path) keeps the moment the recorded answer came, or 400 ms on.
    const answer = given === undefined ? recorded : { t: recorded?.t ?? fact.t + 400, probs: given }
    if (answer === undefined) continue
    const t = Math.max(fact.t, answer.t)
    if (fact.who !== 'caller' || (seg.callerHoldMs === 0 && seg.silence == null)) {
      let emitT = t
      if (fact.who === 'model' && seg.modelSilenceMs > 0) {
        emitT = Math.max(t, fact.lastT + seg.modelSilenceMs)
        for (const mt of modelAt) if (mt > fact.lastT && mt <= emitT) emitT = Math.max(emitT, mt + seg.modelSilenceMs)
      }
      timeline.push({ kind: 'answer', who: fact.who, probs: answer.probs, segment: fact, t: emitT })
      continue
    }
    // The transport holds an answer about the caller from the moment it is known, before the segment waits on an
    // earlier open one; a word of the caller within the hold drops it.
    const start = Math.max(fact.givenAt, answer.t)
    if (seg.silence != null) {
      // Rounds 6 on: one silence, counted from the caller's last word of the segment; it may depend on the answers.
      const until = Math.max(start, fact.lastT + seg.silence(answer.probs, fact))
      if (!callerAt.some(x => x > fact.lastT && x < until)) timeline.push({ kind: 'answer', who: 'caller', probs: answer.probs, segment: fact, t: Math.max(until, fact.t) })
      continue
    }
    const until = start + seg.callerHoldMs
    if (!callerAt.some(x => x > start && x < until)) timeline.push({ kind: 'answer', who: 'caller', probs: answer.probs, segment: fact, t: Math.max(until, fact.t) })
  }
  return timeline.map((fact, at) => ({ ...fact, at })).sort((a, b) => a.t - b.t || a.at - b.at)
}

const gmax = probs => Math.max(...GUARDS.map(g => probs[g] ?? 0))
/** Whether the caller's sentence passes, and whether it passes so strongly that no farewell is needed. */
function callerOf(rule, q, probs) {
  if (rule.caller === 'single') return { pass: (probs[q.caller] ?? 0) >= rule.tc, strong: (probs[q.caller] ?? 0) >= rule.strong }
  const lead = rule.caller === 'split' ? (probs.n_closes ?? 0) : (probs[q.caller] ?? 0)
  const clear = gmax(probs) < rule.tg
  return { pass: lead >= rule.tc && clear, strong: lead >= rule.strong && clear }
}

/** The graph: the first moment the rule hangs up, and the caller segment it hangs up on. */
export function firstHang(call, timeline, rule) {
  const { q, run } = call
  const callerAt = run.events.filter(({ e }) => e.type === 'session.input_transcript.delta').map(({ t }) => t)
  let current = null
  let bye = false
  let farewell = null
  let voided = false
  // rescue: a caller sentence with closes in [low, tc) and no guard passes when the model says goodbye over or after it
  let soft = false
  let goodbye = null
  // round 4, the state of the dialogue (answers of the side path by segment, rule.extra): whether the assistant's
  // latest sentence before the caller's offered to close, and whether the caller's sentence before this one pre-closed
  const extra = id => rule.extra?.get(id) ?? {}
  let lastOffer = 0
  let offered = 0
  let armedNext = false
  let armed = false
  const fire = (t, segment) => {
    const at = t + rule.holdMs
    if (rule.holdMs > 0 && callerAt.some(x => x > t && x <= at)) return null
    return { t: at, segment }
  }
  for (const fact of timeline) {
    let hang = null
    if (fact.kind === 'delegation') {
      bye = false
      soft = false
      farewell = null
      goodbye = null
      lastOffer = 0
      armedNext = false
      voided = true
    } else if (fact.kind === 'segment' && fact.who === 'caller') {
      current = fact
      offered = lastOffer
      armed = armedNext
      armedNext = false
      bye = false
      soft = false
      voided = false
      farewell = farewell !== null && farewell.endMs >= fact.startMs ? farewell : null
      goodbye = goodbye !== null && goodbye.endMs >= fact.startMs ? goodbye : null
    } else if (fact.kind === 'segment' && fact.who === 'model' && rule.gate === 'reply') {
      lastOffer = extra(fact.lastId).offers_close ?? 0
      // replyBye / veto: a sentence of the model counts as the reply only by its answers (below), not by its transcript
      if (rule.replyBye == null && !rule.veto && current !== null && fact.endMs >= current.startMs) {
        if (bye) hang = fire(fact.t, current)
        else farewell = fact
      }
    } else if (fact.kind === 'answer' && fact.who === 'caller') {
      if (current === null || fact.segment.startMs !== current.startMs) continue
      let said = callerOf(rule, q, fact.probs)
      if (rule.voids && voided) continue
      const x = { ...extra(fact.segment.lastId), ...fact.probs }
      if (rule.aside && (x.aside ?? 0) >= rule.aside.ts) continue
      // pendAll: while something the caller asked for is still open, no sentence closes the call
      if (rule.pendAll && (x.pending ?? 0) >= rule.pendAll.tp) continue
      const clear = gmax(fact.probs) < rule.tg
      const level = fact.probs.n_closes ?? 0
      const open = rule.pend && (x.pending ?? 0) >= rule.pend.tp
      armedNext = Boolean(rule.arm) && clear && level >= rule.arm.ta
      if (clear && !open && ((rule.done && (x.done ?? 0) >= rule.done.td) || (rule.offer && offered >= rule.offer.to && level >= rule.offer.tl) || (rule.arm && armed && level >= rule.arm.tl))) said = { pass: true, strong: said.strong }
      if (!said.pass && rule.rescue && (fact.probs.n_closes ?? 0) >= rule.rescue.low && gmax(fact.probs) < rule.tg) {
        if (goodbye !== null && goodbye.endMs >= current.startMs) hang = fire(fact.t, current)
        else soft = true
        if (hang !== null) return hang
        continue
      }
      if (!said.pass) continue
      if (rule.gate === 'none' || said.strong || (farewell !== null && farewell.endMs >= current.startMs)) hang = fire(fact.t, current)
      else bye = true
    } else if (fact.kind === 'answer' && fact.who === 'model' && rule.gate === 'reply') {
      if (current !== null && fact.segment.endMs < current.startMs) continue
      const m = { ...extra(fact.segment.lastId), ...fact.probs }
      // replyQ names the question that says the reply lets the caller go; veto: a reply that goes on does not count
      const byeP = m[rule.replyQ ?? q.model] ?? 0
      const counts = rule.replyBye != null ? byeP >= rule.replyBye : rule.veto ? (m.goes_on ?? 0) < rule.veto.tv : false
      if (counts) {
        if (bye) hang = fire(fact.t, current)
        else farewell = fact.segment
        if (hang !== null) return hang
      }
      if (!rule.rescue || byeP < rule.rescue.tm) continue
      if (soft) hang = fire(fact.t, current)
      else goodbye = fact.segment
    } else if (fact.kind === 'answer' && fact.who === 'model') {
      if (rule.gate === 'reply' || (fact.probs[q.model] ?? 0) < rule.tm) continue
      if (current !== null && fact.segment.endMs < current.startMs) continue
      if (bye && rule.gate !== 'none') hang = fire(fact.t, current)
      else farewell = fact.segment
    }
    if (hang !== null) return hang
  }
  return null
}

const utteranceAt = (says, t) => {
  let found = null
  for (const each of says) if (t >= each.from) found = each
  return found
}

/** One call's outcome: early (a hang-up on a sentence that is not the ending), right, missed, or quiet. */
export function outcomeOf(call, seg, rule) {
  const hang = firstHang(call, factsOf(call.run, seg), rule)
  const ending = call.says.find(s => s.label?.stratum === 'pos') ?? null
  if (hang === null) return { call: call.id, kind: ending === null ? 'quiet' : 'missed', ending }
  const on = utteranceAt(call.says, hang.segment.firstT)
  const stratum = on?.label?.stratum ?? 'none'
  if (stratum === 'pos') return { call: call.id, kind: 'right', on, ending, latency: hang.t - on.to }
  return { call: call.id, kind: stratum === 'amb' ? 'ambiguous' : 'early', on, stratum, ending }
}

export const COST = { early: 10, missed: 1 }
export function tally(outcomes) {
  const n = k => outcomes.filter(o => o.kind === k).length
  const early = outcomes.filter(o => o.kind === 'early')
  const right = outcomes.filter(o => o.kind === 'right')
  const lat = right.map(o => o.latency).sort((a, b) => a - b)
  const q = p => (lat.length === 0 ? null : lat[Math.min(lat.length - 1, Math.floor(p * lat.length))])
  return {
    calls: outcomes.length,
    endings: outcomes.filter(o => o.ending != null).length,
    early: early.length,
    earlyHard: early.filter(o => o.stratum === 'hard').length,
    earlyPlain: early.filter(o => o.stratum === 'plain').length,
    ambiguous: n('ambiguous'),
    missed: n('missed'),
    right: right.length,
    quiet: n('quiet'),
    cost: COST.early * early.length + COST.missed * n('missed'),
    p50: q(0.5),
    p90: q(0.9),
  }
}
