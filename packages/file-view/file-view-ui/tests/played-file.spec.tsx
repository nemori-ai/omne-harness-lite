// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { FileRange, SourceRead } from '@omne-harness/file-view-contract'
import { afterEach, expect, it, vi } from 'vitest'
import type { AddressOf, FileViewHost } from '../src/host.ts'
import { SNIFFED_BYTES } from '../src/model/told-as-text.ts'
import { FileView } from '../src/view/file-view.tsx'
import { PLAYED_WHOLE } from '../src/view/played-file.tsx'
import { memorySource } from './fixtures/memory-source.ts'

Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})
afterEach(cleanup)

/** Read of any file its view reads by parts, to tell whether it is text. */
const BEGINNING: FileRange = { from: 0, to: SNIFFED_BYTES }
type Played = Parameters<AddressOf>[0]

/** A host that gives addresses: what each was made for, and whether it is still open. */
function addresses(ready: () => Promise<boolean> = async () => true) {
  const made: { played: Played; url: string; isOpen: boolean; isCut?: boolean }[] = []
  const addressOf: AddressOf = played => {
    const one: (typeof made)[number] = {
      played,
      url: `/media/${String(made.length)}`,
      isOpen: true,
    }
    made.push(one)
    return {
      url: one.url,
      ready: ready(),
      arrived: async () => one.isCut !== true,
      close: () => void (one.isOpen = false),
    }
  }
  return { made, addressOf }
}
const player = () => document.querySelector<HTMLMediaElement>('audio, video')
const playing = async () => {
  await waitFor(() => expect(player()).not.toBeNull())
  return player()!
}
const open = (name: string, host: FileViewHost, bytes = new Uint8Array(100)) => {
  const source = memorySource(name, '', bytes)
  return { source, ...render(<FileView source={source} host={host} actions={<i />} />) }
}

it.each([
  ['a.wav', 'AUDIO', 'audio/wav'],
  ['a.mp3', 'AUDIO', 'audio/mpeg'],
  ['a.mp4', 'VIDEO', 'video/mp4'],
])(
  '%s is played from an address, and nothing of it is read before the player asks',
  async (name, tag, type) => {
    const { made, addressOf } = addresses()
    const { source } = open(name, { addressOf }, new Uint8Array(SNIFFED_BYTES * 2))
    const at = await playing()
    expect([at.tagName, at.getAttribute('src')]).toEqual([tag, '/media/0'])
    expect(made[0]!.played).toMatchObject({ mediaType: type, bytes: SNIFFED_BYTES * 2 })
    expect(source.reads).toEqual([BEGINNING])
    await made[0]!.played.read({ from: 40, to: 60 })
    expect(source.reads).toEqual([BEGINNING, { from: 40, to: 60 }])
  },
)

it('an address is of one version and one tab: another version has another, and closing takes it back', async () => {
  const { made, addressOf } = addresses()
  const { source, unmount } = open('a.wav', { addressOf })
  await playing()
  source.become({}, new Uint8Array(50).fill(1))
  await waitFor(() => expect(player()?.getAttribute('src')).toBe('/media/1'))
  expect(made.map(({ isOpen }) => isOpen)).toEqual([false, true])
  expect(made[1]!.played.bytes).toBe(50)
  unmount()
  expect(made.map(({ isOpen }) => isOpen)).toEqual([false, false])
})

it.each<readonly [SourceRead, string, boolean]>([
  [{ kind: 'changed' }, '这个文件刚变过，正在换成新的一版', false],
  [{ kind: 'gone' }, '这个文件不在了，可能改了名', false],
  [{ kind: 'unreadable', reason: '磁盘拔掉了' }, '读不到这个文件：磁盘拔掉了', true],
])(
  'what the source answers with %o stops it here, without waiting for the player',
  async (answer, said, isRetried) => {
    const { made, addressOf } = addresses()
    const { source } = open('a.wav', { addressOf })
    await playing()
    source.hold(answer)
    expect(await made[0]!.played.read({ from: 0, to: 10 })).toBeNull()
    await screen.findByText(said)
    expect(player()).toBeNull()
    const again = screen.queryByRole('button', { name: '再试一次' })
    expect(again !== null).toBe(isRetried)
    if (again === null) return
    source.hold({ kind: 'read', bytes: new Uint8Array(10) })
    fireEvent.click(again)
    await waitFor(() => expect(player()?.getAttribute('src')).toBe('/media/1'))
    expect(made[0]!.isOpen).toBe(false)
  },
)

it('where no address can be had now all of it is read, and one too large for that says so', async () => {
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:all', revokeObjectURL: () => undefined }),
  )
  const { source } = open('a.wav', { addressOf: () => null }, new Uint8Array(SNIFFED_BYTES * 2))
  expect((await playing()).getAttribute('src')).toBe('blob:all')
  expect(source.reads).toContainEqual({ from: 0, to: SNIFFED_BYTES * 2 })
  cleanup()
  const big = memorySource('b.wav', '', new Uint8Array(1), { bytes: PLAYED_WHOLE + 1 })
  render(<FileView source={big} host={{ addressOf: () => null }} actions={<i />} />)
  await screen.findByText('这个文件有 64.0 MB，在这里放不了这么大的，可以用「取回」保存原件。')
  expect(big.reads).toEqual([BEGINNING])
  vi.unstubAllGlobals()
})

it('a line that is down is told as that and can be tried again; what the player cannot play is told as that', async () => {
  let isUp = false
  const { made, addressOf } = addresses(async () => isUp)
  open('a.wav', { addressOf })
  await screen.findByText('读不到这个文件：连不上')
  isUp = true
  fireEvent.click(screen.getByRole('button', { name: '再试一次' }))
  const at = await playing()
  // Chromium says the same of what never came and of what it cannot read.
  Object.defineProperty(at, 'error', { value: { code: 4 } })
  made.at(-1)!.isCut = true
  fireEvent.error(at)
  await screen.findByText('读不到这个文件：连不上')
  fireEvent.click(screen.getByRole('button', { name: '再试一次' }))
  const other = await playing()
  Object.defineProperty(other, 'error', { value: { code: 4 } })
  fireEvent.error(other)
  await screen.findByText('这里放不出这个文件，可以用「取回」保存原件。')
})
