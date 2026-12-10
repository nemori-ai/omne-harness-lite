// The pooled real calls with their timelines under a given segmentation; the caller's answers of the 342
// single-sentence calls carry round 2's shift and their model side the side-path lets_go, as in opt/mt/eval-real.mjs.
import { loadRound, factsOf, gzLines } from './sim.mjs'
import { seg } from './grid.mjs'
const side = new Map()
for (const r of gzLines('side/caller-wording.jsonl.gz'))
  if (r.error === undefined) side.set(`${r.set}|${r.call}|${r.lastId}`, r.answers)
const sideExtra = new Map()
for (const r of [
  ...gzLines('side/model-offers-close.jsonl.gz'),
  ...gzLines('side/model-lets-go.jsonl.gz'),
]) {
  if (r.error !== undefined) continue
  if (!sideExtra.has(r.call)) sideExtra.set(r.call, new Map())
  const of = sideExtra.get(r.call)
  of.set(r.lastId, { ...of.get(r.lastId), ...r.answers })
}
export const decisionsOf = call =>
  new Map(
    call.run.events
      .filter(({ e }) => e.type === 'decision.event' && e.event?.type === 'decision.completed')
      .map(({ e }) => [
        e.source_event_id,
        Object.fromEntries(e.event.decision.answers.map(a => [a.name, a.probability])),
      ]),
  )
const logit = p => {
  const q = Math.min(0.995, Math.max(0.005, p))
  return Math.log(q / (1 - q))
}
const NAMES = ['closes', 'asks', 'other_end', 'quote', 'later', 'keep']
function shifted(call) {
  const rec = decisionsOf(call)
  return {
    get: id => {
      const r = rec.get(id)
      const a = side.get(`base|${call.id}|${id}`)
      const b = side.get(`asksfix|${call.id}|${id}`)
      if (r === undefined || a === undefined || b === undefined) return r
      return {
        ...r,
        ...Object.fromEntries(
          NAMES.map(n => [
            `n_${n}`,
            1 / (1 + Math.exp(-(logit(r[`n_${n}`] ?? 0) + logit(b[n] ?? 0) - logit(a[n] ?? 0)))),
          ]),
        ),
      }
    },
  }
}
const MT = ['mtdev', 'mtheld', 'mtfresh']
export const calls = [
  ...['dev3', 'fresh'].flatMap(loadRound).map(call => ({
    set: 'recorded',
    call,
    override: shifted(call),
    extra: sideExtra.get(call.id) ?? new Map(),
  })),
  ...MT.flatMap(loadRound).map(call => ({
    set: call.round,
    call,
    override: null,
    extra: decisionsOf(call),
  })),
]
/** Every call with its timeline under one segmentation (the product's by default). */
export const rowsOf = (over = { quietMs: 1500, callerHoldMs: 2000 }) =>
  calls.map(c => ({ ...c, timeline: factsOf(c.call.run, seg(over), c.override) }))
export const rows = rowsOf()
