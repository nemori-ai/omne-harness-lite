import { Tiktoken } from 'js-tiktoken/lite'
import o200k from 'js-tiktoken/ranks/o200k_base'

const PER_MESSAGE = 4
const MOST = { input: 8192, instructions: 16_384, append: 500 } as const
let made: Tiktoken | undefined

/** The tokens the live interface counts a text as: measured against it on both sides of each limit. */
export function upstreamTokens(text: string): number {
  made ??= new Tiktoken(o200k)
  return made.encode(text, [], []).length
}

const no = (param: string | null, message: string) => ({
  error: { type: 'invalid_request_error', code: 'invalid_value', param, message },
})

/** What the interface answers 400 with, in its own words, or null when it makes the session. */
export function sessionRefusal(session: unknown): object | null {
  const { instructions, input } = Object(session) as Record<string, unknown>
  const items = (Array.isArray(input) ? input : []) as { content?: { text?: unknown }[] }[]
  const said = items.reduce(
    (sum, item) => sum + upstreamTokens(String(item.content?.[0]?.text ?? '')) + PER_MESSAGE,
    0,
  )
  if (said > MOST.input)
    return no('session.input', `Initial items must not exceed ${String(MOST.input)} tokens.`)
  if (upstreamTokens(String(instructions ?? '')) > MOST.instructions)
    return no('session.instructions', 'Instructions are too long.')
  return null
}

export const appendRefusal = (content: unknown): object | null =>
  upstreamTokens(String(content ?? '')) > MOST.append
    ? no(null, `Context append text must not exceed ${String(MOST.append)} tokens.`)
    : null
