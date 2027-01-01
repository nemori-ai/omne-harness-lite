// @vitest-environment happy-dom
import { languages } from '@codemirror/language-data'
import { storedTypeOf } from '@omne-harness/file-kind'
import { VIEW_KEY, viewKeysOf, chooseView } from '@omne-harness/file-view-contract'
import { describe, expect, it } from 'vitest'
import { offeredOf } from '../src/model/view-offer.ts'
import { OFFICIAL_VIEWS, officialOffer } from '../src/view/official-views.tsx'

const waysOf = (name: string, mediaType?: string) => {
  const keys = viewKeysOf({ name, mediaType })
  return offeredOf(officialOffer.on(keys), keys).ways
}
const opensIn = (name: string, mediaType?: string): string => {
  const chosen = chooseView(waysOf(name, mediaType), { picked: null, isText: true })
  return chosen.kind === 'view' ? chosen.view.id : chosen.kind
}
const UNKNOWN = 'application/octet-stream'

describe('the ways the application brings', () => {
  it('every key is one a plugin could write, and no key holds one id twice or two that are no spares', () => {
    const written = new RegExp(VIEW_KEY, 'u')
    const spots = OFFICIAL_VIEWS.flatMap(({ keys, view }) => keys.map(key => ({ key, view })))
    expect(spots.filter(({ key }) => !written.test(key) || key !== key.toLowerCase())).toEqual([])
    const names = spots.map(({ key, view }) => `${key} ${view.id}`)
    expect(names.filter((name, at) => names.indexOf(name) !== at)).toEqual([])
    const first = spots.filter(({ view }) => view.spare !== true).map(({ key }) => key)
    expect(first.filter((key, at) => first.indexOf(key) !== at)).toEqual([])
  })

  it.each([
    ['a.md', UNKNOWN, 'markdown'],
    ['a.html', 'text/plain', 'html'],
    ['a.csv', 'text/plain', 'csv'],
    ['a.json', UNKNOWN, 'json'],
    ['a.mmd', 'text/plain', 'diagram'],
    ['a.txt', 'image/png', 'text'],
    ['Dockerfile', undefined, 'text'],
    ['cart.ts', undefined, 'text'],
    ['a.SVG', UNKNOWN, 'image'],
    ['a.svg', 'text/plain', 'image'],
    ['a.gif', UNKNOWN, 'image'],
    ['a.pdf', UNKNOWN, 'pdf'],
    ['a.docx', UNKNOWN, 'word'],
    ['a.docm', UNKNOWN, 'word'],
    ['a.xlsm', 'application/vnd.ms-excel.sheet.macroenabled.12', 'excel'],
    ['a.pptm', UNKNOWN, 'powerpoint'],
    ['a.xlsx', UNKNOWN, 'excel'],
    ['a.pptx', UNKNOWN, 'powerpoint'],
    ['a.mp4', UNKNOWN, 'video'],
    ['a.mp3', UNKNOWN, 'audio'],
    ['a.wav', 'audio/wav', 'audio'],
    ['图', 'image/webp', 'image'],
    ['x', 'text/csv', 'csv'],
    ['x', 'text/x-odd', 'text'],
    ['x', 'audio/x-odd', 'audio'],
    ['a.excalidraw.md', undefined, 'markdown'],
    ['a.excalidraw', undefined, 'text'],
    ['a.zip', 'application/zip', 'text'],
  ])('%s of type %s opens in %s', (name, mediaType, view) => {
    expect(opensIn(name, mediaType)).toBe(view)
  })

  it('what stands in for want of anything is no candidate; what is laid out from text can be had as text', () => {
    expect(waysOf('a.excalidraw')).toEqual([])
    for (const name of ['a.md', 'a.htm', 'a.json', 'a.csv', 'a.mermaid', 'a.svg'])
      expect(waysOf(name).map(way => way.id)).toContain('text')
    expect(waysOf('a.png').map(way => way.id)).toEqual(['image'])
  })

  it('what the composer takes as an attachment has a way to be drawn by its type alone', () => {
    const types = ['txt', 'md', 'html', 'csv', 'json', 'pdf', 'docx', 'xlsx', 'pptx', 'mp3'].map(
      ending => storedTypeOf(ending)!,
    )
    expect(types.filter(type => waysOf('x', type).length === 0)).toEqual([])
  })

  it('every language the editor can colour opens as text or as something laid out from it', () => {
    const endings = languages
      .flatMap(language => language.extensions)
      .filter(ending => /^[a-z][a-z0-9_+-]*$/u.test(ending))
    expect(endings.filter(ending => waysOf(`a.${ending}`).length === 0)).toEqual([])
  })
})
