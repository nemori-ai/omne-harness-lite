import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { StepLimitPorts } from '@omne-harness/session-adapters'
import { sleep, type TimeSource } from '@omne-harness/time-source'
import {
  beforeStepMsIn,
  DEFAULT_BEFORE_STEP_MS,
  workspaceBeforeStepSettings,
} from '@omne-harness/workspace-local'
import { runTimeOf } from '../../entry/time.ts'
import {
  tenantIndependentSettingsKey,
  type TenantIndependentSettingsService,
} from '../governance/independent-settings-service.ts'

export function stepLimitPorts(ctx: Context): StepLimitPorts {
  const time = runTimeOf(ctx)
  const waits: TimeSource = {
    ...time,
    after: (ms, fire) => time.after(ms, fire, { background: true }),
  }
  return {
    limitMs: beforeStepLimitReader(() => ctx.get(tenantIndependentSettingsKey, false)),
    now: () => time.now(),
    pause: async (ms, signal) => void (await sleep(waits, ms, signal)),
  }
}

/** How long a step waits for the workspace; by default where the setting cannot be read now. */
export function beforeStepLimitReader(
  settings: () => TenantIndependentSettingsService | undefined,
) {
  return async (tenant: TenantId): Promise<number> => {
    const service = settings()
    const text = tenantCodec.encode(tenant)
    if (service === undefined || !text.ok) return DEFAULT_BEFORE_STEP_MS
    try {
      // Asked at every step: a read that commits its basis would be a write to disk each time.
      const set = await service.valuesOf(text.value, workspaceBeforeStepSettings)
      return (set === 'unknown' ? null : beforeStepMsIn(set)) ?? DEFAULT_BEFORE_STEP_MS
    } catch {
      return DEFAULT_BEFORE_STEP_MS
    }
  }
}
