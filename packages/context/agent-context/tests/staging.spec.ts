import { describe, expect, it } from 'vitest'
import type { AssemblyCall } from '@omne-harness/request-context-contract'
import { tenantText } from '../src/records.ts'
import { createStaging, type StagedGroups } from '../src/staging.ts'
import { tenantOf } from './fixtures/context-world.ts'

const tenant = tenantOf('1')
const call = {
  access: { tenant },
  purpose: 'main',
  position: 'position-1',
  candidate: 'candidate-1',
} as unknown as AssemblyCall<string>

function walked<T extends object>(value: T): Readonly<{ value: T; walks: () => number }> {
  let walks = 0
  const counted = Object.defineProperty({ ...value }, 'walked', {
    enumerable: true,
    get: () => {
      walks += 1
      return true
    },
  })
  return { value: counted as T, walks: () => walks }
}

function groupsOf(history: unknown): StagedGroups<string> {
  const absent = { kind: 'unavailable', diagnostic: 'not staged' } as const
  return {
    history: { kind: 'value', value: history },
    prompt: absent,
    model: absent,
    tools: absent,
    control: absent,
  } as unknown as StagedGroups<string>
}

const tokenOf = async (staging: ReturnType<typeof createStaging<string>>): Promise<string> => {
  const read = await staging.sources('g1').history.readCount(call)
  if (read.kind !== 'value') throw new Error(`the count answered ${read.kind}`)
  return read.value
}

describe('the token of a staged group', () => {
  it('is worked out once for the staged input of a call, however often it is read', async () => {
    const staging = createStaging<string>()
    const history = walked({ rows: ['a', 'b'] })
    const release = staging.stage(tenantText(tenant) ?? '', call, groupsOf(history.value))
    const first = await tokenOf(staging)
    expect(await tokenOf(staging)).toBe(first)
    expect(await tokenOf(staging)).toBe(first)
    expect(history.walks()).toBe(1)
    release?.()
  })

  it('follows the content: the same call staged again with another input has another token', async () => {
    const staging = createStaging<string>()
    const text = tenantText(tenant) ?? ''
    const one = staging.stage(text, call, groupsOf({ rows: ['a'] }))
    const first = await tokenOf(staging)
    one?.()
    const two = staging.stage(text, call, groupsOf({ rows: ['a', 'b'] }))
    const second = await tokenOf(staging)
    two?.()
    const three = staging.stage(text, call, groupsOf({ rows: ['a'] }))
    expect(await tokenOf(staging)).toBe(first)
    three?.()
    expect(second).not.toBe(first)
  })

  it('is not known for a call whose input is not staged, before it is staged and after it is released', async () => {
    const staging = createStaging<string>()
    const absent = { kind: 'unavailable', diagnostic: 'call-input-absent' }
    expect(await staging.sources('g1').history.readCount(call)).toEqual(absent)
    const release = staging.stage(tenantText(tenant) ?? '', call, groupsOf({ rows: ['a'] }))
    expect(await staging.sources('g1').history.readCount(call)).toMatchObject({ kind: 'value' })
    release?.()
    expect(await staging.sources('g1').history.readCount(call)).toEqual(absent)
  })
})
