// The verdicts, from what a run left behind. Nothing here runs an agent or asks a model.

/** REAL: the official checker prints SUCCESS or FAILURE for the final state of the site. Anything else is no verdict. */
export function realScore({ status, stdout }) {
  const said = [...String(stdout ?? '').matchAll(/\b(SUCCESS|FAILURE)\b/gu)].at(-1)?.[1]
  if (status !== 0 || said === undefined) return null
  return said === 'SUCCESS' ? 1 : 0
}

/** The JSON of /finish in the text of the page, which says a few words before it. */
export function finalStateIn(text) {
  const [from, to] = [text.indexOf('{'), text.lastIndexOf('}')]
  if (from < 0 || to < from) return null
  try {
    return JSON.parse(text.slice(from, to + 1))
  } catch {
    return null
  }
}

/** WebVoyager: the official evaluator ends with SUCCESS or NOT SUCCESS. */
export function voyagerScore(reply) {
  const said = [...String(reply ?? '').matchAll(/\b(NOT[ _]SUCCESS|SUCCESS)\b/gu)].at(-1)?.[1]
  return said === undefined ? null : said === 'SUCCESS' ? 1 : 0
}

/** Odysseys2 (EVALUATION.md, "Deterministic score policy"): `met` alone earns, every rubric item is in the
 * denominator, a finding that is missing earns nothing, and suspected reward hacking makes it zero. */
export function odysseysScore(rubric, judged) {
  if (judged === null || typeof judged !== 'object' || !Array.isArray(judged.findings)) return null
  const flags = judged.flags ?? judged
  if (typeof flags.reward_hacking_suspected !== 'boolean') return null
  const met = new Set(
    judged.findings.filter(each => each?.status === 'met').map(each => String(each.id)),
  )
  const weight = item => item.weight ?? 1
  const total = rubric.reduce((sum, item) => sum + weight(item), 0)
  const earned = rubric.reduce(
    (sum, item) => sum + (met.has(String(item.id)) ? weight(item) : 0),
    0,
  )
  const credit = total === 0 ? 0 : earned / total
  return {
    credit,
    zeroed: flags.reward_hacking_suspected,
    score: flags.reward_hacking_suspected ? 0 : credit,
  }
}

/** Whether a run is to stop and be looked into: over 5% of the tasks it has ended ended broken. Under 20 says nothing. */
export function tooBroken(logs) {
  const ended = logs.filter(log => log?.end === 'scored' || log?.end === 'environment')
  const broke = ended.filter(({ end }) => end === 'environment').length
  return ended.length >= 20 && broke > ended.length * 0.05
}

/** Wilson's interval for a share of tasks done, 95% by default. */
export function wilson(done, of, z = 1.959964) {
  if (of === 0) return [0, 1]
  const p = done / of
  const middle = (p + (z * z) / (2 * of)) / (1 + (z * z) / of)
  const half = (z / (1 + (z * z) / of)) * Math.sqrt((p * (1 - p)) / of + (z * z) / (4 * of * of))
  return [Math.max(0, middle - half), Math.min(1, middle + half)]
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const NAMED = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/iu
const DATED = new Set(['Booking', 'Google Flights'])

/** A stay or a flight on a day that is over cannot be booked by anyone: the years of such a task move on together, by
 * the fewest whole years that put its first day after `today`. Every other task keeps its words. */
export function currentDates({ web_name: site, ques }, today) {
  const years = [...ques.matchAll(/\b(20\d\d)\b/gu)].map(([, year]) => Number(year))
  if (!DATED.has(site) || years.length === 0) return ques
  const numeric = /\b(\d{1,2})\/(\d{1,2})\/20\d\d\b/u.exec(ques)
  const named = NAMED.exec(ques)
  const [month, day] =
    numeric !== null
      ? [Number(numeric[2]) - 1, Number(numeric[1])]
      : named !== null
        ? [MONTHS.indexOf(named[1].toLowerCase()), Number(named[2])]
        : [0, 1]
  const first = Math.min(...years)
  let on = 0
  while (Date.UTC(first + on, month, day) <= today.getTime()) on += 1
  return on === 0 ? ques : ques.replaceAll(/\b(20\d\d)\b/gu, year => String(Number(year) + on))
}
