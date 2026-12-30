import { shownContent, type FileContent, type FileDraft } from '@omne-harness/file-view-contract'
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DeviceDrafts } from '../src/model/device-drafts.ts'
import { FileDesk, type SignedIn } from '../src/model/file-desk.ts'
import { noteOf, statusOf } from '../src/model/file-words.ts'
import { OpenFile, type OpenedFile } from '../src/model/open-file.ts'
import { LivingFile } from './fixtures/living-file.ts'

const CART = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n'

const memory = (kept = new Map<string, unknown>()): DeviceDrafts => ({
  read: async identity => structuredClone(kept.get(identity)),
  writeAll: async (entries, gone) => {
    for (const each of gone) kept.delete(each)
    for (const [identity, draft] of entries) kept.set(identity, structuredClone(draft))
  },
  identities: async () => [...kept.keys()],
})

const ANN = { get: () => 'ann', subscribe: () => () => undefined }
const deskOf = (kept = new Map<string, unknown>(), person: SignedIn = ANN) =>
  new FileDesk({ drafts: memory(kept), person })
const keyOf = ({ identity }: LivingFile, person = 'ann') => JSON.stringify([person]) + identity

const stops: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const stop of stops.splice(0)) stop()
})

/** A file open in one window, and a place that shows what it is told to and nothing else. */
async function opened(living: LivingFile, desk = deskOf()) {
  const moved = vi.fn()
  const file = new OpenFile({
    source: living.source(),
    shelf: desk.shelf(),
    mostWrites: desk.mostWrites,
    maxBytes: 1_000_000,
    moved,
  })
  file.want(true)
  const stop = file.start()
  stops.push(stop)
  const open = (): OpenedFile => {
    const { content } = file.read()
    if (content.kind !== 'open') throw new Error(content.kind)
    return content
  }
  await vi.waitFor(open)
  let shown: FileContent = shownContent(open().state)
  file.attach({
    show: to => {
      shown = to
    },
    pointTo: () => undefined,
  })
  const state = (): FileDraft => open().state
  return {
    file,
    stop,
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
      return statusOf(state(), desk.marks.read().get(source.identity))?.text ?? null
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

  it('a save its source wants under another name is made, and the person hears nothing of that', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'mine'))
    living.next = 'renamed'
    at.file.save()
    await at.until('clean')
    expect([at.status(), at.said()]).toEqual(['存上了', null])
    expect(living.disk).toBe(CART.replace('six', 'mine'))
    expect(living.saves.map(({ id }) => id.split('-')[0])).toEqual(['later'])
  })

  it('a save turned away waits until its source has the version it met, and is not made from the old one meanwhile', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'mine'))
    await living.writeUnnoticed(CART.replace('one', 'theirs'))
    at.file.save()
    await vi.waitFor(() => expect(living.saves).toHaveLength(1))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect([at.state().kind, at.said(), living.saves.length]).toEqual(['saving', null, 1])
    living.become({ remark: '别的事' })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(living.saves).toHaveLength(1)
    living.notice('agent')
    await at.until('clean')
    expect(living.disk).toBe(CART.replace('six', 'mine').replace('one', 'theirs'))
    expect(living.saves).toHaveLength(2)
  })

  it('a save turned away goes on at once when its source told of the change before the answer came', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'mine'))
    living.held = []
    at.file.save()
    await living.write(CART.replace('one', 'theirs'), 'agent')
    expect(at.state().kind).toBe('saving')
    living.release()
    await at.until('clean')
    expect(living.disk).toBe(CART.replace('six', 'mine').replace('one', 'theirs'))
    expect(living.saves).toHaveLength(2)
  })

  it('says that it did not save when the source never has the version the save met, and takes it in when it does', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    at.type(CART.replace('six', 'mine'))
    await living.writeUnnoticed(CART.replace('one', 'theirs'))
    at.file.save()
    for (let turn = 0; turn < 50; turn += 1) await new Promise(resolve => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(at.state().kind).toBe('drafted')
    expect(at.said()).toBe('没有存上：别人刚改过，还没有读到改成了什么')
    vi.useRealTimers()
    living.notice('agent')
    await at.reads(CART.replace('six', 'mine').replace('one', 'theirs'))
    expect(at.said()).toBe('agent 刚改了第 1 行，不碰你这一处')
    expect(living.saves).toHaveLength(1)
  })

  it('does not say that it is saved once that is not so', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    const save = async (): Promise<void> => {
      at.type(CART.replace('six', 'mine'))
      at.file.save()
      await at.until('clean')
      expect(at.status()).toBe('存上了')
    }
    await save()
    await living.write(CART.replace('six', 'over'), 'agent')
    await at.reads(CART.replace('six', 'over'))
    expect([at.status(), at.said()]).toEqual([null, '你存的第 6 行被改掉了'])
    await save()
    living.vanish()
    await vi.waitFor(() => expect(at.said()).toBe('这个文件不在了，可能改了名'))
    expect(at.status()).toBeNull()
  })

  it('tells of what others took out as well as of what they changed', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    await living.write('one\nfour\nfive\nSIX\nseven\n', 'agent')
    await vi.waitFor(() => expect(at.said()).toBe('agent 刚改了第 4 行，删了第 1 行后面的 2 行'))
    await living.write('four\nfive\nSIX\nseven\n', 'agent')
    await vi.waitFor(() => expect(at.said()).toBe('agent 刚删了开头的 1 行'))
    const lines = Array.from({ length: 20 }, (_, each) => String(each))
    await living.write(`${lines.join('\n')}\n`)
    const odd = lines.map((each, order) => (order % 3 === 0 ? 'X' : each))
    await at.reads(String(living.disk))
    await living.write(`${odd.join('\n')}\n`, 'agent')
    await vi.waitFor(() => expect(at.said()).toBe('agent 刚改了第 1、4、7、10、13 行，一共 7 处'))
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
    expect(at.said()).toBe('没有存上，可以再存一次')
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

  it('tells when lines the person took out are back, and takes them out again in a draft', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('five\n', ''))
    at.file.save()
    await at.until('clean')
    await living.write(CART, 'agent')
    await at.reads(CART)
    expect([at.said(), at.status()]).toEqual(['你删掉的行又回来了', null])
    at.file.putBack(at.state().notes.lost[0]?.id ?? 0)
    expect(at.shown()).toBe(CART.replace('five\n', ''))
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
    const before = await opened(living, deskOf(kept))
    before.type(CART.replace('six', 'mine'))
    await vi.waitFor(() => expect(kept.size).toBe(1))
    stops.splice(0).forEach(stop => stop())
    await living.write(CART.replace('one', 'theirs'), 'agent')
    const again = await opened(living, deskOf(kept))
    await again.reads(CART.replace('six', 'mine').replace('one', 'theirs'))
    again.file.discard()
    expect(again.shown()).toBe(living.disk)
    await vi.waitFor(() => expect(kept.size).toBe(0))
  })

  it('closed while a save was on its way, it asks what became of it when it is opened again', async () => {
    const kept = new Map<string, unknown>()
    const living = await LivingFile.of('a.ts', CART)
    const before = await opened(living, deskOf(kept))
    before.type(CART.replace('six', 'mine'))
    living.held = []
    before.file.save()
    await vi.waitFor(() =>
      expect(kept.get(keyOf(living))).toHaveProperty('sent.put', CART.replace('six', 'mine')),
    )
    stops.splice(0).forEach(stop => stop())
    living.release()
    await vi.waitFor(() => expect(living.saves).toHaveLength(1))
    const again = await opened(living, deskOf(kept))
    await again.until('clean')
    expect(living.asked).toEqual([living.saves[0]?.id])
    expect(living.saves).toHaveLength(1)
  })

  it('is typed in at one place at a time: the other says so, and goes on when that one saved or was closed', async () => {
    const desk = deskOf()
    const living = await LivingFile.of('a.ts', CART)
    const [one, other] = [await opened(living, desk), await opened(living, desk)]
    one.type(CART.replace('six', 'mine'))
    expect(other.said()).toBe('这个文件正在另一处改着，那边存上或关掉之后，这里就能改')
    other.file.type(CART.replace('one', 'lost?'))
    expect(shownContent(other.state())).toBe(CART)
    await living.write(CART.replace('two', 'theirs'), 'agent')
    await other.reads(CART.replace('two', 'theirs'))
    await one.reads(CART.replace('six', 'mine').replace('two', 'theirs'))
    expect(desk.marks.read().get(living.identity)).toBe('drafted')
    one.file.save()
    await one.until('clean')
    await other.reads(String(living.disk))
    await vi.waitFor(() => expect(other.open().isTypedElsewhere).toBe(false))
    other.type(CART.replace('one', 'now here'))
    expect(one.open().isTypedElsewhere).toBe(true)
    other.stop()
    await one.until('drafted')
    expect(shownContent(one.state())).toBe(CART.replace('one', 'now here'))
    expect([one.shown(), one.open().isTypedElsewhere]).toEqual([
      CART.replace('one', 'now here'),
      false,
    ])
  })

  it('has the draft another place left while the file was still being read here', async () => {
    const desk = deskOf()
    const living = await LivingFile.of('a.ts', CART)
    const one = await opened(living, desk)
    living.held = []
    const here = opened(living, desk)
    await vi.waitFor(() => expect(living.held).toHaveLength(1))
    one.type(CART.replace('six', 'mine'))
    one.stop()
    living.release()
    expect(shownContent((await here).state())).toBe(CART.replace('six', 'mine'))
  })

  it('news that comes just as the other place is closed takes nothing of the draft it left', async () => {
    const desk = deskOf()
    const living = await LivingFile.of('a.ts', CART)
    const [one, other] = [await opened(living, desk), await opened(living, desk)]
    one.type(CART.replace('six', 'mine'))
    one.stop()
    living.tell()
    await other.reads(CART.replace('six', 'mine'))
    expect(desk.marks.read().get(living.identity)).toBe('drafted')
  })

  it('opened where another place has the draft, it shows the file as it is and leaves that draft alone', async () => {
    const [kept, living] = [new Map<string, unknown>(), await LivingFile.of('a.ts', CART)]
    const desk = deskOf(kept)
    const one = await opened(living, desk)
    one.type('mine\n')
    const other = await opened(living, desk)
    expect([shownContent(other.state()), other.open().isTypedElsewhere]).toEqual([CART, true])
    await living.write(`${CART}more\n`)
    await other.reads(`${CART}more\n`)
    other.stop()
    await vi.waitFor(() => expect(kept.get(keyOf(living))).toHaveProperty('draft', 'mine\n'))
  })

  it('whoever signs in next finds nothing of the draft of another, and that one finds it again', async () => {
    const kept = new Map<string, unknown>()
    const living = await LivingFile.of('a.ts', CART)
    let person: string | undefined = 'ann'
    const listeners = new Set<() => void>()
    const signIn = (next: string | undefined): void => {
      person = next
      for (const listener of listeners) listener()
    }
    const desk = deskOf(kept, {
      get: () => person,
      subscribe: listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    })
    const heard = vi.fn()
    desk.marks.watch(heard)
    const hers = await opened(living, desk)
    hers.type('secret of ann\n')
    await vi.waitFor(() => expect([...kept.keys()]).toEqual([keyOf(living)]))
    hers.stop()
    signIn(undefined)
    signIn('ben')
    heard.mockClear()
    expect(desk.marks.read().size).toBe(0)
    const his = await opened(living, desk)
    expect([his.state().kind, shownContent(his.state())]).toEqual(['clean', CART])
    his.type('of ben\n')
    expect(heard).toHaveBeenCalled()
    his.file.discard()
    await vi.waitFor(() => expect([...kept.keys()]).toEqual([keyOf(living)]))
    his.stop()
    signIn('ann')
    expect(desk.marks.read().get(living.identity)).toBe('drafted')
    const again = new FileDesk({ drafts: memory(kept), person: ANN })
    await vi.waitFor(() => expect(again.marks.read().get(living.identity)).toBe('drafted'))
    expect(shownContent((await opened(living, again)).state())).toBe('secret of ann\n')
  })

  it('keeps no draft on the device while nobody is signed in', async () => {
    const kept = new Map<string, unknown>()
    const desk = new FileDesk({ drafts: memory(kept) })
    const at = await opened(await LivingFile.of('a.ts', CART), desk)
    at.type('mine\n')
    expect(at.status()).toBe('没存的改动只在这个窗口里')
    expect(kept.size).toBe(0)
  })

  it('leaves alone a draft it cannot read, says so, and keeps the next one only here until that is given up', async () => {
    const strange = { format: 7, lines: ['x'] }
    const living = await LivingFile.of('a.ts', CART)
    const kept = new Map<string, unknown>([[keyOf(living), strange]])
    const at = await opened(living, deskOf(kept))
    expect(at.said()).toContain('这里读不懂，留着没动')
    at.type('mine\n')
    expect(at.status()).toBe('没存的改动只在这个窗口里')
    expect(kept.get(keyOf(living))).toEqual(strange)
    await at.file.giveUpUnreadable()
    await vi.waitFor(() => expect(kept.get(keyOf(living))).toHaveProperty('draft', 'mine\n'))
    expect([at.said(), at.status()]).toEqual([null, null])
  })

  it('goes with a file that moved, draft and all, and saves it there', async () => {
    const kept = new Map<string, unknown>()
    const [here, there] = [await LivingFile.of('a.ts', CART), await LivingFile.of('b.ts', CART)]
    const at = await opened(here, deskOf(kept))
    at.type(CART.replace('six', 'mine'))
    here.move(there)
    await vi.waitFor(() => expect(at.moved).toHaveBeenCalledTimes(1))
    expect(at.file.read().source.identity).toBe(there.identity)
    await vi.waitFor(() => expect([...kept.keys()]).toEqual([keyOf(there)]))
    at.file.save()
    await at.until('clean')
    expect([here.disk, there.disk]).toEqual([CART, CART.replace('six', 'mine')])
  })

  it.each(['nothing typed', 'a draft'])(
    'is there again once it is known where it went, though it was gone for a while: %s',
    async typed => {
      const [here, there] = [await LivingFile.of('a.ts', CART), await LivingFile.of('b.ts', CART)]
      const at = await opened(here)
      if (typed === 'a draft') at.type(CART.replace('six', 'mine'))
      here.vanish()
      await vi.waitFor(() => expect(at.said()).toBe('这个文件不在了，可能改了名'))
      here.move(there)
      await vi.waitFor(() => expect(at.moved).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => expect(at.said()).toBeNull())
      expect(at.state().isGone).toBe(false)
    },
  )

  it('stays where it is when the file moved to where another draft is, and each tells of the other', async () => {
    const desk = deskOf()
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
    expect(again.said()).toBe('在 a.ts 还有一份没存的改动')
  })

  it('a file that is gone keeps its draft, which can be put somewhere else and goes on there', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const copy = await LivingFile.of('copy.ts', 'mine\n')
    const answers = [
      { kind: 'cancelled' },
      { kind: 'not-saved', reason: '那里已经有一个文件' },
      { kind: 'saved', source: copy.source(), version: copy.source().facts().version },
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

  it('a file that is gone can be put where it was, with what was typed meanwhile', async () => {
    const kept = new Map<string, unknown>()
    const [gone, again] = [await LivingFile.of('a.ts', CART), await LivingFile.of('a.ts', 'mine\n')]
    const person = { typesOn: (): void => undefined }
    gone.elsewhere = async () => {
      person.typesOn()
      return { kind: 'saved', source: again.source(), version: again.source().facts().version }
    }
    const at = await opened(gone, deskOf(kept))
    person.typesOn = () => at.type('mine\nmore\n')
    at.type('mine\n')
    gone.vanish()
    await at.file.saveElsewhere()
    expect([at.state().kind, at.said()]).toEqual(['drafted', null])
    await vi.waitFor(() => expect(kept.get(keyOf(again))).toHaveProperty('draft', 'mine\nmore\n'))
    at.file.save()
    await at.until('clean')
    expect(again.disk).toBe('mine\nmore\n')
  })

  it('put somewhere else and written over there at once, it goes on from what it put there, and takes in the rest', async () => {
    const [here, there] = [await LivingFile.of('a.ts', CART), await LivingFile.of('b.ts', 'mine\n')]
    here.elsewhere = async () => {
      const { version } = there.source().facts()
      await there.write('mine\ntheirs\n', 'agent')
      return { kind: 'saved', source: there.source(), version }
    }
    const at = await opened(here)
    at.type('mine\n')
    here.shut()
    await at.file.saveElsewhere()
    await at.reads('mine\ntheirs\n')
    expect(at.status()).toBe('存上了')
    await there.write('over\ntheirs\n', 'agent')
    await at.reads('over\ntheirs\n')
    expect([at.status(), at.said()]).toEqual([null, '你存的第 1 行被改掉了'])
  })

  it('what was typed while it was put somewhere else takes nothing away that others wrote there meanwhile', async () => {
    const [here, there] = [await LivingFile.of('a.ts', CART), await LivingFile.of('b.ts', CART)]
    const person = { typesOn: (): void => undefined }
    here.elsewhere = async () => {
      const { version } = there.source().facts()
      person.typesOn()
      await there.write(CART.replace('one', 'theirs'), 'agent')
      return { kind: 'saved', source: there.source(), version }
    }
    const at = await opened(here)
    person.typesOn = () => at.type(CART.replace('six', 'typed on'))
    at.type(CART.replace('six', 'mine'))
    here.shut()
    await at.file.saveElsewhere()
    await at.reads(CART.replace('six', 'typed on').replace('one', 'theirs'))
  })

  it('put where another draft is, it writes over none of the two, and each tells of the other', async () => {
    const kept = new Map<string, unknown>()
    const desk = deskOf(kept)
    const [here, there] = [await LivingFile.of('a.ts', CART), await LivingFile.of('b.ts', CART)]
    const { version } = there.source().facts()
    here.elsewhere = async () => ({ kind: 'saved', source: there.source(), version })
    const other = await opened(there, desk)
    other.type(CART.replace('one', 'the other draft'))
    other.stop()
    const at = await opened(here, desk)
    at.type(CART.replace('six', 'mine'))
    here.shut()
    await at.file.saveElsewhere()
    at.type(CART.replace('six', 'mine too'))
    await vi.waitFor(() => {
      expect(kept.get(keyOf(here))).toHaveProperty('draft', CART.replace('six', 'mine too'))
      expect(kept.get(keyOf(there))).toHaveProperty('draft', CART.replace('one', 'the other draft'))
    })
    expect(at.said()).toBe('已经存到 b.ts，那边还有一份没存的改动。这一份还在这里')
    const again = await opened(there, desk)
    expect(shownContent(again.state())).toBe(CART.replace('one', 'the other draft'))
    expect(again.said()).toBe('在 a.ts 还有一份没存的改动')
    at.file.discard()
    expect([at.said(), again.said()]).toEqual([null, null])
  })

  it('nothing moves under a character being composed, and none is saved half done; what waited comes in once it is there', async () => {
    const living = await LivingFile.of('a.ts', CART)
    const at = await opened(living)
    at.type(CART.replace('six', 'n'))
    at.file.compose(true)
    at.type(CART.replace('six', 'ni'))
    await living.write(CART.replace('one', 'theirs'), 'agent')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(at.shown()).toBe(CART.replace('six', 'ni'))
    at.file.save()
    at.type(CART.replace('six', '你'))
    expect(living.saves).toEqual([])
    at.file.compose(false)
    await at.until('clean')
    expect(living.disk).toBe(CART.replace('six', '你').replace('one', 'theirs'))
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

it('neither side loses a line, in whatever order both write other lines and saves are answered, lost, met or refused', async () => {
  const act = fc.oneof(
    { weight: 3, arbitrary: fc.constant({ kind: 'types' as const }) },
    {
      weight: 3,
      arbitrary: fc.record({ kind: fc.constant('others' as const), isHeard: fc.boolean() }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant('saves' as const),
        how: fc.constantFrom('answered', 'lost', 'lost-on-the-way', 'renamed', 'refused'),
      }),
    },
    { weight: 1, arbitrary: fc.constant({ kind: 'holds' as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: 'releases' as const }) },
    { weight: 2, arbitrary: fc.constant({ kind: 'waits' as const }) },
  )
  const put = (text: FileContent, line: number, words: string): string =>
    String(text)
      .split('\n')
      .map((each, at) => (at === line ? words : each))
      .join('\n')
  const turn = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
  await fc.assert(
    fc.asyncProperty(fc.array(act, { maxLength: 14 }), async acts => {
      const living = await LivingFile.of('src/cart.ts', CART)
      const at = await opened(living)
      let [mine, theirs] = ['six', 'two']
      for (const [index, each] of acts.entries()) {
        if (each.kind === 'types') {
          mine = `mine ${String(index)}`
          at.type(put(at.shown(), 5, mine))
        } else if (each.kind === 'others') {
          theirs = `theirs ${String(index)}`
          await living.edit(text => put(text, 1, theirs), each.isHeard ? 'agent' : null)
        } else if (each.kind === 'saves') {
          living.next = each.how
          at.file.save()
        } else if (each.kind === 'holds') living.held ??= []
        else if (each.kind === 'releases') living.release()
        else await turn()
      }
      living.release()
      living.next = 'answered'
      living.tell()
      const isDone = () => at.state().kind === 'clean' && String(living.disk) === String(at.shown())
      for (let tries = 0; tries < 40 && !isDone(); tries += 1) {
        await turn(tries < 20 ? 0 : 20)
        at.file.save()
      }
      await turn()
      const lines = String(living.disk).split('\n')
      expect([lines[1], lines[5], at.state().kind]).toEqual([theirs, mine, 'clean'])
      expect(at.shown()).toBe(living.disk)
      at.stop()
    }),
    { numRuns: 200 },
  )
})
