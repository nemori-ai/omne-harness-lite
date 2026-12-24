import type { DispatchRecord, ModelFault } from '@omne-harness/model-contract'
import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import { failureOf, stoppedText } from '../src/failing.ts'
import { TABLE, type Cell } from './failing-table.ts'

const MODEL = 'a/model'
const cells = Object.entries(TABLE).flatMap(([cause, byReach]) =>
  Object.entries(byReach).flatMap(([reach, listed]) =>
    typeof listed === 'string' ? [] : listed.map(cell => ({ ...cell, cause, reach })),
  ),
)

function failing(cell: Cell & Readonly<{ cause: string }>): readonly [CallFailure, string] {
  const fault = {
    cause: cell.cause,
    diagnostic: cell.diagnostic,
    upstreamStatus: null,
    ...cell.marks,
  } as ModelFault
  const record = { account: null, terminal: { kind: 'failed', fault }, ...cell.record }
  const tries = [...(cell.earlier ?? []), record] as unknown as readonly DispatchRecord[]
  const command = cell.command ?? 'chat'
  const told = { cause: fault.cause, diagnostic: fault.diagnostic }
  const failure = failureOf({ command, model: MODEL }, told, tries)
  return [failure, callFailureText(`Models ${command}`, failure)]
}

describe('what a failed call tells, for every cause and how far its request got', () => {
  it.each(cells)('$cause, $reach: $diagnostic', cell => {
    const [failure, text] = failing(cell as never)
    expect(text).toBe(cell.told)
    expect(failure.kind).toBe(cell.kind)
  })

  it.each(cells)(
    '$cause, $reach, $diagnostic: says what it cost, and no paid call may be sent again',
    cell => {
      const [failure, text] = failing(cell as never)
      expect(text).toMatch(/charge|cost/u)
      if (failure.kind === 'busy') expect(cell.reach).toBe('unsent')
      if (cell.reach !== 'unsent' || cell.earlier !== undefined)
        expect(text).not.toMatch(/send the same call again|nothing was sent and nothing/u)
    },
  )
})

describe('what is told where Model keeps less', () => {
  const told = { cause: 'upstream-unavailable', diagnostic: 'http-503: down' }
  const text = (command: string, tries: null | readonly DispatchRecord[], fault = told) =>
    callFailureText(`Models ${command}`, failureOf({ command, model: MODEL }, fault, tries))

  it('claims nothing free where the tries of a chat cannot be read, and judges the one try of a generation by its fault', () => {
    const fault = { cause: 'upstream-unavailable', diagnostic: 'connect-failed', unsent: true }
    expect(text('chat', null, fault)).toContain('whether an earlier try of this call')
    expect(text('generate', null, fault)).toContain('nothing was sent and nothing is charged')
    expect(text('chat', null)).toContain('It may be charged')
  })

  it('tells that a job may still give something where it cannot be read whether there is one', () => {
    const late = { cause: 'upstream-unavailable', diagnostic: 'job-deadline' }
    expect(text('generate', null, late)).toContain('comes into this session by itself')
  })

  it('names the provider a try went to, and adds up what each try cost', () => {
    const cost = (lexeme: string) => ({
      account: { usage: [], cost: [{ state: 'known', lexeme, unit: 'usd', source: 'b' }] },
    })
    const tries = [
      { ...cost('0.1'), terminal: null },
      { ...cost('0.2'), terminal: { kind: 'failed', fault: told }, supplier: { provider: 'p-1' } },
      { ...cost('9'), terminal: null, keepAlive: true },
    ] as unknown as readonly DispatchRecord[]
    expect(text('chat', tries)).toContain('the provider p-1 refused it. Its words: down.')
    expect(text('chat', tries)).toContain('It cost 0.1 usd + 0.2 usd.')
  })

  it('a call with no reason kept, or one of a word it does not know, claims no cause', () => {
    const asked = { command: 'chat', model: MODEL }
    expect(failureOf(asked, null, null)).toMatchObject({ kind: 'fault', effect: 'unknown' })
    expect(text('chat', [], { cause: 'new-cause', diagnostic: 'x' })).toContain(
      'omne does not know this error',
    )
  })

  it('a stop is told with what it cost and no advice', () => {
    expect(stoppedText({ command: 'chat', model: MODEL }, null)).toBe(
      'Models chat was stopped before it finished. It may be charged; its cost is not known yet.',
    )
  })
})
