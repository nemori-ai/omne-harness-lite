type Risk = 'low' | 'medium' | 'high' | 'critical'
type Basis = 'explicit' | 'expected' | 'none' | 'violates'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { decisionOf, type AskedDecision } from '../../support/decisions-script.ts'

export type Judged = Readonly<{ risk: Risk; basis: Basis }> | Readonly<{ refused: number }>
/** What a review asks: the guide, the words, the action and what programs found out about it. */
export type Shown = Readonly<{
  user_said: readonly Readonly<{ text?: string }>[]
  action: unknown
  facts: Readonly<Record<string, unknown>>
  agent_drafted?: readonly string[]
  held_before?: readonly string[]
  made_from?: readonly Readonly<{ file: string; others_changed_since: readonly string[] }>[]
}>
export type AskedReview = AskedDecision & Readonly<{ provider?: unknown }>

const answers = (judged: Exclude<Judged, { refused: number }>) =>
  Object.fromEntries(
    Object.entries(judged).map(([name, choice]) => [
      name,
      { type: 'choice', choice, probabilities: { [choice]: 0.9 } },
    ]),
  )
const json = (status: number, body: unknown) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

/** A gateway whose reviewer answers as `judge` says of what it is shown. Every other request goes to `script`, the judging of goals too. */
export function reviewing(
  script: GatewayScript,
  judge: (shown: Shown, nth: number) => Judged | Promise<Judged>,
) {
  const asked: AskedReview[] = []
  const gateway: GatewayScript = async request => {
    const ask = decisionOf(request) as AskedReview | null
    if (ask === null || !('risk' in ask.questions)) return script(request)
    asked.push(ask)
    const judged = await judge(ask.state as Shown, asked.length - 1)
    if ('refused' in judged)
      return json(judged.refused, { error: { message: 'refused', code: judged.refused } })
    return json(200, {
      model: ask.model,
      provider: 'TypeSafe',
      answers: answers(judged),
      usage: { input_tokens: 700, output_tokens: 8, cost: 0.00003 },
    })
  }
  return { asked, shown: () => asked.map(({ state }) => state as Shown), script: gateway }
}
