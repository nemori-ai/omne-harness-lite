import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { HostAsk } from '../src/driver.ts'
import { FileRoom, plainName } from '../src/file-room.ts'
import { HostPage } from '../src/page.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-file-room-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const room = () => new FileRoom(join(root, 'picked'), root)
const part = (at: number, text: string, more = {}) => ({
  ask: 1,
  file: 0,
  name: '../../note.txt',
  part: at,
  bytes: new TextEncoder().encode(text),
  ...more,
})

describe('files between a person and a page', () => {
  it('takes the parts of a file in order, one sent again once, and keeps it under its own name alone', async () => {
    const files = room()
    expect(await files.take('t', part(1, 'x'))).toBe('not-in-order')
    expect(await files.take('t', part(0, 'hel'))).toBe('taken')
    expect(await files.take('t', part(0, 'hel'))).toBe('taken')
    expect(await files.take('t', part(1, 'lo'))).toBe('taken')
    expect(await files.take('t', part(3, '!'))).toBe('not-in-order')
    const [path = ''] = files.picked('t', 1, 1)
    expect(basename(path)).toBe('note.txt')
    expect(path.startsWith(join(root, 'picked', 't'))).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('hello')
    expect(files.picked('t', 1, 2)).toEqual([])
    expect(files.picked('other', 1, 1)).toEqual([])
  })

  it('keeps one copy of a part sent again while the first is still being written', async () => {
    const files = room()
    await files.take('twice', part(0, 'hel'))
    const again = [files.take('twice', part(1, 'lo')), files.take('twice', part(1, 'lo'))]
    expect(await Promise.all(again)).toEqual(['taken', 'taken'])
    const [path = ''] = files.picked('twice', 1, 1)
    expect(readFileSync(path, 'utf8')).toBe('hello')
  })

  it('refuses a file past its size', async () => {
    const files = room()
    const whole = { length: 200 * 1024 * 1024 + 1 } as Uint8Array
    expect(await files.take('big', { ...part(0, ''), bytes: whole })).toBe('too-large')
    expect(files.picked('big', 1, 1)).toEqual([])
  })

  it('saves under a name nothing has, not even one promised a moment before, and nowhere without a folder', async () => {
    writeFileSync(join(root, 'a.tar'), '')
    const files = room()
    expect(await files.placeFor('a.tar')).toBe(join(root, 'a (1).tar'))
    expect(await files.placeFor('a.tar')).toBe(join(root, 'a (2).tar'))
    expect(await files.placeFor('/etc/x/../b')).toBe(join(root, 'b'))
    expect(await new FileRoom(root, join(root, 'gone')).placeFor('b')).toBeUndefined()
    expect(await new FileRoom(root, join(root, 'a.tar')).placeFor('b')).toBeUndefined()
  })

  it.each([
    ['report.pdf', 'report.pdf'],
    ['..\\..\\x.exe', 'x.exe'],
    ['.bashrc', 'bashrc'],
    ['a\u0000b:c', 'a_b_c'],
    ['..', 'file'],
    ['', 'file'],
  ])('calls %j %j', (given, called) => {
    expect(plainName(given)).toBe(called)
  })

  it('goes to the host as paths: the files picked, or where a download is saved, and as a no without either', async () => {
    const said: unknown[] = []
    const ask = (async (command: unknown) => {
      said.push((command as { answer: unknown }).answer)
      return { to: 'answer' }
    }) as unknown as HostAsk
    const page = new HostPage(
      't',
      ask,
      room(),
      () => true,
      () => undefined,
    )
    await page.handFile(part(0, 'x', { ask: 5 }))
    await page.answer(5, { files: 1 })
    page.told({
      kind: 'asked',
      ask: 6,
      question: { kind: 'download', name: 'got.bin', bytes: 0, url: 'https://s/' },
    })
    await page.answer(6, { save: true })
    await page.answer(6, { save: false })
    await page.answer(7, { text: 'Ada' })
    await page.answer(8, null)
    const [picked, saved, ...rest] = said as Record<string, unknown>[]
    expect(picked).toEqual({ paths: [expect.stringMatching(/\/note\.txt$/)] })
    expect(dirname(String(saved?.['path']))).toBe(root)
    expect(rest).toEqual([null, { text: 'Ada' }, null])
  })
})
