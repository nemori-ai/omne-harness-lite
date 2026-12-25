// AG-72: the position the caller of a program holds, as governance reads it for an action of a call in the background.
import { describe, expect, it } from 'vitest'
import { testAdoption, testToolDefinition } from '@omne-harness/agent/testing'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import type { ProgramPosition, ProgramTable } from '@omne-harness/tool-contract/provider'
import { positionDigestOf } from '@omne-harness/tool-host-local'
import { positionAwaits } from '../../../src/rows/governance/permission-origins.ts'

const adoption = testAdoption('Files')
const READ = '{"command":"read","params":{"path":"a.txt"}}'
const commands = {
  ...testToolDefinition(adoption),
  kind: 'commands',
  commands: [{ name: 'read' }, { name: 'write' }],
} as unknown as ToolDefinition
const asked = { ordinal: 2, definition: commands, effectiveArguments: READ }

const registered = (ordinal: number, command: string | null, given: string): ProgramPosition =>
  ({
    ordinal,
    state: 'registered',
    target: {
      name: 'Files',
      command,
      digest: positionDigestOf({ definition: adoption, command, arguments: given }),
    },
  }) as ProgramPosition
const table = (
  positions: readonly ProgramPosition[],
  phase: ProgramTable['phase'] = 'open',
): ProgramTable => ({ phase, positions })

describe('AG-72 positionAwaits', () => {
  it('holds for a registered position whose target is this definition, command and arguments', () => {
    expect(positionAwaits(table([registered(2, 'read', READ)]), asked)).toBe(true)
    expect(positionAwaits(table([registered(2, 'read', READ)], 'sealed'), asked)).toBe(true)
  })

  it('does not hold for other arguments, another command, or another tool', () => {
    const other = '{"command":"read","params":{"path":"b.txt"}}'
    expect(positionAwaits(table([registered(2, 'read', other)]), asked)).toBe(false)
    expect(positionAwaits(table([registered(2, 'write', READ)]), asked)).toBe(false)
    const elsewhere = { ...commands, adoption: testAdoption('Shell') } as ToolDefinition
    expect(
      positionAwaits(table([registered(2, 'read', READ)]), { ...asked, definition: elsewhere }),
    ).toBe(false)
  })

  it('does not hold for a position that has its conclusion', () => {
    const position = registered(2, 'read', READ)
    const handed = { ...position, state: 'handed', background: false } as ProgramPosition
    const excluded = {
      ...position,
      state: 'excluded',
      exclusion: { kind: 'denied', reason: 'no' },
    } as ProgramPosition
    expect(positionAwaits(table([handed]), asked)).toBe(false)
    expect(positionAwaits(table([excluded]), asked)).toBe(false)
  })

  it('does not hold under a parent call that is closing, or at a position nobody registered', () => {
    expect(positionAwaits(table([registered(2, 'read', READ)], 'closing'), asked)).toBe(false)
    expect(positionAwaits(table([registered(1, 'read', READ)]), asked)).toBe(false)
  })

  it('does not hold when the arguments name no command of the tool', () => {
    const unnamed = '{"params":{}}'
    expect(
      positionAwaits(table([registered(2, null, unnamed)]), {
        ...asked,
        effectiveArguments: unnamed,
      }),
    ).toBe(false)
  })

  it('holds for a tool that is one function: the position names no command', () => {
    const one = testToolDefinition(adoption)
    const given = '{"path":"a.txt"}'
    expect(
      positionAwaits(table([registered(2, null, given)]), {
        ordinal: 2,
        definition: one,
        effectiveArguments: given,
      }),
    ).toBe(true)
  })
})
