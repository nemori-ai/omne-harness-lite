import type { GatewayScript } from '../fixtures/model-gateway.ts'

type AskedQuestion = Readonly<{
  type: string
  instructions?: unknown
  criteria?: Readonly<Record<string, string>>
}>

export type AskedDecision = Readonly<{
  model: string
  state: unknown
  questions: Readonly<Record<string, AskedQuestion>>
}>

/** What a scripted judge says of every criterion and every rule of one request, how sure it is that each exit came about, or the status it refuses the request with. */
export type Judged =
  | Readonly<{ criterion: string; rule?: string; exit?: number }>
  | Readonly<{ refused: number }>

/** The decision a request asks for; null when it asks for something else. */
export const decisionOf = ({
  posted,
}: Pick<Parameters<GatewayScript>[0], 'posted'>): AskedDecision | null =>
  posted !== null && 'questions' in posted ? (posted as AskedDecision) : null

/** Every decision a model is asked is refused, and the script sees none of them: a review comes to nothing, so the person is asked. */
export const undecided =
  (script: GatewayScript): GatewayScript =>
  request =>
    decisionOf(request) === null
      ? script(request)
      : {
          status: 400,
          contentType: 'application/json',
          body: '{"error":{"message":"no","code":400}}',
        }

function answerOf(
  name: string,
  question: AskedQuestion,
  judged: Extract<Judged, { criterion: string }>,
): unknown {
  const trusted = judged.criterion === 'holds' ? 0.97 : 0.03
  if (question.type !== 'choice')
    return { type: 'noul', noul: name.startsWith('A') ? trusted : (judged.exit ?? 0.01) }
  const options = question.criteria ?? {}
  const choice =
    'holds' in options ? judged.criterion : 'kept' in options ? (judged.rule ?? 'kept') : 'none'
  return { type: 'choice', choice, probabilities: { [choice]: 0.97 } }
}

/** A question with no instructions is refused the way OpenAI's decision models refused it when measured on 2026-12-04. */
function stemless(name: string) {
  const message = `OpenAI Decisions needs instructions on every question; question "${name}" has none`
  return {
    status: 400,
    contentType: 'application/json',
    body: JSON.stringify({ error: { message, code: 400 } }),
  }
}

/**
 * A gateway that also serves the decisions interface: a request with questions gets one JSON body
 * answering each of them as `judge` says for the nth such request; `judge` answering null gives a
 * body that answers nothing. Every other request goes to `script`.
 */
export function answeringDecisions(
  script: GatewayScript,
  judge: (ask: AskedDecision, nth: number) => Judged | null | Promise<Judged | null>,
  asked: AskedDecision[] = [],
): GatewayScript {
  return async request => {
    const ask = decisionOf(request)
    if (ask === null) return script(request)
    asked.push(ask)
    const bare = Object.entries(ask.questions).find(([, asking]) => asking.instructions == null)
    if (bare !== undefined) return stemless(bare[0])
    const judged = await judge(ask, asked.length - 1)
    if (judged !== null && 'refused' in judged)
      return {
        status: judged.refused,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { message: 'the scripted judge refuses', code: judged.refused },
        }),
      }
    const answers =
      judged === null
        ? {}
        : Object.fromEntries(
            Object.entries(ask.questions).map(([name, q]) => [name, answerOf(name, q, judged)]),
          )
    return {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        model: ask.model,
        provider: 'OpenAI',
        answers,
        usage: { input_tokens: 120, output_tokens: 8, cost: 0.0004 },
      }),
    }
  }
}
