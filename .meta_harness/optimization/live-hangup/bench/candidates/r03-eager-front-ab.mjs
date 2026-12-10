// Round 3 Tier-2 candidate: r02 policy evaluated under co-adapted eager closing instructions (front-close-r03.txt, rejected).
import r02 from './r02-two-order-automaton.mjs'

export default {
  name: 'r03: r02 automaton + eager sender closing instruction (front-close-r03.txt, Tier-2 live A/B)',
  seg: r02.seg,
  policy: r02.policy,
}
