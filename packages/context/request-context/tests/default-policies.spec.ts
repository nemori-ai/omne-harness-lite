import { describe, expect, it } from 'vitest'
import {
  representationPolicyConformance,
  runConformanceCase,
  fixtureBudget,
} from '@omne-harness/request-context-contract/testing'
import { judgeBudget } from '@omne-harness/request-context-contract'
import {
  DEFAULT_COMPACTION_POLICY,
  DEFAULT_REPRESENTATION_CONFIG,
  createDefaultCompactionPolicy,
  createDefaultRepresentationPolicy,
} from '@omne-harness/request-context'
import { blockId } from './fixtures/messages.ts'

it('uses the selected model trigger without an operator override', () => {
  expect(DEFAULT_COMPACTION_POLICY).toEqual({
    triggerPercent: null,
    headroomTokens: null,
  })
  expect(
    judgeBudget({
      whole: fixtureBudget('500'),
      fixedPart: fixtureBudget('1'),
      context: {
        window: { provided: '1000', upstream: [] },
        input: null,
        output: { provided: '10', upstream: [] },
        compactionTriggerPercent: '40',
      },
      limits: [],
      policy: createDefaultCompactionPolicy().config,
    }).kind,
  ).toBe('needs-compaction')
})
describe('an upstream that keeps room for its reply takes less input than its window', () => {
  const WINDOW = '1048576'
  const verdict = (amount: string, input: string | null, triggerPercent: string) => {
    const whole = fixtureBudget(amount)
    const limit = input ?? WINDOW
    return judgeBudget({
      whole: { ...whole, checks: whole.checks.map(check => ({ ...check, limit })) },
      fixedPart: fixtureBudget('1'),
      context: {
        window: { provided: WINDOW, upstream: [] },
        input: input === null ? null : { provided: input, upstream: [] },
        output: { provided: '393216', upstream: [] },
        compactionTriggerPercent: '40',
      },
      limits: [],
      policy: createDefaultCompactionPolicy({ config: { triggerPercent } }).config,
    }).kind
  }

  it('compacts before the input it refuses, where the trigger lies above that', () => {
    // The input of a long session that its upstream refused, under a trigger of 95 percent (996147).
    expect(verdict('918263', '917504', '95')).toBe('needs-compaction')
    expect(verdict('917504', '917504', '95')).toBe('fits')
    expect(verdict('918263', null, '95')).toBe('fits')
  })

  it('leaves a trigger that lies below it where it was', () => {
    for (const input of ['917504', null]) {
      expect(verdict('419430', input, '40')).toBe('fits')
      expect(verdict('419431', input, '40')).toBe('needs-compaction')
    }
  })
})
it('keeps configured trigger parameters in its adopted digest', () => {
  const base = createDefaultCompactionPolicy()
  const changed = createDefaultCompactionPolicy({
    config: { triggerPercent: '70', headroomTokens: '99' },
  })
  expect(changed.config).toEqual({
    triggerPercent: '70',
    headroomTokens: '99',
  })
  expect(changed.configDigest()).not.toBe(base.configDigest())
  expect(changed.configDigest()).toBe(changed.configDigest())
  expect(() => createDefaultCompactionPolicy({ config: { triggerPercent: '101' } })).toThrow(
    TypeError,
  )
})

describe('default representation policy', () => {
  const image = {
    kind: 'image' as const,
    id: blockId('i1'),
    visibility: { toModel: true, toHuman: true },
    mediaType: 'image/png',
    inline: 'AAAA',
  }
  const pdf = {
    kind: 'file' as const,
    id: blockId('f1'),
    visibility: { toModel: true, toHuman: true },
    ref: { storage: 's', key: 'k', mediaType: 'application/pdf', bytes: '3', digest: 'd' },
    transcript: null,
  }
  it('starts from original, then derived, then transcript for every modality', () => {
    expect(DEFAULT_REPRESENTATION_CONFIG.preferences).toEqual({
      text: ['original', 'derived', 'transcript'],
      image: ['original', 'derived', 'transcript'],
      voice: ['original', 'derived', 'transcript'],
    })
  })
  it('passes the shared representation policy obligations', async () => {
    const policy = createDefaultRepresentationPolicy()
    for (const item of representationPolicyConformance())
      await expect(runConformanceCase(item, { policy }), item.name).resolves.toEqual({
        kind: 'passed',
      })
  })
  it('takes the first of its order that the block can take with the model', () => {
    const policy = createDefaultRepresentationPolicy()
    const all = ['original', 'derived', 'transcript'] as const
    expect(policy.choose({ block: image, available: all })).toBe('original')
    expect(policy.choose({ block: image, available: ['derived', 'transcript'] })).toBe('derived')
    expect(policy.choose({ block: image, available: ['transcript'] })).toBe('transcript')
  })
  it('follows the configured preference order, each modality its own', () => {
    const policy = createDefaultRepresentationPolicy({
      preferences: { image: ['transcript', 'original'] },
    })
    expect(policy.choose({ block: image, available: ['original', 'transcript'] })).toBe(
      'transcript',
    )
    expect(policy.choose({ block: image, available: ['derived'] })).toBe('none')
    expect(policy.config.preferences.text).toEqual(['original', 'derived', 'transcript'])
  })
  it('words and a voice follow their own orders too', () => {
    const policy = createDefaultRepresentationPolicy({
      preferences: { text: ['transcript', 'original'], voice: ['derived', 'original'] },
    })
    const said = { ...pdf, kind: 'voice' as const, ref: { ...pdf.ref, mediaType: 'audio/wav' } }
    const csv = { ...pdf, ref: { ...pdf.ref, mediaType: 'text/csv' } }
    expect(policy.choose({ block: said, available: ['original', 'derived'] })).toBe('derived')
    expect(policy.choose({ block: csv, available: ['original', 'transcript'] })).toBe('transcript')
    expect(policy.choose({ block: image, available: ['original', 'transcript'] })).toBe('original')
  })
  it('answers none when the block can take nothing with the model', () => {
    const policy = createDefaultRepresentationPolicy()
    expect(policy.choose({ block: image, available: [] })).toBe('none')
  })
  it('orders a file of no modality as original, other representation, words', () => {
    const policy = createDefaultRepresentationPolicy({ preferences: { text: ['transcript'] } })
    expect(policy.choose({ block: pdf, available: ['transcript', 'derived'] })).toBe('derived')
    expect(policy.choose({ block: pdf, available: ['transcript', 'original'] })).toBe('original')
  })
  it('refuses a preference list that holds an unknown choice', () => {
    const preferences = { text: ['original', 'guess'] }
    expect(() => createDefaultRepresentationPolicy({ preferences } as never)).toThrow(TypeError)
  })
})
