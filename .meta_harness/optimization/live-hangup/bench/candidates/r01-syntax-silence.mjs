// Round 1 candidate: domain-pure syntax-adaptive caller silence (1600 ms marked / 1850 ms unmarked).
import { AND } from '../exchange.mjs'
const SENTENCE_END = /[.?!。？！…]$/u

export default {
  name: 'r01: syntax-adaptive caller silence (1600 ms marked / 1850 ms unmarked)',
  seg: {
    quietMs: 1500,
    callerHoldMs: 0,
    silence: (_probs, fact) =>
      SENTENCE_END.test(fact.text.trimEnd()) && [...fact.text.trim()].length >= 2 ? 1600 : 1850,
  },
  policy: AND(0.2, 0.9),
}
