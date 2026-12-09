import { describe, expect, it } from 'vitest'
import type { ResidentAdoption, ResidentTool } from '@omne-harness/session-contract'
import { adoptedNotice, noticed } from '../../../src/rows/adoption-sources/notice.ts'

const tool = (capability: string): ResidentTool => ({
  capability,
  version: '1',
  shape: capability as never,
  admitted: { owner: 'test', record: capability, revision: '1', digest: `sha256:${capability}` },
})

describe('the notice of the tools an adoption newly keeps', () => {
  it('names each tool and how it is called until it is declared', () => {
    const notice = adoptedNotice(['session-1', 'run-2'], ['Shell', 'mcp__docs'])
    expect(notice.role).toBe('system_reminder')
    expect(notice.blocks).toEqual([
      {
        kind: 'text',
        id: notice.id.replace('msg_', 'blk_'),
        visibility: { toHuman: true, toModel: true },
        text: 'Tools this session adopted after its tool declarations were fixed: Shell, mcp__docs. They are not among your tool declarations until the history is next compacted. Until then call each through Tools: `inspect` shows a tool and its commands, `execute` runs one.',
      },
    ])
  })

  it('is one message for one adoption at one point, and another at another point or for other tools', () => {
    const id = (seed: readonly unknown[], names: readonly string[]) => adoptedNotice(seed, names).id
    expect(id(['s', 'run-1'], ['Shell'])).toBe(id(['s', 'run-1'], ['Shell']))
    expect(id(['s', 'run-2'], ['Shell'])).not.toBe(id(['s', 'run-1'], ['Shell']))
    expect(id(['s', 'run-1'], ['Files'])).not.toBe(id(['s', 'run-1'], ['Shell']))
  })

  it('rides on an adoption that brings residents, and on no other', () => {
    const empty: ResidentAdoption = { residents: [], keys: [] }
    expect(noticed(['s', 'r'], empty)).toBe(empty)
    const brings: ResidentAdoption = { residents: [tool('Shell')], keys: [] }
    expect(noticed(['s', 'r'], brings)).toEqual({
      ...brings,
      notice: adoptedNotice(['s', 'r'], ['Shell']),
    })
  })
})
