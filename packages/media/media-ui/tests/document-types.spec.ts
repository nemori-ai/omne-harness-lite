import { expect, it } from 'vitest'
import { DOCUMENT_TYPES, videoTypeOf } from '../src/model/document-types.ts'
import { pickedOf } from '../src/view/attachment-tray.tsx'

const OFFICE = 'application/vnd.openxmlformats-officedocument'
const UNKNOWN = 'application/octet-stream'
const typed = (name: string, type: string) => pickedOf(new File(['x'], name, { type })).type

it.each([
  ['notes.txt', 'text/plain'],
  ['notes.MD', 'text/markdown'],
  ['page.html', 'text/html'],
  ['table.csv', 'text/csv'],
  ['data.json', 'application/json'],
  ['paper.pdf', 'application/pdf'],
  ['report.docx', `${OFFICE}.wordprocessingml.document`],
  ['book.xlsx', `${OFFICE}.spreadsheetml.sheet`],
  ['slides.pptx', `${OFFICE}.presentationml.presentation`],
  ['memo.docm', 'application/vnd.ms-word.document.macroenabled.12'],
  ['book.XLSM', 'application/vnd.ms-excel.sheet.macroenabled.12'],
  ['slides.pptm', 'application/vnd.ms-powerpoint.presentation.macroenabled.12'],
  // A name that is an extension and no more counts as one here.
  ['.json', 'application/json'],
  ['csv', 'text/csv'],
])('takes %s, picked with no type, as %s, one the tray accepts', (name, type) => {
  expect([typed(name, ''), typed(name, UNKNOWN)]).toEqual([type, type])
  expect(DOCUMENT_TYPES).toContain(type)
})

it.each([
  'notes.markdown',
  'page.htm',
  'logo.svg',
  'film.m4v',
  'film.mp4',
  'photo.png',
  'main.py',
  'all.zip',
  'README',
])('gives %s, picked with no type, no type of its own: the tray does not take it', name => {
  expect([typed(name, ''), typed(name, UNKNOWN)]).toEqual(['', UNKNOWN])
})

it('keeps the type the picker gave, whatever the name says', () => {
  expect(typed('notes.md', 'text/plain')).toBe('text/plain')
  expect(DOCUMENT_TYPES).toHaveLength(12)
})

it('plays a file as its own video type, or as its name says when it is kept with no type', () => {
  expect(videoTypeOf('video/x-matroska', 'a.txt')).toBe('video/x-matroska')
  expect(
    ['a.mp4', 'a.M4V', 'a.webm', 'a.mov', 'a.mkv', 'a.mp3', '.mp4', 'mp4', undefined].map(name =>
      videoTypeOf(UNKNOWN, name),
    ),
  ).toEqual([
    'video/mp4',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    null,
    null,
    null,
    null,
    null,
  ])
  expect(videoTypeOf('text/plain', 'a.mp4')).toBeNull()
})
