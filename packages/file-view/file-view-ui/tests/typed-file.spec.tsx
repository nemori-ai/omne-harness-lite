// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FileDesk } from '../src/model/file-desk.ts'
import { FileView, type FileViewProps } from '../src/view/file-view.tsx'
import { LivingFile } from './fixtures/living-file.ts'

const observers = new Set<(width: number) => void>()
const resized = (width: number): void => {
  for (const tell of observers) tell(width)
}
beforeEach(() => {
  Object.assign(Element.prototype, {
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(tell: (entries: readonly unknown[]) => void) {
        observers.add(width => tell([{ contentRect: { width }, borderBoxSize: [] }]))
      }
      observe = (): void => undefined
      disconnect = (): void => undefined
    },
  )
})
afterEach(() => {
  cleanup()
  observers.clear()
  vi.unstubAllGlobals()
})

const shown = async (living: LivingFile, given: Partial<FileViewProps> = {}) => {
  const view = render(<FileView source={living.source()} {...given} />)
  await waitFor(() => expect(screen.queryByText('正在读文件…')).toBeNull())
  return view
}
const editor = () =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>('.cm-content')
    expect(found).not.toBeNull()
    return found!
  })
/** Into the plain field, or into the editor once that has come. */
const type = (text: string): void => {
  const field = document.querySelector('textarea')
  if (field !== null) return void fireEvent.input(field, { target: { value: text } })
  const view = viewNow()
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }))
}
const viewNow = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const keep = () => button('保存')

it('a file its source takes is typed in at once, and saving is there when there is something to save', async () => {
  const living = await LivingFile.of('src/cart.ts', 'one\n')
  await shown(living)
  expect(keep().disabled).toBe(true)
  type('one\ntwo\n')
  expect(keep().disabled).toBe(false)
  const content = await editor()
  expect(content.textContent).toBe('onetwo')
  expect(content.getAttribute('contenteditable')).toBe('true')
  expect(document.querySelector('.cm-line[data-by="你"]')?.textContent).toBe('two')
  fireEvent.click(button('不要没存的改动'))
  expect(keep().disabled).toBe(true)
  expect(content.textContent).toBe('one')
  expect(living.saves).toEqual([])
})

it('a file its source does not take is only read, and says so with the reason from the start', async () => {
  const living = await LivingFile.of('a.ts', 'one\n', {
    access: { kind: 'read-only', reason: '这是交付时的那一版' },
  })
  await shown(living)
  expect(document.querySelector('.omne-file-read-only')?.textContent).toBe('只读这是交付时的那一版')
  expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
  expect((await editor()).getAttribute('contenteditable')).toBe('false')
})

it('when saving is taken away the draft stays and can be put somewhere else; without such a way its text can be taken', async () => {
  const living = await LivingFile.of('a.ts', 'one\n')
  living.elsewhere = async () => ({ kind: 'not-saved', reason: '那里已经有一个文件' })
  await shown(living)
  type('mine\n')
  act(() => living.shut())
  expect(document.querySelector('.omne-file-read-only')?.textContent).toContain('没有写')
  await act(async () => fireEvent.click(button('另存到…')))
  expect(screen.getByText('没有另存成：那里已经有一个文件')).not.toBeNull()
  act(() => living.reopen())
  expect(keep().disabled).toBe(false)
  cleanup()
  const plain = await LivingFile.of('b.ts', 'one\n')
  await shown(plain)
  type('mine\n')
  act(() => plain.vanish())
  await waitFor(() => expect(button('复制全文')).not.toBeNull())
  expect(await screen.findByText('这个文件不在了，可能改了名')).not.toBeNull()
})

it('text that is not UTF-8 can be read and not typed in, and what is no text at all is not shown as one', async () => {
  const gbk = new Uint8Array([0xc4, 0xe3, 0x0a, 0x61])
  await shown(await LivingFile.of('旧.txt', gbk))
  expect(document.querySelector('.omne-file-read-only')?.textContent).toBe(
    '只读这份文件不是 UTF-8 编码，存回去会坏',
  )
  expect((await editor()).getAttribute('contenteditable')).toBe('false')
  cleanup()
  await shown(await LivingFile.of('a.txt', new Uint8Array([0xff, 0, 1])))
  expect(screen.getByText('文件无法解码。')).not.toBeNull()
  cleanup()
  const strange = { mediaType: 'application/x-strange' }
  await shown(await LivingFile.of('a.strange', gbk, strange))
  expect(screen.getByText('还没有能画这种文件的 Plugin。')).not.toBeNull()
})

it('tells who changed which lines, without a word about a draft where there is none', async () => {
  const living = await LivingFile.of('a.ts', 'one\ntwo\nthree\n')
  await shown(living)
  await editor()
  await act(() => living.write('one\nTWO\nthree\nfour\n', 'agent'))
  expect(await screen.findByText('agent 刚改了第 2、4 行')).not.toBeNull()
  expect(document.querySelectorAll('.cm-line[data-by="agent"]')).toHaveLength(2)
  await act(() => living.write('one\nthree\nfour\n'))
  expect(await screen.findByText('这个文件刚被改了')).not.toBeNull()
})

it('still shows after a save which lines are whose, until the person types on', async () => {
  const living = await LivingFile.of('a.ts', 'one\ntwo\nthree\nfour\nfive\n')
  await shown(living)
  await editor()
  type('mine\ntwo\nthree\nfour\nfive\n')
  await act(() => living.write('one\ntwo\nfour\nfive!\n', 'agent'))
  await screen.findByText('agent 刚改了第 4 行，删了第 2 行后面的 1 行，不碰你这一处')
  const marks = () => [
    ...[...document.querySelectorAll<HTMLElement>('.cm-line[data-by]')].map(
      each => `${each.dataset['by']}: ${each.textContent}`,
    ),
    ...[...document.querySelectorAll<HTMLElement>('.omne-code-sign')].map(
      each => each.dataset['side'],
    ),
  ]
  const before = marks()
  fireEvent.click(keep())
  await screen.findByText('存上了，两边的改动都在')
  expect(living.disk).toBe('mine\ntwo\nfour\nfive!\n')
  expect(marks()).toEqual(before)
  expect(before.slice(0, 2)).toEqual(['你: mine', 'agent: five!'])
  expect(screen.queryByText(/agent 刚改了/u)).toBeNull()
  type('mine\ntwo?\nfour\nfive!\n')
  expect(marks()).toEqual(['你: two?', 'mine'])
})

it('a version of the whole file is chosen where it cannot be told line by line what others did', async () => {
  const living = await LivingFile.of('a.ts', 'one\n')
  await shown(living)
  type('mine\n')
  await act(() => living.write(new Uint8Array([0xc4, 0xe3])))
  expect(await screen.findByText('这个文件也被改了，两份里要选一份')).not.toBeNull()
  fireEvent.click(button('去选'))
  fireEvent.click(button('用我的'))
  await waitFor(() => expect(keep().disabled).toBe(false))
  fireEvent.click(keep())
  await waitFor(() => expect(living.disk).toBe('mine\n'))
})

it('shows both versions of lines that were written over, and lets that be', async () => {
  const living = await LivingFile.of('a.ts', 'one\ntwo\n')
  await shown(living)
  type('one\nmine\n')
  fireEvent.click(keep())
  await waitFor(() => expect(living.disk).toBe('one\nmine\n'))
  act(() => living.become({ remark: 'agent 下一步会知道' }))
  expect((await screen.findByText('存上了')).closest('.omne-preview-bar')?.textContent).toContain(
    'agent 下一步会知道',
  )
  await act(() => living.write('one\nover\n', 'agent'))
  expect(await screen.findByText('你存的第 2 行被改掉了')).not.toBeNull()
  expect([...document.querySelectorAll('.omne-version pre')].map(each => each.textContent)).toEqual(
    ['mine', 'over'],
  )
  fireEvent.click(button('不用了'))
  expect(screen.queryByText('你存的第 2 行被改掉了')).toBeNull()
})

it('where the row is narrow everything but saving goes into a menu', async () => {
  await shown(await LivingFile.of('a.ts', 'one\n'))
  expect(button('复制全文')).not.toBeNull()
  act(() => resized(300))
  expect(screen.queryByRole('button', { name: '复制全文' })).toBeNull()
  expect(keep()).not.toBeNull()
  fireEvent.click(button('更多'))
  expect(await screen.findByRole('button', { name: '自动换行' })).not.toBeNull()
})

it('goes on with the same editor when the file moved, whoever tells of it', async () => {
  const [here, there] = [await LivingFile.of('a.ts', 'one\n'), await LivingFile.of('b.ts', 'one\n')]
  const [desk, moved] = [new FileDesk(), vi.fn()]
  const view = await shown(here, { desk, moved })
  const content = await editor()
  act(() => here.move(there))
  await waitFor(() => expect(moved).toHaveBeenCalledTimes(1))
  expect(document.querySelector('.omne-preview-name')?.textContent).toBe('b.tsb.ts')
  view.rerender(<FileView source={there.source()} desk={desk} moved={moved} />)
  expect(await editor()).toBe(content)
  const other = await LivingFile.of('c.ts', 'other\n')
  view.rerender(<FileView source={other.source()} desk={desk} />)
  await waitFor(() => expect(document.querySelector('.cm-content')?.textContent).toBe('other'))
})

it('the key that saves reaches the file in sight, and no file where none can be typed in', async () => {
  const desk = new FileDesk()
  const living = await LivingFile.of('a.ts', 'one\n')
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([] as never)
  await shown(living, { desk })
  expect(desk.inSight()).toBeUndefined()
  rects.mockReturnValue([{}] as never)
  type('mine\n')
  desk.inSight()?.save()
  await waitFor(() => expect(living.disk).toBe('mine\n'))
  vi.restoreAllMocks()
  cleanup()
  expect(desk.inSight()).toBeUndefined()
})

it('what another wrote at the very moment of a save can be looked at beside the file, and put away again', async () => {
  const living = await LivingFile.of('src/tax.ts', 'tax\nfree\n')
  await shown(living)
  type('mine\nfree\n')
  living.race('theirs\nfree\n', 'agent')
  await act(async () => fireEvent.click(keep()))
  await waitFor(() =>
    expect(screen.getByText('存上了，第 1 行别人同一时刻也改了，他那一份没有丢')).not.toBeNull(),
  )
  expect(living.disk).toBe('mine\nfree\n')
  await act(async () => fireEvent.click(button('看被盖掉的那一份')))
  const aside = screen.getByRole('group', { name: '被盖掉的那一份' })
  expect(aside.querySelector('pre')?.textContent).toBe('theirs\nfree')
  await act(async () => fireEvent.click(button('收起')))
  expect(screen.queryByRole('group', { name: '被盖掉的那一份' })).toBeNull()
})

it('what another wrote into a save that was turned away can be looked at once the save went through', async () => {
  const living = await LivingFile.of('src/tax.ts', 'tax\nfree\nend\n')
  await shown(living)
  type('mine\nfree\nend\n')
  await living.writeUnheard('tax\nfree\ntheirs\n')
  living.met = 'caught\n'
  await act(async () => fireEvent.click(keep()))
  await waitFor(() =>
    expect(screen.getByText('存的那一刻别的程序正往里写，它写下的那一份另外放着')).not.toBeNull(),
  )
  await waitFor(() => expect(living.disk).toBe('mine\nfree\ntheirs\n'))
  await act(async () => fireEvent.click(button('看它写下的那一份')))
  const left = screen.getByRole('group', { name: '它写下的那一份' })
  expect(left.querySelector('pre')?.textContent).toBe('caught')
})

it('what two programs wrote into one save, and what was left before it, are all there to be looked at', async () => {
  const living = await LivingFile.of('src/tax.ts', 'tax\nfree\nend\n')
  await shown(living)
  type('mine\nfree\nend\n')
  await living.writeUnheard('tax\nfree\ntheirs\n')
  living.met = 'caught\n'
  living.left = 'older\n'
  await act(async () => fireEvent.click(keep()))
  await waitFor(() => expect(living.disk).toBe('mine\nfree\ntheirs\n'))
  await waitFor(() =>
    expect(
      screen.getByText('存的时候别的程序写下的、上一次停在半路留下的，都另外放着'),
    ).not.toBeNull(),
  )
  await act(async () => fireEvent.click(button('看这 2 份')))
  const textIn = (name: string) =>
    screen.getByRole('group', { name }).querySelector('pre')?.textContent
  expect([textIn('它写下的那一份'), textIn('当时留下的那一份')]).toEqual(['caught', 'older'])
  await act(async () => fireEvent.click(button('收起')))
  expect(screen.queryByRole('group', { name: '它写下的那一份' })).toBeNull()
})

it('what an earlier save that was stopped midway had left is told of apart from what others wrote, and can be looked at', async () => {
  const living = await LivingFile.of('src/tax.ts', 'tax\nfree\n')
  await shown(living)
  type('mine\nfree\n')
  living.left = 'older\nfree\n'
  await act(async () => fireEvent.click(keep()))
  await waitFor(() =>
    expect(screen.getByText('这个文件上一次改到一半停下过，当时留下的一份另外放着')).not.toBeNull(),
  )
  expect(screen.getByText('存上了')).not.toBeNull()
  expect(document.body.textContent).not.toMatch(/别人|被盖掉/u)
  await act(async () => fireEvent.click(button('看当时留下的那一份')))
  const left = screen.getByRole('group', { name: '当时留下的那一份' })
  expect(left.querySelector('pre')?.textContent).toBe('older\nfree')
  await act(async () => fireEvent.click(button('收起')))
  expect(screen.queryByRole('group', { name: '当时留下的那一份' })).toBeNull()
})

it('an editor that came to show something else than the draft is set right, and writes nothing where it does not belong', async () => {
  const living = await LivingFile.of('a.ts', 'one\ntwo\n-\nthree\n')
  await shown(living)
  await editor()
  const goAstray = () => {
    const { state } = viewNow()
    act(() => viewNow().setState(state.update({ changes: { from: 0, to: 4 } }).state))
    expect(viewNow().state.doc.toString()).not.toContain('one')
  }
  goAstray()
  act(() => viewNow().dispatch({ changes: { from: 11, insert: '!' } }))
  expect(viewNow().state.doc.toString()).toBe('one\ntwo\n-\nthree!\n')
  goAstray()
  await act(() => living.write('one\nTWO\n-\nthree\n', 'agent'))
  await waitFor(() => expect(viewNow().state.doc.toString()).toBe('one\nTWO\n-\nthree!\n'))
  fireEvent.click(keep())
  await waitFor(() => expect(living.disk).toBe('one\nTWO\n-\nthree!\n'))
})

it('lines written over are shown as the file has them now, whatever the person types there', async () => {
  const living = await LivingFile.of('a.ts', 'one\ntwo\n')
  await shown(living)
  await editor()
  type('one\nmine\n')
  fireEvent.click(keep())
  await waitFor(() => expect(living.disk).toBe('one\nmine\n'))
  await act(() => living.write('one\nover\n', 'agent'))
  await screen.findByText('你存的第 2 行被改掉了')
  type('one\nover!\n')
  expect([...document.querySelectorAll('.omne-version pre')].map(each => each.textContent)).toEqual(
    ['mine', 'over'],
  )
})

it('has a sign where others took lines out, and none for what is nobody else’s', async () => {
  const living = await LivingFile.of('a.ts', 'one\ntwo\nthree\nfour\nfive\n')
  await shown(living)
  await editor()
  await act(() => living.write('one\nthree\nFOUR\n', 'agent'))
  await screen.findByText('agent 刚改了第 3 行，删了第 1 行后面的 1 行')
  const signs = () =>
    [...document.querySelectorAll<HTMLElement>('.omne-code-sign')].map(each => each.dataset['side'])
  expect(signs()).toEqual(['gone', 'others'])
  await act(() => living.write('one\nthree\n', 'agent'))
  await screen.findByText('agent 刚删了第 2 行后面的 1 行')
  expect(signs()).toEqual(['gone'])
})

it('the same file at two places is typed in at one of them, and the other says so and then goes on', async () => {
  const living = await LivingFile.of('a.ts', 'one\n')
  const desk = new FileDesk()
  const [source, other] = [living.source(), living.source()]
  render(
    <>
      <section aria-label="这里">
        <FileView source={source} desk={desk} />
      </section>
      <section aria-label="那里">
        <FileView source={other} desk={desk} />
      </section>
    </>,
  )
  const at = (name: string) => screen.getByRole('region', { name })
  await waitFor(() => expect(document.querySelectorAll('.cm-content')).toHaveLength(2))
  const textAt = (name: string) => at(name).querySelector('.cm-content')!
  const editorAt = (name: string) =>
    EditorView.findFromDOM(at(name).querySelector<HTMLElement>('.cm-editor')!)!
  act(() => editorAt('这里').dispatch({ changes: { from: 3, insert: '!' } }))
  expect(textAt('那里').getAttribute('contenteditable')).toBe('false')
  expect(at('那里').textContent).toContain('这个文件正在另一处改着，那边存上或关掉之后，这里就能改')
  expect(at('那里').querySelector('.omne-file-read-only')?.textContent).toBe('只读正在另一处改着')
  expect(at('那里').textContent).not.toContain('保存')
  fireEvent.click(button('保存'))
  await waitFor(() => expect(textAt('那里').getAttribute('contenteditable')).toBe('true'))
  await waitFor(() => expect(textAt('那里').textContent).toBe('one!'))
  expect(living.disk).toBe('one!\n')
})

it('whoever signs in while the file is open has it as it is, without the draft of the one before', async () => {
  let person = 'ann'
  const listeners = new Set<() => void>()
  const desk = new FileDesk({
    person: {
      get: () => person,
      subscribe: listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  })
  const living = await LivingFile.of('a.ts', 'one\n')
  await shown(living, { desk })
  await editor()
  type('secret of ann\n')
  act(() => {
    person = 'ben'
    for (const listener of listeners) listener()
  })
  await waitFor(() => expect(document.querySelector('.cm-content')?.textContent).toBe('one'))
  expect(keep().disabled).toBe(true)
})
