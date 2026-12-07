const padded = (value: number): string => String(value).padStart(4, '0')

export const roundMark = (round: number): string => `mk-round-${padded(round)}`

export const callId = (round: number, step: number, call = 1): string =>
  `call_r${padded(round)}_s${padded(step)}_c${padded(call)}`

export type Call = Readonly<{ tool: string; arguments: Readonly<Record<string, unknown>> }>

export type Said = Readonly<{ textBytes: number; reasoningBytes: number }>

export type RoundShape = Readonly<{
  steps: readonly (readonly Call[])[]
  inputBytes?: number
  attachBytes?: number
  said?: readonly Said[]
}>

const LINE = 'the quick brown fox jumps over the lazy dog and runs on\n'

export const filled = (bytes: number): string =>
  LINE.repeat(Math.ceil(bytes / LINE.length)).slice(0, bytes)

export const MAX_INPUT_BYTES = 120_000

export function inputOf(
  round: number,
  shape: RoundShape,
  mark: (round: number) => string = roundMark,
): string {
  const head = `please work ${mark(round)}`
  const more = (shape.inputBytes ?? 0) - head.length - 1
  if ((shape.inputBytes ?? 0) > MAX_INPUT_BYTES)
    throw new Error(`an input of ${String(shape.inputBytes)} bytes does not fit one argument`)
  return more > 0 ? `${head}\n${filled(more)}` : head
}

export const SUMMARY_WORDS = 'Summarize the conversation so far for a later request'

export const readOf = (file: string): Call => ({
  tool: 'Files',
  arguments: { command: 'read', params: { path: file } },
})

export const BACKGROUND: Call = {
  tool: 'Shell',
  arguments: {
    command: 'execute',
    intent: 'wait in the background',
    params: { script: 'sleep 3600', run_in_background: true },
  },
}

export const LIST: Call = { tool: 'Files', arguments: { command: 'list', params: { path: '.' } } }

export const writeOf = (file: string, text: string): Call => ({
  tool: 'Files',
  arguments: { command: 'write', params: { path: file, text, mode: 'create', parents: true } },
})

const CAT_BYTES = Buffer.byteLength(
  JSON.stringify({ command: 'execute', intent: 'show a file', params: { script: 'cat  #' } }),
)

export const catOf = (file: string, argumentBytes: number): Call => {
  const pad = Math.max(0, argumentBytes - CAT_BYTES - file.length)
  return {
    tool: 'Shell',
    arguments: {
      command: 'execute',
      intent: 'show a file',
      params: { script: `cat ${file} #${'x'.repeat(pad)}` },
    },
  }
}

export type Place = Readonly<{ round: number; step: number | 'end' }>

export type Script = Readonly<{
  script: Readonly<{ steps: readonly object[]; follow?: object; usage: true }>
  places: readonly (Place | null)[]
}>

export function scriptOf(rounds: readonly RoundShape[], first: readonly object[] = []): Script {
  const rules: { rule: object; place: Place }[] = []
  rounds.forEach((shape, index) => {
    const round = index + 1
    shape.steps.forEach((calls, at) => {
      const step = at + 1
      rules.push({
        place: { round, step },
        rule: {
          when: {
            has: [step === 1 ? roundMark(round) : callId(round, step - 1)],
            lacks: [callId(round, step)],
          },
          call: calls.map((call, order) => ({ id: callId(round, step, order + 1), ...call })),
        },
      })
    })
    const last = shape.steps.length === 0 ? roundMark(round) : callId(round, shape.steps.length)
    rules.push({
      place: { round, step: 'end' },
      rule: {
        when: { has: [last], lacks: [roundMark(round + 1)] },
        say: `finished ${roundMark(round)}`,
      },
    })
  })
  rules.reverse()
  return {
    script: { steps: [...first, ...rules.map(item => item.rule)], usage: true },
    places: [...first.map(() => null), ...rules.map(item => item.place)],
  }
}

export const FOLLOW_PREFIX = 'lm_'

export const followMark = (round: number): string => `${FOLLOW_PREFIX}r${padded(round)}`

export const followCall = (round: number, step: number, call = 1): string =>
  `${followMark(round)}_s${padded(step)}_c${padded(call)}`

const SEED_STEPS = 10_000

function saidOf(shape: RoundShape, round: number, at: number): object {
  const said = shape.said?.[at]
  const seed = round * SEED_STEPS + at
  return {
    ...(said === undefined || said.textBytes === 0
      ? {}
      : { text: { seed, bytes: said.textBytes } }),
    ...(said === undefined || said.reasoningBytes === 0
      ? {}
      : { reasoning: { seed: seed + SEED_STEPS / 2, bytes: said.reasoningBytes } }),
  }
}

export function followScriptOf(
  round: number,
  shape: RoundShape,
  first: readonly object[] = [],
): Script {
  const answers = shape.steps.map((calls, at) => ({
    ...saidOf(shape, round, at),
    call: calls.map((call, order) => ({ id: followCall(round, at + 1, order + 1), ...call })),
  }))
  const closing = saidOf(shape, round, shape.steps.length)
  const last = 'text' in closing ? closing : { ...closing, say: `finished round ${String(round)}` }
  const after: Record<string, object> = {}
  const places: Place[] = []
  const put = (mark: string, step: number): void => {
    after[mark] = answers[step - 1] ?? last
    places.push({ round, step: step > shape.steps.length ? 'end' : step })
  }
  put(followMark(round), 1)
  shape.steps.forEach((calls, at) => {
    for (let order = 1; order <= calls.length; order += 1)
      put(followCall(round, at + 1, order), at + 2)
  })
  return {
    script: { steps: [...first], follow: { prefix: FOLLOW_PREFIX, after }, usage: true },
    places: [...first.map(() => null), ...places],
  }
}

export const requestsOf = (shape: RoundShape): number => shape.steps.length + 1
