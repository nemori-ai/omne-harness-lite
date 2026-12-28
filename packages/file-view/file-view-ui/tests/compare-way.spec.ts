import { AS_TEXT } from '@omne-harness/file-view-contract'
import { expect, it } from 'vitest'
import { compareWay } from '../src/model/compare-way.ts'
import type { WayToDraw } from '../src/model/view-offer.ts'

const way = (id: string, says: Partial<WayToDraw['item']> = {}, by = 'official'): WayToDraw => ({
  key: '.x',
  id,
  by,
  title: id,
  official: by === 'official',
  spare: says.spare === true,
  item: { id, title: id, render: () => null, ...says },
})
const TEXT = way('text', { compares: true, spare: true })
const PICTURE = way('image')
const said = (...asked: Parameters<typeof compareWay>) => {
  const found = compareWay(...asked)
  return 'view' in found ? `${found.kind} ${found.view.id}` : found.kind
}

it('texts are one text with what was put in and taken out, also where they are read laid out', () => {
  expect(said([way('markdown'), TEXT], { picked: null, areTexts: true })).toBe('text')
  expect(said([], { picked: null, areTexts: true })).toBe('text')
})

it('what a plugin compares by itself comes before the text', () => {
  const drawing = way('excalidraw', { compares: true }, 'plugin:a')
  expect(said([drawing, TEXT], { picked: null, areTexts: true })).toBe('one excalidraw')
})

it('what is no text is drawn once for each version, or nothing is drawn of it', () => {
  expect(said([way('spare', { spare: true }), PICTURE], { picked: null, areTexts: false })).toBe(
    'apart image',
  )
  expect(said([TEXT], { picked: null, areTexts: false })).toBe('none')
  expect(said([], { picked: null, areTexts: false })).toBe('none')
})

it('what the person picked for comparing holds for as long as it is there', () => {
  const ways = [way('markdown'), TEXT]
  const picked = { by: 'official', id: 'markdown' }
  expect(said(ways, { picked, areTexts: true })).toBe('apart markdown')
  expect(said([TEXT], { picked, areTexts: true })).toBe('text')
  expect(said(ways, { picked: AS_TEXT, areTexts: true })).toBe('text')
  expect(said([PICTURE], { picked: AS_TEXT, areTexts: false })).toBe('apart image')
})
