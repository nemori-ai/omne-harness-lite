import { describe, expect, it } from 'vitest'
import { MAX_INPUT_SAID_BYTES } from '@omne-harness/session-contract'
import {
  operationId,
  ordinaryInput,
  refused,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { decodeEntry } from '../src/entries.ts'
import { open, scene } from './scene.ts'

type Scene = ReturnType<typeof scene>

const SAID = {
  from: 'sess-a',
  agent: 'researcher',
  relation: 'child',
  text: 'found three',
  dispatch: 'dsp-1',
}

async function acceptWith(s: Scene, name: string, said: unknown) {
  return s.commit({
    kind: 'accept',
    input: {
      ...s.base,
      operation: operationId(`accept-${name}`),
      value: { ...ordinaryInput(name), said },
    },
  })
}

function routedOf(s: Scene, input: string) {
  for (const row of s.port.controls.entriesOf(s.base.tenant, s.base.session)) {
    const decoded = decodeEntry(row)
    if ('ok' in decoded && decoded.ok.kind === 'intake.routed' && 'input' in decoded.ok)
      if (decoded.ok.input === input) return decoded.ok
  }
  throw new Error(`no routing of ${input}`)
}

describe('an ordinary input may carry what its producer said (Session SPEC: input sources)', () => {
  it('keeps the words with the routing as they came, and an input without them has none', async () => {
    const s = await open()
    succeeded(await acceptWith(s, 'with', SAID), 'accept with said')
    expect(routedOf(s, 'with').said).toEqual(SAID)
    expect('said' in routedOf(s, 'first')).toBe(false)
  })

  it('refuses words that are not JSON data, or more than the bound, and names why', async () => {
    const s = await open()
    const big = { text: 'x'.repeat(MAX_INPUT_SAID_BYTES) }
    expect(refused(await acceptWith(s, 'big', big), 'too big')).toEqual({
      kind: 'invalid',
      field: 'value.said',
      reason: `more than ${MAX_INPUT_SAID_BYTES} bytes of JSON`,
    })
    expect(refused(await acceptWith(s, 'nan', { n: Number.NaN }), 'not data')).toEqual({
      kind: 'invalid',
      field: 'value.said',
      reason: 'not JSON data',
    })
    expect((await s.read()).pending).toEqual(['first'])
  })

  it('keeps what others changed beside it, for whoever draws the line', async () => {
    const s = await open()
    const landing = { landing: 'l1', name: 'fee', toward: 'out', is: 'done', count: 2 } as const
    const change = {
      id: 'word-1',
      workspace: 'wsp',
      instance: 'wsi',
      by: { kind: 'person' },
      name: null,
      files: [{ path: 'src/fee.ts', how: 'changed', lines: null }],
      landing,
    } as const
    const value = { ...ordinaryInput('told'), othersChanged: [change] }
    const operation = operationId('accept-told')
    succeeded(
      await s.commit({ kind: 'accept', input: { ...s.base, operation, value } }),
      'accept with what others changed',
    )
    expect(routedOf(s, 'told').othersChanged).toEqual([change])
  })
})
