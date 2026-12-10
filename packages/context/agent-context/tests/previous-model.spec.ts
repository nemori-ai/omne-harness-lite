import { chatNeedOf } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import { carriesOn, followedModel, framedFor, type ModelLookup } from '../src/previous-model.ts'

const ADOPTION = { owner: 'official', name: 'model', revision: '1', digest: 'sha256:model-1' }
const PREVIOUS = {
  call: 'call_before',
  profile: ADOPTION,
  route: 'route-before',
  parameters: [{ kind: 'temperature', value: 0.5 }],
  window: '1000',
}
const ACCESS = { principal: 'principal', tenant: 'tenant' } as never
const SOURCE = { kind: 'entry', ref: 'history' } as never
const RESOLVED = {
  kind: 'resolved',
  selectable: true,
  reasons: [],
  profile: { adoption: ADOPTION },
}
const FOLLOWED = { resolution: RESOLVED, parameters: PREVIOUS.parameters, call: PREVIOUS.call }

type Over = Readonly<{
  previousModel?: unknown
  modality?: unknown
  prefixBreak?: string
  calledFor?: string
}>
const needOf = (over: Over = {}) =>
  ({
    kind: 'needs-compaction',
    calledFor: over.calledFor ?? 'before-prefix-change',
    ...('previousModel' in over ? {} : { previousModel: PREVIOUS }),
    ...(over.previousModel === undefined ? {} : { previousModel: over.previousModel }),
    continued: { tools: 'tools-before', system: 'system-before' },
    candidate: {
      modality: over.modality ?? null,
      coverage: { prefixBreak: over.prefixBreak ?? 'model-changed' },
    },
  }) as never

function lookupOf(answer: unknown) {
  const asked: unknown[] = []
  const lookup = (async (input: unknown) => {
    asked.push(input)
    if (answer instanceof Error) throw answer
    return answer
  }) as unknown as ModelLookup<unknown>
  return { asked, lookup }
}

describe('the model of the call before, asked for by its route', () => {
  it('is none where the need tells no model before, and the lookup is not asked', async () => {
    const { asked, lookup } = lookupOf(RESOLVED)
    expect(await followedModel(lookup, ACCESS, needOf({ previousModel: undefined }), SOURCE)).toBe(
      null,
    )
    expect(asked).toEqual([])
  })

  it('is none where there is no lookup', async () => {
    expect(await followedModel(undefined, ACCESS, needOf(), SOURCE)).toBeNull()
  })

  it('asks for the route of the call before as this tenant, for words where the candidate needs no more', async () => {
    const { asked, lookup } = lookupOf(RESOLVED)
    await followedModel(lookup, ACCESS, needOf(), SOURCE)
    expect(asked).toEqual([
      {
        principal: 'principal',
        tenant: 'tenant',
        route: 'route-before',
        required: { kind: 'llm', source: SOURCE },
      },
    ])
  })

  it('asks for what the candidate needs where it carries more than words', async () => {
    const modality = { modalities: ['text', 'image'], source: { kind: 'entry', ref: 'picture' } }
    const { asked, lookup } = lookupOf(RESOLVED)
    await followedModel(lookup, ACCESS, needOf({ modality }), SOURCE)
    expect(asked).toEqual([
      {
        principal: 'principal',
        tenant: 'tenant',
        route: 'route-before',
        required: chatNeedOf(modality as never),
      },
    ])
  })

  it('is the profile found, to be selected, with the parameters and the call of the request before', async () => {
    const found = { ...RESOLVED, reasons: ['shadowed'] }
    const { lookup } = lookupOf(found)
    expect(await followedModel(lookup, ACCESS, needOf(), SOURCE)).toEqual({
      resolution: { ...found, selectable: true },
      parameters: PREVIOUS.parameters,
      call: 'call_before',
    })
  })

  it.each([
    ['no answer', null],
    [
      'an absent route',
      { kind: 'absent', reason: 'withdrawn', selectable: true, profile: RESOLVED.profile },
    ],
    ['a profile that may not be selected', { ...RESOLVED, selectable: false }],
    [
      'another profile than the record names',
      { ...RESOLVED, profile: { adoption: { ...ADOPTION, revision: '2' } } },
    ],
    ['a lookup that fails', new Error('down')],
  ])('is none on %s', async (_name, answer) => {
    const { asked, lookup } = lookupOf(answer)
    expect(await followedModel(lookup, ACCESS, needOf(), SOURCE)).toBeNull()
    expect(asked).toHaveLength(1)
  })
})

describe('what a need to compact comes to without the model before', () => {
  const REASONS = ['model-changed', 'system-prompt-changed'] as const
  const SOURCES = ['before-prefix-change', 'budget', 'requested'] as const
  const cells = [FOLLOWED, null].flatMap(followed =>
    REASONS.flatMap(prefixBreak =>
      SOURCES.map(calledFor => ({ followed, prefixBreak, calledFor })),
    ),
  )

  it('carries on without compacting only where the change of the model alone called for it and that model is not to be had', () => {
    expect(
      cells
        .filter(({ followed, prefixBreak, calledFor }) =>
          carriesOn(needOf({ prefixBreak, calledFor }), followed as never),
        )
        .map(({ followed, ...cell }) => ({ ...cell, followed: followed !== null })),
    ).toEqual([
      { prefixBreak: 'model-changed', calledFor: 'before-prefix-change', followed: false },
    ])
  })

  it('drops the frame of the call before only where the model changed and is not to be had', () => {
    const framed = cells.map(({ followed, prefixBreak, calledFor }) => {
      const need = needOf({ prefixBreak, calledFor })
      const own = framedFor(need, followed as never)
      return {
        prefixBreak,
        followed: followed !== null,
        kept: 'continued' in own,
        same: own === need,
      }
    })
    for (const cell of framed) {
      const dropped = cell.prefixBreak === 'model-changed' && !cell.followed
      expect(cell).toEqual({ ...cell, kept: !dropped, same: !dropped })
    }
    const need = needOf()
    const { continued: _continued, ...rest } = need as Record<string, unknown>
    expect(framedFor(need, null)).toEqual(rest)
  })
})
