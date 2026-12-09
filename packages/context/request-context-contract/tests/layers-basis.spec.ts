import { describe, expect, it } from 'vitest'
import {
  fixedLayersText,
  layersBasisOf,
  readFixedLayers,
  type FixedLayers,
  type LayersQuestion,
} from '../src/layers-basis.ts'
import { decodeEpochId, type Adoption } from '../src/refs.ts'

const epoch = (name: string) => {
  const decoded = decodeEpochId(name)
  if (!('ok' in decoded)) throw new Error(`no epoch ${name}`)
  return decoded.ok
}
const [FIRST, SECOND] = [epoch('epoch-1'), epoch('epoch-2')]
const bound = (name: string, revision = '1'): Adoption => ({
  owner: 'session',
  name,
  revision,
  digest: `sha256:${name}-${revision}`,
})
const section = (name: string, revision = 'text-1') => ({
  name,
  revision,
  scope: null,
  source: bound('coding'),
})
const SECTIONS = [section('definition/role'), section('definition/rules')]
const LAYERS: FixedLayers = {
  bindings: [bound('Files'), bound('Shell')],
  prompt: { kind: 'rendered', blocks: [], sections: SECTIONS, digest: 'prompt-1' },
  declarations: { direct: [], programmatic: [], routes: [], digest: 'tools-1' },
}
const READ = { kind: 'read', layers: LAYERS, digest: 'sha256:kept' } as const
const own = { recipient: 'route/model', epoch: FIRST, inherited: false, layers: READ } as const
const forked = { ...own, epoch: SECOND, inherited: true } as const
const asked = (over: Partial<LayersQuestion> = {}): LayersQuestion => ({
  continued: own,
  compacted: false,
  rewritten: false,
  epoch: FIRST,
  recipient: 'route/model',
  sections: SECTIONS,
  bindings: LAYERS.bindings,
  ...over,
})
const CONTINUED = { kind: 'continued', layers: LAYERS }
const computed = (why: string) => ({ kind: 'computed', why })

// Table B-1 of the design: where the two layers of a request come from.
describe('the basis of the system prompt and the tool declarations of a request', () => {
  it('row 1: the first request of a session that is no fork computes them', () => {
    expect(layersBasisOf(asked({ continued: null }))).toEqual(computed('first'))
  })

  it('row 2: the first request of a forked session under the same definition and model carries those of the call it was forked at', () => {
    expect(layersBasisOf(asked({ continued: forked }))).toEqual(CONTINUED)
  })

  it('row 3: a forked session that names another definition or another model computes its own', () => {
    const other = [section('definition/role', 'text-of-a-reviewer')]
    expect(layersBasisOf(asked({ continued: forked, sections: other }))).toEqual(
      computed('altered'),
    )
    expect(layersBasisOf(asked({ continued: forked, recipient: 'route/other' }))).toEqual(
      computed('other-recipient'),
    )
  })

  it('row 4: a later request of the epoch carries them, whatever was adopted in between that only adds', () => {
    expect(layersBasisOf(asked())).toEqual(CONTINUED)
    const more = [...LAYERS.bindings, bound('Search')]
    expect(layersBasisOf(asked({ bindings: more }))).toEqual(CONTINUED)
    expect(layersBasisOf(asked({ bindings: [bound('Search'), ...LAYERS.bindings] }))).toEqual(
      CONTINUED,
    )
  })

  it('row 4: a definition adopted anew whose sections stand as they were only adds: a section more, wherever it comes, and another source of the same texts', () => {
    const [role, rules] = SECTIONS as [(typeof SECTIONS)[0], (typeof SECTIONS)[0]]
    const more = [role, section('resident/skill'), rules, section('resident/other')]
    expect(layersBasisOf(asked({ sections: more }))).toEqual(CONTINUED)
    const republished = SECTIONS.map(each => ({ ...each, source: bound('coding', '2') }))
    expect(layersBasisOf(asked({ sections: republished }))).toEqual(CONTINUED)
  })

  it('row 5: an adoption that changes what they hold computes them anew: a section rewritten, taken away or moved, a prompt that cannot be rendered, another revision of a tool they hold, a tool taken away, a rewrite by an extension', () => {
    const altered = computed('altered')
    const [role, rules] = SECTIONS as [(typeof SECTIONS)[0], (typeof SECTIONS)[0]]
    expect(
      layersBasisOf(asked({ sections: [role, section('definition/rules', 'text-2')] })),
    ).toEqual(altered)
    expect(layersBasisOf(asked({ sections: [role] }))).toEqual(altered)
    expect(layersBasisOf(asked({ sections: [rules, role] }))).toEqual(altered)
    expect(layersBasisOf(asked({ sections: null }))).toEqual(altered)
    expect(layersBasisOf(asked({ bindings: [bound('Files', '2'), bound('Shell')] }))).toEqual(
      altered,
    )
    expect(layersBasisOf(asked({ bindings: [bound('Files')] }))).toEqual(altered)
    expect(layersBasisOf(asked({ rewritten: true }))).toEqual(altered)
  })

  it('row 6: the first request after a compaction computes them', () => {
    expect(layersBasisOf(asked({ compacted: true }))).toEqual(computed('compaction'))
    expect(layersBasisOf(asked({ epoch: SECOND }))).toEqual(computed('compaction'))
  })

  it('row 7: a request whose continued call left layers that cannot be read computes them, and says so', () => {
    const lost = { ...own, layers: { kind: 'unreadable', diagnostic: 'released' } } as const
    expect(layersBasisOf(asked({ continued: lost }))).toEqual(computed('unreadable'))
  })

  it('row 8: a request to another model computes them: it begins a chain of its own', () => {
    expect(layersBasisOf(asked({ recipient: 'route/other' }))).toEqual(computed('other-recipient'))
  })

  it('takes the reasons in one order: another model, a compaction, layers that cannot be read, a change of what they hold', () => {
    const lost = { ...own, layers: { kind: 'unreadable', diagnostic: 'released' } } as const
    const all = asked({
      continued: lost,
      compacted: true,
      recipient: 'route/other',
      rewritten: true,
    })
    expect(layersBasisOf(all)).toEqual(computed('other-recipient'))
    expect(layersBasisOf({ ...all, recipient: 'route/model' })).toEqual(computed('compaction'))
    expect(layersBasisOf({ ...all, recipient: 'route/model', compacted: false })).toEqual(
      computed('unreadable'),
    )
  })
})

describe('the text the two layers of a request are kept as', () => {
  it('reads back as the layers it was written from, and is one text for one content', () => {
    const text = fixedLayersText(LAYERS)
    expect(readFixedLayers(text)).toEqual(LAYERS)
    const { bindings, prompt, declarations } = LAYERS
    const shuffled = { declarations, prompt, bindings }
    expect(fixedLayersText(shuffled)).toBe(text)
  })

  it.each([
    ['no JSON', 'not json'],
    ['no record', '[]'],
    ['a binding that is no adoption', JSON.stringify({ ...LAYERS, bindings: [{ name: 'Files' }] })],
    ['a prompt that was not rendered', JSON.stringify({ ...LAYERS, prompt: { kind: 'invalid' } })],
    [
      'a prompt without blocks',
      JSON.stringify({ ...LAYERS, prompt: { kind: 'rendered', digest: 'd', sections: [] } }),
    ],
    [
      'declarations without routes',
      JSON.stringify({ ...LAYERS, declarations: { direct: [], programmatic: [], digest: 'd' } }),
    ],
  ])('holds no layers when it is %s', (_, text) => {
    expect(readFixedLayers(text)).toBeNull()
  })
})
