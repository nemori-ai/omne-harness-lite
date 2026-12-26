// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { linesChosen, linesOfReading, Prose, rangeWithin } from '../src/index.ts'

afterEach(cleanup)

describe('what is read finds its lines in the source only when it stands there once', () => {
  const SOURCE = '# 折扣\n\n满 **100** 减 [20](a.md)，\n每单一次。\n\n- 满 50 不减\n- 每单一次\n'
  it.each([
    ['满 100 减', { from: 3, to: 3 }],
    ['折扣\n满 100', { from: 1, to: 3 }],
    ['满 50 不减', { from: 6, to: 6 }],
    ['每单一次', null],
    ['没有这句', null],
    ['。', null],
  ])('%j', (words, lines) => expect(linesOfReading(SOURCE, words)).toEqual(lines))
})

describe('what is chosen in what is drawn is from these lines of its source', () => {
  const SOURCE = [
    '先看这段：', // 1
    '',
    '```ts',
    'if (a) {', // 4
    '  go()',
    '}', // 6
    'if (a) {',
    '```',
    '',
    '再看 **这里**。', // 10
    '',
    '```',
    'if (a) {', // 13
    '```',
  ].join('\n')

  /** From one character of the text of an element to another, wherever its pieces end. */
  const rangeIn = (element: Element, from: number, to: number): Range => {
    const range = document.createRange()
    let seen = 0
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0
      if (from >= seen && from <= seen + length) range.setStart(node, from - seen)
      if (to >= seen && to <= seen + length) {
        range.setEnd(node, to - seen)
        return range
      }
      seen += length
    }
    return range
  }
  const drawn = async () => {
    const { container } = render(<Prose text={SOURCE} />)
    await waitFor(() => expect(container.querySelectorAll('.omne-code')).toHaveLength(2))
    return { container, code: container.querySelectorAll('code') }
  }

  it('in code by where it stands, though it is written there more than once', async () => {
    const { code } = await drawn()
    const [first, second] = [...code]
    const text = first!.textContent
    const lines = (from: number, to: number, element = first!) =>
      linesChosen(SOURCE, rangeIn(element, from, to))
    expect(lines(0, 8)).toEqual({ from: 4, to: 4 })
    expect(lines(text.indexOf('}'), text.indexOf('}') + 1)).toEqual({ from: 6, to: 6 })
    expect(lines(3, text.indexOf('}') + 1)).toEqual({ from: 4, to: 6 })
    expect(lines(0, text.indexOf('  go'))).toEqual({ from: 4, to: 4 })
    expect(lines(text.lastIndexOf('if'), text.length)).toEqual({ from: 7, to: 7 })
    expect(lines(0, 5, second!)).toEqual({ from: 13, to: 13 })
  })

  it('a last paragraph chosen whole ends, as browsers have it, before what comes next: that is still within', () => {
    document.body.innerHTML =
      '<div id="a"><p>one</p><p>two</p></div><p hidden>not seen</p><div id="b"><p>three</p></div>'
    const [a, b] = [document.getElementById('a')!, document.getElementById('b')!]
    const range = document.createRange()
    range.setStart(a.lastChild!.firstChild!, 0)
    /** The browser tells the words a person sees; the range has all of them. */
    const within = (root: Element, words: string) =>
      rangeWithin(root, { getRangeAt: () => range, toString: () => words } as unknown as Selection)
    range.setEnd(b.firstChild!, 0)
    expect(within(a, 'two\n\n')?.toString()).toBe('two')
    range.setEnd(b.firstChild!.firstChild!, 2)
    expect(within(a, 'two\n\nth')).toBeNull()
    expect(within(b, 'two\n\nth')).toBeNull()
    range.setEnd(a.lastChild!.firstChild!, 1)
    expect(within(a, 't')).toBe(range)
  })

  it('in words by the words, and across a block as well', async () => {
    const { container } = await drawn()
    const paragraphs = [...container.querySelectorAll('p')]
    const last = paragraphs.at(-1)!
    expect(linesChosen(SOURCE, rangeIn(last, 0, last.textContent.length))).toEqual({
      from: 10,
      to: 10,
    })
    const range = document.createRange()
    range.setStart(paragraphs[0]!, 0)
    range.setEnd(last, last.childNodes.length)
    expect(linesChosen(SOURCE, range)).toEqual({ from: 1, to: 10 })
  })
})
