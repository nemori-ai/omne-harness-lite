import { describe, expect, it } from 'vitest'
import type { AssemblyInput } from '../src/values.ts'
import { layersQuestionOf, type FixedLayers } from '../src/layers-basis.ts'
import { decodeEpochId } from '../src/refs.ts'
import {
  adoptedOf,
  adoption,
  assemble,
  evidence,
  fixture,
  must,
  type Snapshot,
} from './fixtures.ts'

const section = (name: string, revision: string, template: string) =>
  ({
    kind: 'section',
    name,
    scope: null,
    source: adoption,
    revision,
    order: '1',
    uses: [],
    template,
  }) as const
// A tool the session binds and does not keep resident: it has a binding and nothing is declared for it.
const tool = (name: string, digest = `sha256:${name}`) => ({
  resident: false,
  availability: { kind: 'known-unavailable', reason: 'offline' } as never,
  binding: { owner: 'session', name, revision: '1', digest },
})
const contributed = (...sections: ReturnType<typeof section>[]) => ({
  contributions: sections,
  digest: sections.map(each => `${each.name}@${each.revision}`).join(','),
  generation: null,
})

function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    ...fixture().input,
    promptContributions: contributed(section('role', '1', 'You review code.')),
    ...over,
  }
}
const asked = (over: Partial<Snapshot> = {}) =>
  layersQuestionOf(snapshot(over) as unknown as AssemblyInput<unknown>)

const KEPT: FixedLayers = {
  bindings: [],
  prompt: { kind: 'rendered', blocks: [], sections: [], digest: 'kept-prompt' },
  declarations: { direct: [], programmatic: [], routes: [], digest: 'kept-tools' },
}
const READ = { kind: 'read', layers: KEPT, digest: 'sha256:kept' } as const

async function candidateOf(input: Snapshot) {
  const f = fixture()
  const result = await assemble(input, f.ports, f.policies)
  if (result.kind !== 'candidate-before-extension' && result.kind !== 'candidate-fixable')
    throw new Error(`the assembly answered ${result.kind}`)
  return result.candidate
}

describe('what a request asks of its two layers, read from the input of its assembly', () => {
  it('names the request itself: its epoch, its recipient, the sections its prompt renders and the tools it binds', () => {
    const question = asked({ tools: [tool('Files'), tool('Shell')] })
    expect(question).toEqual({
      continued: null,
      compacted: false,
      rewritten: false,
      epoch: fixture().input.history.epoch,
      recipient: 'route/model',
      sections: [expect.objectContaining({ name: 'role', revision: '1' })],
      bindings: [tool('Files').binding, tool('Shell').binding],
    })
  })

  it('has no sections where no prompt is contributed, and cannot tell them where the prompt does not render', () => {
    expect(asked({ promptContributions: null }).sections).toEqual([])
    const twice = contributed(section('role', '1', 'one'), section('role', '2', 'two'))
    expect(asked({ promptContributions: twice }).sections).toBeNull()
  })

  it('names the call it continues: its recipient and epoch, whether it is another session, and the layers it kept', async () => {
    const before = await candidateOf(snapshot())
    const other = must(decodeEpochId('epoch:9'))
    const adopted = adoptedOf(before, {
      coverage: {
        ...before.coverage,
        history: { ...before.coverage.history, epoch: other },
        model: { ...before.coverage.model, recipient: 'elsewhere/other' },
      },
      layers: READ,
    })
    expect(asked({ adopted }).continued).toEqual({
      recipient: 'elsewhere/other',
      epoch: other,
      inherited: false,
      layers: READ,
    })
    expect(asked({ adopted: { ...adopted, inherited: true } }).continued?.inherited).toBe(true)
  })

  it('reads a call that kept no layers as one whose layers cannot be read', async () => {
    const before = await candidateOf(snapshot())
    expect(asked({ adopted: adoptedOf(before) }).continued?.layers).toEqual({
      kind: 'unreadable',
      diagnostic: 'none was kept',
    })
  })

  it('is after a compaction exactly when the history brings a transition', () => {
    expect(asked({ transition: null }).compacted).toBe(false)
    expect(asked({ transition: {} as never }).compacted).toBe(true)
  })

  it('is rewritten exactly when one of its alterations touches the layers there are', () => {
    const touches = (...kinds: ('existing-layers' | 'history-tail')[]) =>
      asked({ alterations: kinds.map(kind => ({ evidence, touches: kind })) }).rewritten
    expect(touches()).toBe(false)
    expect(touches('history-tail')).toBe(false)
    expect(touches('existing-layers')).toBe(true)
    expect(touches('history-tail', 'existing-layers')).toBe(true)
  })
})

describe('the two layers of a prepared request', () => {
  const live = snapshot({ tools: [] })
  // What the call before kept: the sections and tools of this request, with a prompt and declarations of other bytes.
  async function kept(): Promise<FixedLayers> {
    const first = await candidateOf(live)
    if (first.fixed === undefined) throw new Error('the candidate carries no layers')
    expect(first.fixed.kept).toBeNull()
    return {
      ...first.fixed.layers,
      prompt: { ...first.fixed.layers.prompt, digest: 'kept-prompt', blocks: [] },
      declarations: { ...first.fixed.layers.declarations, digest: 'kept-tools' },
    }
  }
  const continuing = async (layers: FixedLayers, over: Partial<Snapshot> = {}) => {
    const first = await candidateOf(live)
    const adopted = adoptedOf(first, { layers: { kind: 'read', layers, digest: 'sha256:kept' } })
    return candidateOf({ ...live, adopted, ...over })
  }

  it('are those the call before kept, under the digest they were kept by, while nothing in them changed', async () => {
    const layers = await kept()
    const next = await continuing(layers)
    expect(next.fixed).toEqual({ layers, kept: 'sha256:kept' })
    expect(next.layers.systemPrompt).toEqual([])
    expect(next.coverage.prompt.digest).toBe('kept-prompt')
    expect(next.layers.toolDeclarations.digest).toBe('kept-tools')
  })

  it('are computed, and kept under no digest, once an alteration touches them', async () => {
    const layers = await kept()
    const first = await candidateOf(live)
    const next = await continuing(layers, {
      alterations: [{ evidence, touches: 'existing-layers' }],
    })
    expect(next.fixed?.kept).toBeNull()
    expect(next.fixed?.layers.prompt).toEqual(first.fixed?.layers.prompt)
    expect(next.coverage.prompt.digest).not.toBe('kept-prompt')
  })

  it('are computed once a tool of the call before is bound to another version', async () => {
    const before = snapshot({ tools: [tool('Files')] })
    const first = await candidateOf(before)
    if (first.fixed === undefined) throw new Error('the candidate carries no layers')
    const adopted = adoptedOf(first, {
      layers: { kind: 'read', layers: first.fixed.layers, digest: 'sha256:kept' },
    })
    const same = await candidateOf({ ...before, adopted })
    expect(same.fixed?.kept).toBe('sha256:kept')
    const rebound = await candidateOf({ ...before, adopted, tools: [tool('Files', 'sha256:two')] })
    expect(rebound.fixed?.kept).toBeNull()
    expect(rebound.fixed?.layers.bindings).toEqual([tool('Files', 'sha256:two').binding])
  })

  it('are computed for another recipient than the call before was sent to', async () => {
    const layers = await kept()
    const selection = { ...live.selection, recipient: { route: 'route', model: 'other' } }
    const next = await continuing(layers, { selection })
    expect(next.fixed?.kept).toBeNull()
    expect(next.coverage.prompt.digest).not.toBe('kept-prompt')
  })
})
