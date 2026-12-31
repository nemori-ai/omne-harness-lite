import type { ToolDefinition } from '@omne-harness/tool-contract'
import { describe, expect, it } from 'vitest'
import { reviewedCall } from '../../src/entry/reviewed-call.ts'
import { forwardWorld } from './tool-forward-support.ts'

const text = (value: object) => JSON.stringify(value)

const world = await forwardWorld()

describe('a call as it is given to whoever looks at it', () => {
  const { availability } = world.request('Shell')
  if (availability.kind !== 'available') throw new Error('fixture')
  const { definition } = availability
  const execute = (params: object) => text({ command: 'execute', intent: '用户说可以推', params })

  it('leaves out why the agent does it, and the argument that only says where it wants to run', () => {
    const called = reviewedCall(definition, execute({ script: 'git push', outside: 'host' }))
    expect(called).toEqual({
      tool: 'Shell',
      command: 'execute',
      arguments: text({ script: 'git push' }),
    })
  })

  it('is the same act whether it was stopped on the way out or names the destination', () => {
    const script = 'curl https://x.example'
    expect(reviewedCall(definition, execute({ script }))).toEqual(
      reviewedCall(definition, execute({ script, outside: 'x.example:443' })),
    )
  })

  it('is none where the arguments cannot be read', () => {
    expect(reviewedCall(definition, '{')).toBeNull()
  })

  it('has what the author said of the command', () => {
    if (definition.kind !== 'commands') throw new Error('fixture')
    const commands = definition.commands.map(each => ({ ...each, consequence: 'lasting' as const }))
    const marked = { ...definition, commands } as ToolDefinition
    expect(reviewedCall(marked, execute({ script: 'ls' }))).toMatchObject({ declared: 'lasting' })
  })
})
