import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import {
  residentDefinitions,
  sessionClosedCommands,
} from '../../../src/rows/session-ad03/closed-commands.ts'

const access = memoryAccess('closed-commands')
const interaction = {
  attendance: 'unattended',
  humanInteraction: false,
  child: false,
  deepest: false,
} as never

describe('the commands a session cannot use, where the tree brings no tool release', () => {
  it('are none for a session that keeps no tool: nothing has to be read to know it', async () => {
    const ctx = new Context()
    expect(await residentDefinitions(ctx, access, [])).toEqual([])
    expect(await sessionClosedCommands(ctx)({ access, residents: [], interaction })).toEqual([])
  })

  it('cannot be told for a session that keeps a tool', async () => {
    const ctx = new Context()
    const kept = [{ capability: 'Ask' }] as never
    expect(await residentDefinitions(ctx, access, kept)).toBeUndefined()
    expect(
      await sessionClosedCommands(ctx)({ access, residents: kept, interaction }),
    ).toBeUndefined()
  })
})
