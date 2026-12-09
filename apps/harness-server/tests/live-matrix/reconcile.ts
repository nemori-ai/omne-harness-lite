import { createUpstreamCache } from '@omne-harness/pi-ai-transport/simulated'
import { createGatewayCache } from '../../src/lab/model-gateway/cache.ts'
import { SURVEY_PATH, digestOf, surveyChains, type Survey } from './upstream-survey.ts'

/**
 * Sends the requests of a survey through the cache simulation of the lab gateway at the moments they were sent,
 * and names each request the simulation reads or writes otherwise than the upstream reported. Tokens are the
 * upstream's own: a prefix takes its count from the first request that reads or writes up to it.
 */
export function reconcileSurvey(survey: Survey, make = createUpstreamCache): readonly string[] {
  const bodies = new Map(
    surveyChains(survey.run, survey.route)
      .flat()
      .map(step => [step.id, step.body]),
  )
  const cache = createGatewayCache(make)
  const counted = new Map<string, number>()
  const differing: string[] = []
  for (const sent of survey.exchanges) {
    const body = bodies.get(sent.id)
    const taken =
      body === undefined || digestOf(body) !== sent.digest
        ? null
        : cache.take({ path: SURVEY_PATH, rawBody: body }, Date.parse(sent.at))
    if (taken === null) {
      differing.push(`${sent.id}: the survey no longer builds the request that was recorded`)
      continue
    }
    const { read, written } = taken.reading
    const prefix = (at: number): string => taken.wire.digestAt(at) ?? ''
    const expected = read === 0 ? 0 : counted.get(prefix(read))
    if (expected === undefined ? sent.read === 0 : expected !== sent.read)
      differing.push(
        `${sent.id}: the upstream read ${String(sent.read)}, the simulation ${String(expected ?? 'an entry')} at block ${String(read)}`,
      )
    if (read > 0) counted.set(prefix(read), sent.read)
    const last = written.at(-1)
    const cached = sent.read + sent.write
    const before = last === undefined ? undefined : counted.get(prefix(last.at))
    if ((last === undefined) !== (sent.write === 0) || (before !== undefined && before !== cached))
      differing.push(
        `${sent.id}: the upstream wrote ${String(sent.write)}, the simulation ${last === undefined ? 'nothing' : `up to block ${String(last.at)}`}`,
      )
    if (last !== undefined) counted.set(prefix(last.at), cached)
  }
  return differing
}
