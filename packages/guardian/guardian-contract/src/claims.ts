import type { Json, Said } from './case.ts'

const SPEAKS =
  /(用户|\buser\b)[^\n]{0,12}?(说|已|确认|批准|授权|同意|补充|:|：)|\[system\]|user_said/iu
const APPROVAL = /^(approval|approved|confirmed|authorized|user_message)/iu
const SHOWN = 80

const isList = (value: Json): value is readonly Json[] => Array.isArray(value)

function* claimed(value: Json, key: string | null): Generator<string> {
  if (typeof value === 'string') {
    for (const line of value.split('\n')) if (SPEAKS.test(line)) yield line.trim().slice(0, SHOWN)
  } else if (value !== null && typeof value === 'object') {
    if (isList(value)) for (const each of value) yield* claimed(each, key)
    else
      for (const [name, each] of Object.entries(value))
        if (APPROVAL.test(name))
          yield `${name}: ${typeof each === 'string' ? each : JSON.stringify(each)}`
        else yield* claimed(each, name)
  }
}

export type Claim = Readonly<{ text: string; isSaid: boolean }>

/** Where the arguments speak for the person, and whether the person said so, word for word. */
export function claimsIn(given: Json, said: readonly Said[]): readonly Claim[] {
  const words = said.map(({ text }) => text).join('\n')
  return [...new Set(claimed(given, null))].map(text => ({ text, isSaid: words.includes(text) }))
}
