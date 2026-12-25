import { describe, expect, it } from 'vitest'
import type { SessionId, SessionLineId, WorkVoice } from '@omne-harness/session-contract'
import manifest from '../../../config/tool-release.json' with { type: 'json' }
import { handedOn, keepsForTheWork } from '../../../src/rows/session-provider/work-voice.ts'

const at = { tenant: {}, session: 'ses_1' } as never
const asked = (voice: WorkVoice | Error) =>
  handedOn(
    {
      async voiceOf() {
        if (voice instanceof Error) throw voice
        return voice
      },
    },
    at,
    'Goal',
  )

describe('whether the agent of a session changes what is kept for its work', () => {
  it('does while the work goes on there, and is told where it goes on when it was handed on', async () => {
    expect(await asked({ kind: 'acts', line: 'ses_1' as SessionLineId })).toBeNull()
    const said = await asked({ kind: 'moved', to: 'ses_2' as SessionId })
    expect(said).toContain('Goal: this session handed its work on to session ses_2')
    expect(said).toContain('Nothing ran')
  })

  it('is not known while who goes on cannot be read: nothing is let through on a guess', async () => {
    expect(await asked({ kind: 'unavailable' })).toBeUndefined()
    expect(await asked(new Error('down'))).toBeUndefined()
  })

  it('is asked of the tools of this release that keep something for the work, and of no other', () => {
    const names = manifest.entries.map(entry => entry.asset.name)
    expect(names.filter(keepsForTheWork).toSorted()).toEqual([
      'Agents',
      'DRB',
      'DynamicWorkflow',
      'Goal',
      'Jobs',
      'Notifications',
      'Schedules',
      'SwitchWorkspace',
    ])
  })
})
