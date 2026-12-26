import { describe, expect, it } from 'vitest'
import { DraftDesk, type DraftField } from '../src/model/draft-desk.ts'
import { wordsOf } from '../src/model/words.ts'
import { memoryDrafts } from './fixtures/memory-drafts.ts'

const PATIENCE = 30
const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const FIELD: DraftField = { restore: () => undefined, putBack: () => undefined }
const sentOf = (id: string, text: string) => ({
  acceptId: id,
  inputId: `in-${id}`,
  words: wordsOf(text),
  attachments: [],
})
const windowOn = (kept: ReturnType<typeof memoryDrafts>) => {
  const desk = new DraftDesk(kept.device, PATIENCE)
  desk.show('me', 's', FIELD)
  return {
    desk,
    write: (text: string) => desk.write('me', 's', wordsOf(text)),
    out: desk.outbox('me'),
    says: () => desk.says('me', 's'),
    draft: () =>
      (kept.kept.get('["me","s"]') as { words: { text: string } } | undefined)?.words.text,
  }
}

describe('what is kept on the device', () => {
  it('a draft written in one window leaves what another sent and has no answer to', async () => {
    const kept = memoryDrafts()
    const [one, other] = [windowOn(kept), windowOn(kept)]
    await wait()
    one.out.sent('s', sentOf('a1', '甲说的'))
    await one.out.leaving('s', sentOf('a1', '甲说的'))
    other.write('乙在写')
    await wait()
    const next = windowOn(kept)
    expect(await next.out.underWay('s')).toMatchObject([
      { acceptId: 'a1', isOut: false, words: { text: '甲说的' } },
    ])
    expect(next.draft()).toBe('乙在写')
  })

  it('what another version wrote is left as it is, and it is said that this is not kept', async () => {
    const kept = memoryDrafts()
    const newer = { format: 'omne/session-draft@2', words: { text: '新版写的' } }
    kept.kept.set('["me","s"]', newer)
    const one = windowOn(kept)
    await wait()
    expect(one.says().isKept).toBe(true)
    one.write('旧版写的')
    await wait()
    expect([kept.kept.get('["me","s"]'), one.says().isKept]).toEqual([newer, false])
    expect(await one.desk.allKept()).toBe(false)
  })

  it('a change that comes just as a write ends is written too', async () => {
    for (let turns = 0; turns < 24; turns += 1) {
      const kept = memoryDrafts()
      const one = windowOn(kept)
      await wait()
      one.write('一')
      for (let turn = 0; turn < turns; turn += 1) await Promise.resolve()
      one.write('一二')
      expect(await one.desk.allKept()).toBe(true)
      expect([turns, one.draft()]).toEqual([turns, '一二'])
    }
  })

  it('a device that does not answer is told as one that does not keep it, until it does', async () => {
    const kept = memoryDrafts()
    const answer = kept.holdReads()
    const one = windowOn(kept)
    one.write('写着')
    expect(one.says().isKept).toBe(true)
    expect(await one.desk.allKept()).toBe(false)
    await wait(PATIENCE)
    expect(one.says().isKept).toBe(false)
    answer()
    await wait(5)
    expect([one.says().isKept, one.draft()]).toEqual([true, '写着'])
    const take = kept.holdWrites()
    one.write('又写')
    await wait(PATIENCE * 2)
    expect(one.says().isKept).toBe(false)
    take()
    await wait(5)
    expect([one.says().isKept, one.draft(), await one.desk.allKept()]).toEqual([true, '又写', true])
  })

  it('what is sent is handed over all the same when the device does not take it, or not in time', async () => {
    const kept = memoryDrafts()
    const one = windowOn(kept)
    await wait()
    kept.holdWrites()
    one.out.sent('s', sentOf('a1', '发出'))
    const began = performance.now()
    await one.out.leaving('s', sentOf('a1', '发出'))
    expect(performance.now() - began).toBeGreaterThanOrEqual(PATIENCE - 5)
    const full = memoryDrafts()
    full.state.isFull = true
    const other = windowOn(full)
    await wait()
    other.out.sent('s', sentOf('a2', '发出'))
    await other.out.leaving('s', sentOf('a2', '发出'))
    expect(other.says().isKept).toBe(false)
    full.state.isFull = false
    other.write('有地方了')
    await wait()
    expect([other.says().isKept, full.size()]).toEqual([true, 2])
  })
})

describe('what is pointed at in a session that is not on show', () => {
  const DOCS = {
    source: 'workspace',
    identity: 'docs',
    version: null,
    shown: '@docs',
    kind: '目录',
    icon: 'folder',
    name: 'docs',
    within: 'shop',
  }

  it('is at the end of its draft, on the device too, and what stood for it as a file is not asked for again', async () => {
    const kept = memoryDrafts()
    const first = windowOn(kept)
    await wait()
    first.write('看')
    await wait()
    const desk = new DraftDesk(kept.device, PATIENCE)
    const leave = desk.show('me', 's', FIELD)
    await wait()
    desk.attach('me', 's', { attachments: [], unfinished: ['docs', 'notes.txt'] })
    leave()
    desk.landed('me', 's', ['docs'])
    expect(desk.point('me', 's', [DOCS])).toBe(true)
    await wait()
    expect(first.draft()).toBe('看 @docs ')
    let shown = ''
    desk.show('me', 's', { ...FIELD, restore: ({ words }) => void (shown = words.text) })
    expect([shown, desk.says('me', 's').lost]).toEqual(['看 @docs ', ['notes.txt']])
  })

  it('is refused past the most one message points at, and nothing is written', async () => {
    const { desk, draft } = windowOn(memoryDrafts())
    await wait()
    expect(
      desk.point(
        'me',
        's',
        Array.from({ length: 65 }, () => DOCS),
      ),
    ).toBe('一句话最多指 64 样')
    await wait()
    expect(draft()).toBeUndefined()
  })
})
