import { Service, type Context } from '@deepseek-ai/cordis'
import type { LiveLegs } from '@omne-harness/live-contract'

/** The entries of the device side: an offer, the same offer again, leaving, losing the device's way in, and the changes of one leg. */
export type LiveDeviceLegs = Pick<LiveLegs, 'offer' | 'recognize' | 'leave' | 'lose' | 'subscribe'>

/** The legs of this process, as a device reaches them. @owner packages/live/live-cordis-contract */
export abstract class LiveLegsService extends Service implements LiveDeviceLegs {
  static readonly provide = 'liveLegs'

  constructor(ctx: Context) {
    super(ctx, LiveLegsService.provide)
  }

  abstract readonly offer: LiveLegs['offer']
  abstract readonly recognize: LiveLegs['recognize']
  abstract readonly leave: LiveLegs['leave']
  abstract readonly lose: LiveLegs['lose']
  abstract readonly subscribe: LiveLegs['subscribe']
}
export const liveLegsKey = LiveLegsService.provide
