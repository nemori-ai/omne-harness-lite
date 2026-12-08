import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { ENDED_LEG_RETENTION_MS, LEG_EXPIRY_MS, LegRegistry } from '@omne-harness/live'
import { loopLackText } from '@omne-harness/agent-contract'
import {
  createLegInputFate,
  createLegSessionInput,
  NO_LIVE_MODEL,
  type LegSessionPorts,
} from '@omne-harness/live-adapters'
import {
  LiveHandshakeProvider,
  LiveLegsProvider,
  liveLegSourcePlugin,
} from '@omne-harness/live-adapters/cordis'
import { liveLegsKey } from '@omne-harness/live-cordis-contract/cordis'
import { modelLiveHandshakeKey } from '@omne-harness/model-cordis-contract/cordis'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { defineRow } from '../../row.ts'
import { accessIdentityOfCall } from '../server-entry/identity.ts'
import { principalFacts } from '../session-access/index.ts'
import { loopSelections, loopTargets } from '../session-access/loops.ts'
import { inputFateRead } from '../session-input-sources/port.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)

/** How the check of a loop says no live model can be chosen now: the same text it writes, so the two cannot drift. */
const NO_LIVE_MODEL_TEXT = loopLackText({ what: 'model-kind', kind: 'live' })

/** The policy of the legs: how long a ready leg waits for a call (`expiryMs`), how long an ended one is kept (`endedRetentionMs`). */
export const liveConfig = z.strictObject({
  expiryMs: positive.default(LEG_EXPIRY_MS),
  endedRetentionMs: positive.default(ENDED_LEG_RETENTION_MS),
})

/** Session as the port of a leg needs it: the member of the login, the definition, the check of the loop, the intake. */
function legSessionPorts(ctx: Context): LegSessionPorts<Principal> {
  const identity = accessIdentityOfCall(ctx)
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const selections = loopSelections(ctx)
  const targets = loopTargets(ctx)
  return {
    async caller(tenant, login) {
      const issued = identity.resume(tenant, login)
      if (issued.outcome !== 'issued') return issued.outcome === 'denied' ? 'denied' : 'unavailable'
      const fact = principalFacts.describe(issued.principal)
      return fact === undefined ? 'unavailable' : { principal: issued.principal, ...fact }
    },
    async definition(access) {
      const read = await selections.read(access)
      if (read.kind === 'read') return read.definition
      return read.kind === 'refused' ? { failure: read.failure } : 'unavailable'
    },
    async loop(input) {
      const check = await targets.check(input)
      if (check.kind !== 'refused' || check.reason !== 'unfit') return check
      const lacks = (check.detail ?? '').split('; ')
      return lacks.includes(NO_LIVE_MODEL_TEXT) ? { kind: 'refused', reason: NO_LIVE_MODEL } : check
    },
    accept() {
      const work = (intake.get(sessionKey, false) as SessionService | undefined)?.work
      return work && (request => work.accept(request))
    },
  }
}

/** The legs of this process: the device side, Model's handshake port and the source `live.leg`.
 * It re-runs on a swap: the legs live in this row alone, and each one it held ends as lost. */
export const liveRow = defineRow({
  row: 'live',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [liveLegsKey, modelLiveHandshakeKey],
    injects: [principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: liveConfig,
  async body(ctx, raw) {
    const policy = liveConfig.parse(raw)
    const ports = legSessionPorts(ctx)
    const legs = new LegRegistry({
      sessionInput: createLegSessionInput(ports),
      inputFate: createLegInputFate({ caller: ports.caller, fate: inputFateRead(ctx) }),
      policy,
    })
    ctx.effect(() => () => legs.dispose())
    new LiveLegsProvider(ctx, legs)
    new LiveHandshakeProvider(ctx, legs)
    ctx.plugin(liveLegSourcePlugin)
    return {
      async stop() {
        legs.dispose()
        return { kind: 'settled' as const }
      },
    }
  },
})
