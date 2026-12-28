import { describe, expect, it } from 'vitest'
import { releasedResultValue } from '../src/ledger-result-material.ts'
import { checkMessage, outputCodec, shownBytes } from '../src/tools-results.ts'
import { ok } from './runtime-values.ts'
import { body, result, sourceFixture, visible } from './tools-values.ts'

const base = result([visible('one', 'source')])
const brief = '12 条都过'

describe('the brief of a result', () => {
  it('is kept with its version, and read back with it', async () => {
    const f = await sourceFixture({ ...base, brief } as never)
    const read = ok(await f.runtime.queries.readResult({ ...f.access, after: null }))
    expect(read.value).toMatchObject({ brief })
    const without = await sourceFixture(base as never)
    const plain = ok(await without.runtime.queries.readResult({ ...without.access, after: null }))
    expect(plain.value).not.toHaveProperty('brief')
    expect(read.value.content).toEqual(plain.value.content)
  })

  it('is given on by the call that carried another, and is in none of the text the model reads', async () => {
    const f = await sourceFixture({ ...base, brief } as never)
    const plain = await sourceFixture(base as never)
    const shown = await f.tools.present(f.access)
    const other = await plain.tools.present(plain.access)
    expect(shown.brief).toBe(brief)
    expect(other).not.toHaveProperty('brief')
    expect(body(shown)).toBe(body(other))
    expect(shown.content).toEqual(other.content)
  })

  it('does not decide whether an answer fits', () => {
    const most = shownBytes({ ...base, brief })
    expect(most).toBe(shownBytes(base))
    const codec = outputCodec(most)
    for (const said of [brief, '\\'.repeat(40), '😀'.repeat(40)]) {
      const value = { ...base, brief: said } as never
      expect(ok(codec.decode(ok(codec.encode(value))))).toEqual({ ...base, brief: said })
    }
    expect(outputCodec(most - 1).encode(base as never)).toHaveProperty('failure')
  })

  it('goes the same way as the wish for a view of the result, which no text holds either', async () => {
    const wished = { ...base, resultView: 'auto' as const }
    const f = await sourceFixture(wished as never)
    const plain = await sourceFixture(base as never)
    const shown = await f.tools.present(f.access)
    const other = await plain.tools.present(plain.access)
    expect(shown.resultView).toBe('auto')
    expect(shown.content).toEqual(other.content)
    const most = shownBytes(wished)
    expect(most).toBe(shownBytes(base))
    const full = { ...wished, brief: '\\'.repeat(40) } as never
    const codec = outputCodec(most)
    expect(ok(codec.decode(ok(codec.encode(full))))).toEqual(full)
    expect(releasedResultValue(wished as never)).toMatchObject({ resultView: 'auto' })
    expect(checkMessage({ ...base, resultView: 'table' })).toEqual({ ok: base })
  })

  it('is dropped from an answer when it is none', () => {
    expect(checkMessage({ ...base, brief: 'a\nb' })).toEqual({ ok: base })
  })

  it('stays when the content is let go', () => {
    expect(releasedResultValue({ ...base, brief } as never)).toMatchObject({ content: [], brief })
    expect(releasedResultValue(base as never)).not.toHaveProperty('brief')
  })
})
