// The anchor itself as a candidate: comparing it with the anchor must change no call. Copy this file to start one.
import { clock, AND } from '../exchange.mjs'

export default { name: 'anchor (copy)', seg: clock(2000), policy: AND(0.2, 0.9) }
