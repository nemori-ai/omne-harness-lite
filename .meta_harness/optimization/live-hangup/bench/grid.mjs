// Evaluates many (segmentation, rule) pairs on a set of calls; segments are computed once per segmentation.
import { factsOf, firstHang, tally, PRODUCT } from './sim.mjs'

const utteranceAt = (says, t) => {
  let found = null
  for (const each of says) if (t >= each.from) found = each
  return found
}
export function evaluate(calls, segs, rules) {
  const rows = []
  for (const seg of segs) {
    const lines = calls.map(call => ({ call, timeline: factsOf(call.run, seg) }))
    for (const rule of rules) {
      const outcomes = lines.map(({ call, timeline }) => {
        const hang = firstHang(call, timeline, rule)
        const ending = call.says.find(s => s.label?.stratum === 'pos') ?? null
        if (hang === null)
          return { call: call.id, kind: ending === null ? 'quiet' : 'missed', ending }
        const on = utteranceAt(call.says, hang.segment.firstT)
        const stratum = on?.label?.stratum ?? 'none'
        if (stratum === 'pos')
          return { call: call.id, kind: 'right', on, ending, latency: hang.t - on.to }
        return {
          call: call.id,
          kind: stratum === 'amb' ? 'ambiguous' : 'early',
          on,
          stratum,
          ending,
        }
      })
      rows.push({ seg, rule, t: tally(outcomes), outcomes })
    }
  }
  return rows
}
export const rule = over => ({ ...PRODUCT.rule, ...over })
export const seg = over => ({ ...PRODUCT.seg, ...over })
