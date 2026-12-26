import type { StockAnswer } from '@omne-harness/plugin-access'
import { describe, expect, it } from 'vitest'
import { installedOf } from '../../../src/rows/workspace/conventions.ts'

const version = 'sha256:1'
const not = (reason: string, detail: string | null = null) => ({
  kind: 'not-installed',
  reason,
  detail,
})
const YES = { kind: 'installed' }

describe('an install as the one who declares a directory takes it', () => {
  it.each<readonly [StockAnswer, object]>([
    [{ kind: 'installed', version, recalled: false, now: 'enabled' }, YES],
    [{ kind: 'installed', version, recalled: true, now: 'unread' }, YES],
    [{ kind: 'installed', version, recalled: true, now: 'disabled' }, not('disabled')],
    [{ kind: 'installed', version, recalled: true, now: 'replaced' }, not('held-other')],
    [
      { kind: 'installed', version, recalled: true, now: 'removed' },
      not('refused', 'it was removed since'),
    ],
    [{ kind: 'unchanged', version, now: 'enabled' }, YES],
    [{ kind: 'unchanged', version, now: 'disabled' }, not('disabled')],
    [{ kind: 'differs', held: 'a', stocked: 'b' }, not('held-other')],
    [{ kind: 'other-version', stocked: 'b' }, not('other-version')],
    [{ kind: 'not-stocked' }, not('not-stocked')],
    [{ kind: 'denied' }, not('denied')],
    [{ kind: 'unavailable' }, not('unavailable')],
    [{ kind: 'operation-conflict' }, not('refused')],
    [{ kind: 'unknown' }, { kind: 'unknown' }],
  ])('%j', (answer, taken) => {
    expect(installedOf(answer)).toEqual(taken)
  })
})
