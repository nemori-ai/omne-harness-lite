import { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { readTenantText } from '@omne-harness/public-contract'
import type { SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { noteCommits } from '../../../src/rows/server-entry/unit-notes.ts'
import { UnitActivity } from '../../../src/unit-activity.ts'

const TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const TENANT = readTenantText(TEXT) as TenantId

describe('the commits of sessions, as a worker notes them for the daemon', () => {
  it('each is noted under the unit the door routes by, with what it wrote; one of a tenant with no text is not', async () => {
    const ctx = new Context()
    const activity = new UnitActivity()
    noteCommits(ctx, activity)
    const commit = (tenant: TenantId, session: string, kinds: readonly string[]) =>
      ctx.parallel(
        'session-cordis-contract/committed',
        tenant,
        session as SessionId,
        '1' as never,
        {} as never,
        kinds,
      )
    await commit(TENANT, 'ses_run', ['run.started'])
    await commit(TENANT, 'ses_note', ['session.mode-changed'])
    await commit({ organization: 'not one', account: 'nor this' } as never, 'ses_x', [
      'run.started',
    ])
    expect(activity.beat()).toEqual({
      working: [`${TEXT}/ses_note`, `${TEXT}/ses_run`],
      running: [`${TEXT}/ses_run`],
    })
    activity.beat()
    expect(activity.beat()).toEqual({
      working: [`${TEXT}/ses_run`],
      running: [`${TEXT}/ses_run`],
    })
  })
})
