import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const member = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url))

type StateItem = Readonly<{ name: string; kind: string; scope: string; scenario: string }>
type RowLocality = Readonly<{ row: string; states: readonly StateItem[] }>

const ALLOWED_KINDS = new Set(['视图', '活体', '作业', '信号', '上限', '进程自己的', '固定的'])
const ALLOWED_SCOPES = new Set(['会话', '槽', '租户', '系统', '登录', '整机', '进程'])

describe('rows memory-state manifest (W3-4, C3)', () => {
  it('registers every one of the 152 release rows with valid kinds, scopes and scenarios', () => {
    const dist = JSON.parse(readFileSync(member('config/serve.distribution.json'), 'utf8')) as {
      rows: readonly { id: string }[]
    }
    const aaRows = JSON.parse(readFileSync(member('src/s0/aa-rows.json'), 'utf8')) as {
      rows: readonly string[]
      locality?: readonly RowLocality[]
    }
    const releaseIds = dist.rows.map(r => r.id)
    expect(releaseIds).toHaveLength(152)
    expect(aaRows.locality).toBeDefined()
    const registeredIds = (aaRows.locality ?? []).map(entry => entry.row)
    expect(registeredIds).toEqual(releaseIds)

    for (const entry of aaRows.locality ?? []) {
      for (const state of entry.states) {
        expect(state.name.length, `${entry.row}: empty state name`).toBeGreaterThan(0)
        expect(ALLOWED_KINDS.has(state.kind), `${entry.row}.${state.name}: ${state.kind}`).toBe(
          true,
        )
        expect(ALLOWED_SCOPES.has(state.scope), `${entry.row}.${state.name}: ${state.scope}`).toBe(
          true,
        )
        expect(state.scenario.length, `${entry.row}.${state.name}: empty scenario`).toBeGreaterThan(
          0,
        )
      }
    }
  })
})
