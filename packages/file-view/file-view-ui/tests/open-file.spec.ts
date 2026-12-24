import { shownContent, type FileContent, type FileDraft } from '@omne-harness/file-view-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DeviceDrafts } from '../src/model/device-drafts.ts'
import { FileDesk } from '../src/model/file-desk.ts'
import { noteOf, statusOf } from '../src/model/file-words.ts'
import { OpenFile, type OpenedFile } from '../src/model/open-file.ts'
import { LivingFile } from './fixtures/living-file.ts'

const CART = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n'

const memory = (kept = new Map<string, unknown>()): DeviceDrafts => ({
  read: async identity => structuredClone(kept.get(identity)),
  write: async (identity, draft) => void kept.set(identity, structuredClone(draft)),
  remove: async identity => void kept.delete(identity),
  identities: async () => [...kept.keys()],
})

const stops: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const stop of stops.splice(0)) stop()
})

/** A file open in one window, and a place that shows what it is told to and nothing else. */
async function opened(living: LivingFile, desk = new FileDesk({ drafts: memory() })) {
  const moved = vi.fn()
  const file = new OpenFile({
    source: living.source(),
    shelf: desk.drafts,
    mostWrites: desk.mostWrites,
    moved,
  })
  file.want(true)
  stops.push(file.start())
  const open = (): OpenedFile => {
    const { content } = file.read()
    if (content.kind !== 'open') throw new Error(content.kind)
    return content
  }
  await vi.waitFor(open)
  let shown: FileContent = shownContent(open().state)
  file.attach({
    show: (from, to) => {
      expect(from).toBe(shown)
      shown = to
    },
    pointTo: () => undefined,
  })
  const state = (): FileDraft => open().state
  return {
    file,
    moved,
    open,
    state,
    shown: () => shown,
    type: (text: string) => {
      shown = text
      file.type(text)
    },
    said: () => {
      const { source } = file.read()
      return noteOf(open(), source.facts(), true)?.text ?? null
    },
    status: () => {
      const { source } = file.read()
      return statusOf(state(), desk.drafts.read().get(source.identity))?.text ?? null
    },
    until: (kind: FileDraft['kind']) => vi.waitFor(() => expect(state().kind).toBe(kind)),
    reads: (text: string) => vi.waitFor(() => expect(shownContent(state())).toBe(text)),
  }
}

describe('one open file', () => {
  it('takes in what others write as often as they do, says who and where, and saves both sides', async () => {
    const living = await LivingFile.of('src/cart.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'six mine'))
    await living.write(CART.replace('one\n', 'one\nadded\n'), 'agent')
    await at.reads('one\nadded\ntwo\nthree\nfour\nfive\nsix mine\nseven\n')
    expect(at.shown()).toBe(shownContent(at.state()))
    expect(at.said()).toBe('agent 刚改了第 2 行，不碰你这一处')
    await living.write('one\nadded\ntwo\nTHREE\nfour\nfive\nsix\nseven\n', 'agent')
    await at.reads('one\nadded\ntwo\nTHREE\nfour\nfive\nsix mine\nseven\n')
    expect(at.said()).toBe('agent 刚改了第 2、4 行，不碰你这一处')
    at.file.save()
    await at.until('clean')
    expect(at.status()).toBe('存上了，两边的改动都在')
    expect(living.disk).toBe('one\nadded\ntwo\nTHREE\nfour\nfive\nsix mine\nseven\n')
    at.type(`${String(living.disk)}more\n`)
    expect(at.status()).toBeNull()
  })

  it('a save that meets a change nobody told of is made again with both', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'mine'))
    await living.writeUnheard(CART.replace('one', 'theirs'))
    at.file.save()
    await at.until('clean')
    expect(living.disk).toBe(CART.replace('six', 'mine').replace('one', 'theirs'))
    expect(living.saves).toHaveLength(2)
  })

  it('asks only at the lines both changed, and the rest of what others did stays whichever side is taken', async () => {
    for (const [side, line] of [
      ['draft', 'mine'],
      ['now', 'theirs'],
    ] as const) {
      const living = await LivingFile.of('a.ts', CART)
      const at = await opened(living)
      at.type(CART.replace('six', 'mine'))
      await living.write(CART.replace('six', 'theirs').replace('one', 'first'), 'agent')
      await at.until('overlapping')
      expect(at.said()).toBe('agent 也改了第 6 行，选好再存')
      at.file.save()
      expect(living.saves).toHaveLength(0)
      const state = at.state()
      if (state.kind !== 'overlapping' || state.overlaps.kind !== 'lines') throw new Error('')
      at.file.choose(state.overlaps.places[0].id, side)
      await at.until('clean')
      expect(living.disk).toBe(CART.replace('six', line).replace('one', 'first'))
    }
  })

  it('a save whose answer is lost is asked about first, and never written twice', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    living.next = 'lost'
    at.type(CART.replace('six', 'mine'))
    at.file.save()
    await at.until('clean')
    expect(living.saves).toHaveLength(1)
    expect(living.asked).toEqual([living.saves[0]?.id])
    living.next = 'lost-on-the-way'
    at.type(CART.replace('six', 'again'))
    at.file.save()
    await vi.waitFor(() => expect(living.asked).toHaveLength(2))
    await at.until('drafted')
    expect(living.disk).toBe(CART.replace('six', 'mine'))
  })

  it('while there is no word of a save it is asked for again, later each time, and says so', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const until = async (isSo: () => boolean): Promise<void> => {
      while (!isSo()) await new Promise(resolve => setImmediate(resolve))
    }
    living.next = 'lost'
    living.isSilent = true
    at.type(CART.replace('six', 'mine'))
    at.file.save()
    await until(() => at.state().kind === 'unsure')
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(7000)
    expect(living.asked).toHaveLength(4)
    expect(at.said()).toBe('没有等到答复，还不知道存上没有，正在问')
    living.tell()
    living.tell()
    await vi.advanceTimersByTimeAsync(0)
    expect(living.asked).toHaveLength(5)
    living.isSilent = false
    living.isForgetful = true
    await vi.advanceTimersByTimeAsync(30_000)
    await until(() => at.state().kind === 'clean')
    expect(living.saves).toHaveLength(1)
  })

  it('what another wrote at the very moment of a save is merged in too', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'mine'))
    living.race(CART.replace('one', 'theirs'), 'agent')
    at.file.save()
    await vi.waitFor(() => expect(living.saves).toHaveLength(2))
    await at.until('clean')
    expect(living.disk).toBe(CART.replace('six', 'mine').replace('one', 'theirs'))
  })

  it('tells when the lines the person saved were written over, and puts them back into a draft', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'mine'))
    at.file.save()
    await at.until('clean')
    await living.write(CART.replace('six', 'over'), 'agent')
    await at.reads(CART.replace('six', 'over'))
    expect([at.said(), at.status()]).toEqual(['你存的第 6 行被改掉了', null])
    at.file.putBack(at.state().notes.lost[0]?.id ?? 0)
    expect(at.shown()).toBe(CART.replace('six', 'mine'))
    expect(at.state().kind).toBe('drafted')
    at.file.letBe()
    expect(at.state().notes.lost).toEqual([])
  })

  it('a refused save leaves the draft, with the reason', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    living.next = 'refused'
    at.type('mine\n')
    at.file.save()
    await at.until('drafted')
    expect(at.said()).toBe('没有存上：磁盘满了')
  })

  it('a draft is there when the file is opened again, merged with what others did meanwhile', async () => {
    const kept = new Map<string, unknown>()
    const living = await LivingFile.of('a.ts', CART)
    const before = await opened(living, new FileDesk({ drafts: memory(kept) }))
    before.type(CART.replace('six', 'mine'))
    await vi.waitFor(() => expect(kept.size).toBe(1))
    stops.splice(0).forEach(stop => stop())
    await living.write(CART.replace('one', 'theirs'), 'agent')
    const again = await opened(living, new FileDesk({ drafts: memory(kept) }))
    await again.reads(CART.replace('six', 'mine').replace('one', 'theirs'))
    again.file.discard()
    expect(again.shown()).toBe(living.disk)
    await vi.waitFor(() => expect(kept.size).toBe(0))
  })

  it('closed while a save was on its way, it asks what became of it when it is opened again', async () => {
    const kept = new Map<string, unknown>()
    const living = await LivingFile.of('a.ts', CART)
    const before = await opened(living, new FileDesk({ drafts: memory(kept) }))
    before.type(CART.replace('six', 'mine'))
    living.held = []
    before.file.save()
    await vi.waitFor(() =>
      expect(kept.get(living.identity)).toHaveProperty('sent.put', CART.replace('six', 'mine')),
    )
    stops.splice(0).forEach(stop => stop())
    living.release()
    await vi.waitFor(() => expect(living.saves).toHaveLength(1))
    const again = await opened(living, new FileDesk({ drafts: memory(kept) }))
    await again.until('clean')
    expect(living.asked).toEqual([living.saves[0]?.id])
    expect(living.saves).toHaveLength(1)
  })

  it('leaves alone a draft it cannot read, says so, and keeps the next one only here until that is given up', async () => {
    const strange = { format: 7, lines: ['x'] }
    const living = await LivingFile.of('a.ts', CART)
    const kept = new Map<string, unknown>([[living.identity, strange]])
    const at = await opened(living, new FileDesk({ drafts: memory(kept) }))
    expect(at.said()).toContain('这里读不懂，留着没动')
    at.type('mine\n')
    expect(at.status()).toBe('没存的改动只在这个窗口里')
    expect(kept.get(living.identity)).toEqual(strange)
    await at.file.giveUpUnreadable()
    await vi.waitFor(() => expect(kept.get(living.identity)).toHaveProperty('draft', 'mine\n'))
    expect([at.said(), at.status()]).toEqual([null, null])
  })

  it('goes with a file that moved, draft and all, and saves it there', async () => {
    const kept = new Map<string, unknown>()
    const [here, there] = [await LivingFile.of('a.ts', CART), await LivingFile.of('b.ts', CART)]
    const at = await opened(here, new FileDesk({ drafts: memory(kept) }))
    at.type(CART.replace('six', 'mine'))
    here.move(there)
    await vi.waitFor(() => expect(at.moved).toHaveBeenCalledTimes(1))
    expect(at.file.read().source.identity).toBe(there.identity)
    await vi.waitFor(() => expect([...kept.keys()]).toEqual([there.identity]))
    at.file.save()
    await at.until('clean')
    expect([here.disk, there.disk]).toEqual([CART, CART.replace('six', 'mine')])
  })

  it('stays where it is when the file moved to where another draft is, and each tells of the other', async () => {
    const desk = new FileDesk({ drafts: memory() })
    const [here, there] = [await LivingFile.of('a.ts', CART), await LivingFile.of('b.ts', CART)]
    const other = await opened(there, desk)
    other.type(CART.replace('one', 'the other draft'))
    stops.splice(0).forEach(stop => stop())
    const at = await opened(here, desk)
    at.type(CART.replace('six', 'mine'))
    here.move(there)
    await vi.waitFor(() => expect(at.state().isGone).toBe(true))
    expect(at.said()).toBe('这个文件搬到了 b.ts，那边已经有一份没存的改动。这一份还在这里')
    expect(shownContent(at.state())).toBe(CART.replace('six', 'mine'))
    const again = await opened(there, desk)
    expect(shownContent(again.state())).toBe(CART.replace('one', 'the other draft'))
    expect(again.said()).toBe('搬来之前，在 a.ts 还有一份没存的改动')
  })

  it('a file that is gone keeps its draft, which can be put somewhere else and goes on there', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const copy = await LivingFile.of('copy.ts', 'mine\n')
    const answers = [
      { kind: 'cancelled' },
      { kind: 'not-saved', reason: '那里已经有一个文件' },
      { kind: 'saved', source: copy.source() },
    ] as const
    let asked = 0
    living.elsewhere = async () => answers[asked++] ?? answers[0]
    const at = await opened(living)
    at.type('mine\n')
    living.vanish()
    await vi.waitFor(() => expect(at.said()).toBe('这个文件不在了，可能改了名'))
    await at.file.saveElsewhere()
    expect(at.said()).toBe('这个文件不在了，可能改了名')
    await at.file.saveElsewhere()
    expect(at.said()).toBe('没有另存成：那里已经有一个文件')
    await at.file.saveElsewhere()
    expect(at.file.read().source.identity).toBe(copy.identity)
    expect([at.state().kind, at.said(), at.status()]).toEqual(['clean', null, '存上了'])
  })

  it('nothing moves under a character being composed; what waited comes in once it is there', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'n'))
    at.file.compose(true)
    at.type(CART.replace('six', 'ni'))
    await living.write(CART.replace('one', 'theirs'), 'agent')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(at.shown()).toBe(CART.replace('six', 'ni'))
    at.type(CART.replace('six', '你'))
    at.file.compose(false)
    await at.reads(CART.replace('six', '你').replace('one', 'theirs'))
  })

  it('takes no save while its source takes none, and saves again once it does', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type('mine\n')
    living.shut()
    at.file.save()
    expect([at.state().kind, living.saves]).toEqual(['drafted', []])
    living.reopen()
    at.file.save()
    await at.until('clean')
    expect(living.disk).toBe('mine\n')
  })
})
