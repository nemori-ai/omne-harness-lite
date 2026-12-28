import { Service, type Context } from '@deepseek-ai/cordis'
import type { LoopLiveLine, LoopOpenings } from '@omne-harness/agent-contract'
import type { LiveIntake, LiveLegs } from '@omne-harness/live-contract'
import { LiveLegsService } from '@omne-harness/live-cordis-contract/cordis'
import { ModelLiveHandshakeService } from '@omne-harness/model-cordis-contract/cordis'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { createLegHandshake, liveSources, type LegCalls } from './index.ts'

/** Provides `liveLegs`: the device side of the legs and of the input sources of their calls. */
export class LiveLegsProvider extends LiveLegsService {
  readonly offer: LiveLegs['offer']
  readonly recognize: LiveLegs['recognize']
  readonly leave: LiveLegs['leave']
  readonly lose: LiveLegs['lose']
  readonly subscribe: LiveLegs['subscribe']
  readonly holds: LiveLegs['holds']
  readonly sources: LiveIntake['sources']
  readonly switch: LiveIntake['switch']

  constructor(ctx: Context, legs: LiveLegs, intake: LiveIntake) {
    super(ctx)
    this.offer = input => legs.offer(input)
    this.recognize = input => legs.recognize(input)
    this.leave = input => legs.leave(input)
    this.lose = input => legs.lose(input)
    this.subscribe = (input, listener) => legs.subscribe(input, listener)
    this.holds = (tenant, session) => legs.holds(tenant, session)
    this.sources = input => intake.sources(input)
    this.switch = input => intake.switch(input)
  }
}

/** What the front of a call works with: the session the call is with, to give it things and to open on its conversation. */
export class LiveFrontService extends Service {
  static readonly provide = 'liveFront'
  readonly line: LoopLiveLine<unknown>
  readonly openings: LoopOpenings<unknown>

  constructor(
    ctx: Context,
    ports: Readonly<{ line: LoopLiveLine<unknown>; openings: LoopOpenings<unknown> }>,
  ) {
    super(ctx, LiveFrontService.provide)
    this.line = ports.line
    this.openings = ports.openings
  }
}
export const liveFrontKey = LiveFrontService.provide

/** Provides `modelLiveHandshake` over the legs given. */
export class LiveHandshakeProvider extends ModelLiveHandshakeService {
  readonly offer: ModelLiveHandshakeService['offer']
  readonly answer: ModelLiveHandshakeService['answer']
  readonly notOpened: ModelLiveHandshakeService['notOpened']
  readonly ended: ModelLiveHandshakeService['ended']

  constructor(ctx: Context, legs: LegCalls) {
    super(ctx)
    const port = createLegHandshake(legs)
    this.offer = port.offer
    this.answer = port.answer
    this.notOpened = port.notOpened
    this.ended = port.ended
  }
}

/** Registers the sources Live sends from, as the given component, while Session's registration point is there. */
export function liveSourcesPlugin(component: string) {
  return {
    name: 'live-sources',
    inject: [sessionInputSourcesKey],
    apply(ctx: Context) {
      for (const source of liveSources(component)) ctx.sessionInputSources.register(source)
    },
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    liveFront: LiveFrontService
  }
}
