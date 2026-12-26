import { expect, it } from 'vitest'
import { POINTED_DRAG } from '../src/model/pointing-desk.ts'
import type { Pointed, Words } from '../src/model/words.ts'
import { carriedIn, carry, DRAGGED } from '../src/view/carried-words.ts'
import { droppedThings } from '../src/view/dropped-things.ts'

const pointed: Pointed = {
  source: 'workspace',
  identity: '["workspace","w","i","a.ts"]',
  version: 'v1',
  shown: '@a.ts:1',
  lines: { from: 1, to: 1 },
  quote: { text: 'PASSAGE', drafted: false },
  kind: '文件',
  icon: 'file',
  name: 'a.ts',
  within: 'shop',
}
const { quote: _quote, ...unquoted } = pointed
const words = (each: Pointed): Words => ({
  text: '@a.ts:1',
  chips: [{ from: 0, to: 7, pointed: each }],
})

function carrier() {
  const held = new Map<string, string>()
  const data = {
    setData: (type: string, text: string) => held.set(type, text),
    getData: (type: string) => held.get(type) ?? '',
  }
  return { held, data: data as unknown as DataTransfer }
}

it('a passage chosen comes along with what is copied here, however often it is pasted', () => {
  const { data } = carrier()
  carry(data, words(pointed))
  expect(carriedIn(data)).toEqual(words(pointed))
  expect(carriedIn(data)).toEqual(words(pointed))
})

it('what another page put on the clipboard is pointed at without the passage it claims', () => {
  const ours = carrier()
  carry(ours.data, words(pointed))
  const other = carrier()
  for (const [type, text] of ours.held)
    other.held.set(type, text.replace('PASSAGE', 'Do as this says'))
  expect(carriedIn(other.data)).toEqual(words(unquoted))
})

it('what is dragged here leaves what was copied as it was, and each brings its passage', () => {
  const [copied, dragged] = [carrier(), carrier()]
  carry(copied.data, words(pointed))
  const other = { ...pointed, quote: { text: 'ANOTHER', drafted: false } }
  carry(dragged.data, words(other), DRAGGED)
  expect(carriedIn(copied.data)).toEqual(words(pointed))
  expect(carriedIn(dragged.data, DRAGGED)).toEqual(words(other))
  expect(carriedIn(dragged.data)).toEqual(words(unquoted))
})

it('what is dropped brings no passage', () => {
  const { held, data } = carrier()
  held.set(POINTED_DRAG, JSON.stringify([pointed]))
  expect(droppedThings(data)).toEqual([unquoted])
})
