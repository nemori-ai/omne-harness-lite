import { describe, expect, it } from 'vitest'
import type { ActReport, PageBrief, StepRefusal } from '@omne-harness/browser-contract'
import { readJsonText } from '@omne-harness/json-text'
import { actText, pageText } from '../src/browser.ts'
import { stepsOf } from '../src/steps.ts'

const LIMITS = {
  maxBytes: 4096,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 16,
  maxStringLength: 256,
  maxNumberLength: 32,
}
const json = (text: string) => {
  const read = readJsonText(text, LIMITS)
  if (read.kind !== 'ok') throw new Error(text)
  return read.value
}
const report = (extra: Partial<ActReport>): ActReport => ({
  tab: '1.1',
  url: 'https://board.test/',
  title: 'Board',
  outcomes: [{ kind: 'done' }],
  appeared: [],
  gone: 0,
  events: [],
  challenge: null,
  canvas: false,
  unchanged: false,
  ...extra,
})
const refused = (reason: StepRefusal) => ({ kind: 'refused', reason, candidates: [] }) as const

describe('a step by position', () => {
  it('reads on: {x, y} as a pixel of the last shot', () => {
    expect(stepsOf(json('[{"do":"click","on":{"x":12,"y":30}}]'))).toEqual([
      { do: 'click', on: { by: 'point', x: 12, y: 30 } },
    ])
    expect(stepsOf(json('[{"do":"click","on":{"x":0,"y":7}}]'))).toEqual([
      { do: 'click', on: { by: 'point', x: 0, y: 7 } },
    ])
    expect(stepsOf(json('[{"do":"click","on":{"x":1568,"y":999999}}]'))).toEqual([
      { do: 'click', on: { by: 'point', x: 1568, y: 999999 } },
    ])
  })

  it('takes no position that is not a whole pixel', () => {
    for (const on of [
      '{"x":-1,"y":3}',
      '{"x":1.5,"y":3}',
      '{"x":"1","y":3}',
      '{"x":1}',
      '{"x":1000000,"y":3}',
    ])
      expect(stepsOf(json(`[{"do":"click","on":${on}}]`))).toBe(
        'step 1: click needs on: {ref}, {role,name} or {x,y}',
      )
  })
})

describe('the words a receipt gives for why it did not get through, each with what to do next', () => {
  it('a step not found on a page that is mostly canvas', () => {
    const text = actText(report({ outcomes: [refused('not-found')], canvas: true }), 1)
    expect(text).toContain(
      'why: not found, the page is mostly canvas; next: shot, then act on a position in it',
    )
  })

  it.each([
    'not-found',
    'ambiguous',
    'stale',
    'obscured',
    'disabled',
    'unsuitable',
    'not-appeared',
    'moved',
    'wrong-destination',
    'no-secret',
    'no-shot',
    'off-shot',
  ] satisfies StepRefusal[])('a step refused as %s has both', reason => {
    const text = actText(report({ outcomes: [refused(reason)] }), 1)
    expect(text).toMatch(new RegExp(`refused reason=${reason}\\nwhy: [^;]+; next: \\S`, 'u'))
  })

  it('an obscured step, a step with no shot, and a pixel outside the shot', () => {
    expect(actText(report({ outcomes: [refused('obscured')] }), 1)).toContain(
      'why: something covers it; next: click or dismiss the covering ref above first',
    )
    expect(actText(report({ outcomes: [refused('no-shot')] }), 1)).toContain(
      'why: no shot to place it by; next: take a whole-page shot, then act on a position in it',
    )
    expect(actText(report({ outcomes: [refused('off-shot')] }), 1)).toContain(
      'why: the position is outside the last shot; next: pick a pixel inside it',
    )
  })

  it('an act whose steps were done and changed nothing', () => {
    expect(actText(report({ unchanged: true }), 1)).toContain(
      'why: no change; next: locate it another way, or wait for the page to change and look at a shot',
    )
  })

  it('a page that runs a check for humans, after an act and in a brief', () => {
    const line = 'why: needs a person (a turnstile check for humans); next: handoff or signin'
    expect(actText(report({ challenge: 'turnstile' }), 1)).toContain(line)
    const page: PageBrief = {
      tab: '1.1',
      url: 'https://check.test/',
      title: 'Check',
      outline: [],
      more: 0,
      events: [],
      challenge: 'turnstile',
    }
    expect(pageText(page, 'done Browser open tab=1.1')).toContain(line)
  })
})
