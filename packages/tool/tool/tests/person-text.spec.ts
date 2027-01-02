import { expect, it } from 'vitest'
import {
  PERSON_TEXT_MAX_BYTES,
  personBlocks,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { pageToolResult } from '../src/result-page.ts'
import { replyReader } from '../src/tools-reply.ts'
import { outputCodec, shownBytes } from '../src/tools-results.ts'
import { adoption, callId, ok, tenantA } from './runtime-values.ts'
import { body, options, page, result, sourceFixture, visible } from './tools-values.ts'

// The largest there is: an envelope of a little over a hundred bytes around the text.
const beside = (bytes = PERSON_TEXT_MAX_BYTES - 200) =>
  personBlocks({ id: 'omne.call-children', text: 'x'.repeat(bytes) })
const both = (said: readonly ToolMessageContentBlock[]) => result([...said, ...beside()])

it('a model that reads a result through Tools reads the same words, with or without what stands beside them for a person', async () => {
  // Alone the words fill the page; with the text for a person they would be told of a further page.
  for (const words of ['source', 'y'.repeat(options.resultPageBytes - 200)]) {
    const said = [visible('one', words)]
    const f = await sourceFixture(result([...said, ...beside(3000)]))
    const plain = await sourceFixture(result(said))
    const shown = await f.tools.present(f.access)
    const other = await plain.tools.present(plain.access)
    expect(body(shown)).toBe(body(other))
    expect(body(shown)).toContain(words)
    expect(shown.content.filter(block => !block.visibility.toModel)).toEqual(beside(3000))
  }
})

it('an answer read over several pages is as large as its words: what stands beside them is not counted', async () => {
  const said = ['one', 'two'].map(id => visible(id, 'y'.repeat(3000)))
  const read = async (replyMaxBytes: number) => {
    const f = await sourceFixture(result([...said, ...beside(3000)]))
    return replyReader(f.reads, { ...options, replyMaxBytes }, 5)(f.access)
  }
  const { content } = ok(await read(7168))
  expect(content.map(block => block.id)).toEqual(['one', 'two', 'omne.call-children'])
  expect(await read(5120)).toHaveProperty('failure')
})

it('a page leaves no room unused for it, and takes no more than one result may hold', () => {
  const access = { tenant: tenantA, call: callId('call-1') }
  const input = { ...access, after: null, pageBytes: 4096, adoption: adoption('policy') }
  const paged = (content: readonly ToolMessageContentBlock[]) =>
    ok(pageToolResult(input, page(result(content))))
  const said = [visible('one', 'y'.repeat(3000)), visible('two', 'y'.repeat(3000))]
  const first = paged([said[0]!, ...beside(), said[1]!])
  expect(first.value.content.map(block => block.id)).toEqual(['one', 'omne.call-children'])
  expect(first.next).not.toBeNull()
  const second = personBlocks({ id: 'another', text: 'x'.repeat(3000) })
  const twice = paged([said[0]!, ...beside(), ...second])
  expect(twice.value.content.map(block => block.id)).toEqual(['one', 'omne.call-children'])
  expect(twice.next).not.toBeNull()
})

it('does not decide whether an answer fits, and an answer that holds more of it than one result may is judged by the rest', () => {
  const plain = result([visible('one', 'source')])
  const full = both([visible('one', 'source')])
  expect(shownBytes(full)).toBe(shownBytes(plain))
  const codec = outputCodec(shownBytes(plain))
  expect(ok(codec.decode(ok(codec.encode(full))))).toEqual(full)
  const more = personBlocks({ id: 'another', text: 'x'.repeat(3000) })
  const over = { ...full, content: [...full.content, ...more] }
  expect(codec.encode(over)).toHaveProperty('failure')
})
