import { expect, it } from 'vitest'
import { hasOwnWidth } from '../src/model/svg-size.ts'

const told = (text: string, mediaType = 'image/svg+xml') =>
  hasOwnWidth(new TextEncoder().encode(text), mediaType)
const BOX = 'viewBox="0 0 960 520"'
const root = (attributes: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="9" height="9"/></svg>`

it.each([
  ['a view box alone', root(BOX)],
  ['shares of the room', root(`${BOX} width="100%" height="100%"`)],
  ['a width of a share, and no height', root(`${BOX} width='100%'`)],
  ['auto', root(`${BOX} style="width: auto; height: auto"`)],
  ['a share in its style, over the length beside it', root(`${BOX} width="9" style="width:50%"`)],
  ['an empty width', root(`${BOX} width=""`)],
  ['commas in the view box', root('viewBox="0,0, 9.5 5e1"')],
  [
    'what may stand before the root',
    `\uFEFF<?xml version="1.0"?>\n<!-- <svg width="9"> -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x" [\n<!ENTITY ns "http://a">\n]>\n${root(BOX)}`,
  ],
  ['many remarks before the root', `${'<!-- a -->\n'.repeat(400)}${root(BOX)}`],
  ['a root with a prefix, closed at once', `<svg:svg xmlns:svg="http://a" ${BOX} />`],
])('%s: the width is that of the room it is given', (_, text) => {
  expect(told(text)).toBe(false)
})

it.each([
  ['both lengths', root(`${BOX} width="120" height="65"`)],
  ['a width only', root(`${BOX} width="12.5em"`)],
  ['a height only', root(`${BOX} height="65px"`)],
  ['a height beside a width of a share', root(`${BOX} width="100%" height="65"`)],
  ['lengths in its style', root(`${BOX} style="fill:red;width:120px"`)],
  [
    'a height in its style, over the share beside it',
    root(`${BOX} height="100%" style='height:9px'`),
  ],
  ['no view box', root('')],
  ['shares and no view box', root('width="100%" height="100%"')],
  ['a view box of no size', root('viewBox="0 0 0 0"')],
  ['a view box that is none', root('viewBox="none"')],
  ['a view box further in', `<svg xmlns="http://a"><symbol ${BOX}/></svg>`],
  ['no root to read', 'not a picture'],
  ['a root that does not end', `<svg ${BOX}`],
  ['nothing', ''],
])('%s: drawn as before', (_, text) => {
  expect(told(text)).toBe(true)
})

// A pattern that goes back over its input takes seconds to minutes for some of these.
const LONG = 60_000
const REMARKS = '<!-- a -->'.repeat(28)
it.each([
  ['remarks before a root that does not end', `${REMARKS}<svg `],
  [
    'remarks before a root with more in it than is looked at',
    `${REMARKS}${root(`${BOX} style="${';'.repeat(2 * LONG)}"`)}`,
  ],
  ['a kind of document that opens over and over', `<!DOCTYPE svg [${']'.repeat(LONG)}`],
  ['a root of attributes that does not end', `<svg${' a="b"'.repeat(LONG / 6)}`],
  ['a width that is mostly room', root(`${BOX} width="${' '.repeat(LONG)}x"`)],
])(
  '%s: read in one go, and drawn as before',
  (_, text) => {
    expect(told(text)).toBe(true)
  },
  1000,
)

it('looks at no other kind of picture', () => {
  expect(told(root(BOX), 'image/png')).toBe(true)
})
