import type { Context } from '@deepseek-ai/cordis'
import type { LiveLegs } from '@omne-harness/live-contract'
import { LiveLegsService } from '@omne-harness/live-cordis-contract/cordis'
import { ModelLiveHandshakeService } from '@omne-harness/model-cordis-contract/cordis'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { createLegHandshake, LIVE_LEG_SOURCE } from './index.ts'

/** Provides `liveLegs`: the device side of the legs given. */
export class LiveLegsProvider extends LiveLegsService {
  readonly offer: LiveLegs['offer']
  readonly recognize: LiveLegs['recognize']
  readonly leave: LiveLegs['leave']
  readonly lose: LiveLegs['lose']
  readonly subscribe: LiveLegs['subscribe']

  constructor(ctx: Context, legs: LiveLegs) {
    super(ctx)
    this.offer = input => legs.offer(input)
    this.recognize = input => legs.recognize(input)
    this.leave = input => legs.leave(input)
    this.lose = input => legs.lose(input)
    this.subscribe = (input, listener) => legs.subscribe(input, listener)
  }
}

/** Provides `modelLiveHandshake` over the legs given. */
export class LiveHandshakeProvider extends ModelLiveHandshakeService {
  readonly offer: ModelLiveHandshakeService['offer']
  readonly answer: ModelLiveHandshakeService['answer']
  readonly notOpened: ModelLiveHandshakeService['notOpened']
  readonly ended: ModelLiveHandshakeService['ended']

  constructor(ctx: Context, legs: LiveLegs) {
    super(ctx)
    const port = createLegHandshake(legs)
    this.offer = port.offer
    this.answer = port.answer
    this.notOpened = port.notOpened
    this.ended = port.ended
  }
}

/** Registers the source `live.leg` while Session's registration point is there. */
export const liveLegSourcePlugin = {
  name: 'live-leg-source',
  inject: [sessionInputSourcesKey],
  apply(ctx: Context) {
    ctx.sessionInputSources.register(LIVE_LEG_SOURCE)
  },
}
