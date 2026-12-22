export type BackgroundRefusal = 'background-not-allowed' | 'ask-wait' | 'waiting' | 'asking-below'

export type BackgroundFacts = Readonly<{
  settled: boolean
  relation: 'foreground' | 'background'
  allowed: boolean
  wait: 'none' | 'ask' | 'other'
  /** TL-87: a position of the call waits on a person. */
  askingBelow: boolean
}>

export type BackgroundVerdict = 'ended' | 'background' | 'movable' | BackgroundRefusal

export function backgroundVerdict(facts: BackgroundFacts): BackgroundVerdict {
  if (facts.settled) return 'ended'
  if (facts.relation === 'background') return 'background'
  if (!facts.allowed) return 'background-not-allowed'
  if (facts.wait === 'ask') return 'ask-wait'
  if (facts.wait !== 'none') return 'waiting'
  return facts.askingBelow ? 'asking-below' : 'movable'
}
