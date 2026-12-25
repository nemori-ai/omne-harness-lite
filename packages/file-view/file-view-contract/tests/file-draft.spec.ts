import type { LineSpan } from '@omne-harness/line-changes'
import { describe, expect, it } from 'vitest'
import {
  ownLines,
  reopened,
  storedDraft,
  wayToKeep,
  type DraftEvent,
  type SourceAccess,
  type TakenOut,
} from '../src/index.ts'
import { mergeByLines } from '../src/testing/index.ts'
import { DraftWindow, version } from './fixtures/draft-window.ts'

const FILE = 'a\nb\nc\nd\ne\n'
const opened = () => new DraftWindow(FILE)
/** The person changed the second line, the others the fourth. */
const apart = () => opened().type('a\nB\nc\nd\ne\n').becomes('a\nb\nc\nX\ne\n', 'agent')
/** Both changed the second line. */
const clashing = () => opened().type('a\nB\nc\nd\ne\n').becomes('a\nX\nc\nd\ne\n', 'agent')
const line = (start: number, count = 1) => ({ start, count })
const others = (
  by: string | null,
  lines: readonly LineSpan[],
  takenOut: readonly TakenOut[] = [],
) => ({
  by,
  lines,
  takenOut,
})

describe('a file nobody changed here', () => {
  it('has nothing to save', () => {
    expect(opened().press().waits).toEqual([])
  })

  it('becomes what the file came to be, and says who changed which lines', () => {
    const window = opened().becomes('a\nb\nc\nX\ne\nf\n', 'agent')
    expect(window.state.kind).toBe('clean')
    expect(window.shown).toBe('a\nb\nc\nX\ne\nf\n')
    expect(window.state.notes.others).toEqual([others('agent', [line(3), line(5)])])
  })

  it('keeps the marks of the last change only', () => {
    const window = opened().becomes('X\nb\nc\nd\ne\n', 'agent').becomes('X\nb\nc\nd\nY\n')
    expect(window.state.notes.others).toEqual([others(null, [line(4)])])
  })

  it('says where others took lines out and how many, beside what they changed', () => {
    const window = opened().becomes('a\nX\ne\n', 'agent').becomes('X\ne\n')
    expect(window.state.notes.others).toEqual([others(null, [], [{ after: 0, count: 1 }])])
    expect(opened().becomes('a\nc\nd\nX\n', 'agent').state.notes.others).toEqual([
      others('agent', [line(3)], [{ after: 1, count: 1 }]),
    ])
  })

  it('does not guess who it was when several are named before it is read', () => {
    const window = opened()
    window.isSlow = true
    window.becomes('X\nb\nc\nd\ne\n', 'agent').becomes('X\nb\nc\nd\nY\n', 'ann')
    window.isSlow = false
    window.goOn()
    window.goOn()
    expect(window.state.notes.others).toEqual([others(null, [line(0), line(4)])])
  })

  it('stays as it is while the file cannot be read, and is read again at the next news', () => {
    const window = opened()
    window.isSlow = true
    window.becomes('X\n')
    window.waits = []
    window.do({ kind: 'looked', ticket: 1, answer: { kind: 'unreadable', reason: '断了' } })
    expect(window.state).toMatchObject({ kind: 'clean', catching: null, notes: { said: null } })
    window.isSlow = false
    expect(window.becomes('X\n').shown).toBe('X\n')
  })
})

describe('a draft', () => {
  it('starts with the first change, and is gone when the text is put back as it was', () => {
    const window = opened().type('a\nB\nc\nd\ne\n')
    expect(window.state.kind).toBe('drafted')
    expect(ownLines(window.state)).toEqual([line(1)])
    window.type(FILE)
    expect(window.state.kind).toBe('clean')
    expect(window.said).toBeNull()
  })

  it('takes in what others changed elsewhere, as often as they do', () => {
    const window = apart().becomes('a\nb\nc\nX\nY\n', 'ann')
    expect(window.state.kind).toBe('drafted')
    expect(window.shown).toBe('a\nB\nc\nX\nY\n')
    expect(ownLines(window.state)).toEqual([line(1)])
    expect(window.state.notes.others).toEqual([
      others('agent', [line(3)]),
      others('ann', [line(4)]),
    ])
  })

  it('is none any more when the file came to say the same', () => {
    const window = opened().type('a\nB\nc\nd\ne\n').becomes('a\nB\nc\nd\ne\n')
    expect(window.state.kind).toBe('clean')
    expect(window.said).toBeNull()
  })

  it('has the marks of others stand where their lines stand while the person types', () => {
    const window = apart().type('a\nB\nnew\nc\nX\ne\n')
    expect(window.state.notes.others).toEqual([others('agent', [line(4)])])
    window.type('a\nB\nnew\nc\nmine\ne\n')
    expect(window.state.notes.others).toEqual([])
  })

  it('has the place where others took lines out stand with the lines around it, until it is typed over', () => {
    const window = opened().type('a\nb\nc\nd\nE\n').becomes('a\nc\nd\ne\n', 'agent')
    window.type('new\na\nc\nd\nE\n')
    expect(window.state.notes.others).toEqual([others('agent', [], [{ after: 2, count: 1 }])])
    window.type('new\nE\n')
    expect(window.state.notes.others).toEqual([])
  })

  it('is merged as it is, not as it was when the merge began', () => {
    const window = opened().type('a\nB\nc\nd\ne\n')
    window.isSlow = true
    window.becomes('a\nb\nc\nX\ne\n').goOn()
    window.type('A\nB\nc\nd\ne\n').goOn()
    expect(window.shown).toBe('A\nB\nc\nd\ne\n')
    window.goOn()
    expect(window.shown).toBe('A\nB\nc\nX\ne\n')
  })

  it('asks for one merge at a time, however fast the person types', () => {
    const window = opened().type('a\nB\nc\nd\ne\n')
    window.isSlow = true
    window.becomes('a\nb\nc\nX\ne\n').goOn()
    window.type('a\nBB\nc\nd\ne\n').type('a\nBBB\nc\nd\ne\n')
    expect(window.waits.map(({ kind }) => kind)).toEqual(['merge'])
  })

  it('does not move while a character is composed, and right after it does', () => {
    const window = opened().type('a\nB\nc\nd\ne\n').do({ kind: 'composing', isComposing: true })
    window.becomes('a\nb\nc\nX\ne\n')
    expect(window.shown).toBe('a\nB\nc\nd\ne\n')
    window.type('a\nB字\nc\nd\ne\n').do({ kind: 'composing', isComposing: false })
    expect(window.shown).toBe('a\nB字\nc\nX\ne\n')
  })

  it('is given up by the person alone', () => {
    const window = apart().do({ kind: 'discard' })
    expect(window.state.kind).toBe('clean')
    expect(window.shown).toBe('a\nb\nc\nX\ne\n')
  })

  it('hands the view the places that changed, and no more', () => {
    const window = opened().type('a\nB\nc\nd\ne\n')
    expect(window.edits).toEqual([])
    window.becomes('a\nb\nc\ndoor\ne\n')
    expect(window.edits).toEqual([
      { from: { line: 3, column: 1 }, to: { line: 3, column: 1 }, insert: 'oor' },
    ])
  })
})

describe('an overlap', () => {
  it('leaves the draft as it is there, and takes in the rest', () => {
    const window = opened().type('a\nB\nc\nd\ne\n').becomes('a\nX\nc\nY\ne\n', 'agent')
    expect(window.shown).toBe('a\nB\nc\nY\ne\n')
    expect(window.overlaps).toMatchObject([
      { was: 'b\n', draft: line(1), now: line(1), by: 'agent' },
    ])
    expect(window.state.notes.others).toEqual([others('agent', [line(3)])])
    expect(window.waits).toEqual([])
  })

  it('moves with the text the person types above it, and is still there', () => {
    const window = clashing().type('new\na\nBB\nc\nd\ne\n')
    expect(window.overlaps).toMatchObject([{ draft: line(2), now: line(1) }])
  })

  it('is measured anew when it ends while another change is merged in', () => {
    const window = clashing()
    window.isSlow = true
    window.becomes('a\nZ\nc\nd\ne\n').goOn()
    window.isSlow = false
    window.type('a\nX\nc\nd\nE\n')
    window.waits = window.waits.slice(1)
    window.do({ kind: 'merged', ticket: 1, answer: { kind: 'unmerged', reason: '过期的' } })
    window.goOn()
    expect(window.state.kind).toBe('drafted')
    expect(window.shown).toBe('a\nZ\nc\nd\nE\n')
  })

  it('is none any more once the person writes what the file says', () => {
    expect(clashing().type('a\nX\nc\nd\nE\n').state.kind).toBe('drafted')
  })

  it('is shown when the person saves, and nothing is sent', () => {
    const window = clashing().press()
    expect(window.state.kind).toBe('overlapping')
    expect(window.waits).toEqual([{ kind: 'point-to', overlap: window.overlaps[0]?.id }])
  })

  it('keeps the draft there when the person says so, and the save goes on', () => {
    const window = clashing().press().choose('draft')
    expect(window.sent).toMatchObject([
      { content: 'a\nB\nc\nd\ne\n', expected: 'v:a\nX\nc\nd\ne\n' },
    ])
    expect(window.saves().state.kind).toBe('clean')
  })

  it('takes what the file says there and leaves the rest of the draft', () => {
    const window = clashing().type('a\nB\nc\nd\nE\n').press().choose('now')
    expect(window.sent).toMatchObject([{ content: 'a\nX\nc\nd\nE\n' }])
    expect(window.saves().said).toEqual({ kind: 'saved', withOthers: true })
  })

  it('is no draft any more when all of it is given up', () => {
    const window = clashing().press().choose('now')
    expect(window.state.kind).toBe('clean')
    expect(window.shown).toBe('a\nX\nc\nd\ne\n')
    expect(window.sent).toEqual([])
    expect(window.said).toBeNull()
  })

  it('saves nothing by itself when the choices were not made for a save', () => {
    const window = clashing().choose('draft')
    expect(window.state.kind).toBe('drafted')
    expect(window.sent).toEqual([])
  })

  it('is chosen one by one, each for its own lines', () => {
    const window = opened().type('A\nb\nc\nd\nE\n').becomes('X\nX\nX\nb\nc\nd\nY\n').press()
    expect(window.overlaps).toHaveLength(2)
    window.choose('now')
    expect(window.shown).toBe('X\nX\nX\nb\nc\nd\nE\n')
    expect(window.overlaps).toMatchObject([{ draft: line(6), now: line(6) }])
    expect(window.choose('draft').sent).toMatchObject([{ content: 'X\nX\nX\nb\nc\nd\nE\n' }])
  })

  it('is marked anew when the file changed there after it was shown', () => {
    const window = clashing()
    const { state } = window
    const id = window.overlaps[0]?.id
    window.becomes('a\nZ\nc\nd\ne\n')
    expect(window.overlaps).toHaveLength(1)
    expect(window.overlaps[0]?.id).not.toBe(id)
    expect(window.overlaps[0]?.by).toBeNull()
    expect(state.kind).toBe('overlapping')
  })

  it('stays the one it was while the file changes elsewhere', () => {
    const window = clashing()
    const before = window.overlaps
    window.becomes('a\nX\nc\nd\nZ\n', 'ann')
    expect(window.overlaps).toEqual(before)
    expect(window.shown).toBe('a\nB\nc\nd\nZ\n')
  })

  it('has an identity of its own where others say the same', () => {
    const window = new DraftWindow('b\n1\nb\n').type('B\n1\nB\n')
    window.becomes('X\n1\nX\n').becomes('X\n1\nX\n2\n')
    const [first, second] = window.overlaps
    expect(first?.id).not.toBe(second?.id)
    expect(window.choose('now', 1).shown).toBe('B\n1\nX\n2\n')
  })

  it('is gone when the others take their change back', () => {
    const window = clashing().becomes(FILE)
    expect(window.state.kind).toBe('drafted')
    expect(window.shown).toBe('a\nB\nc\nd\ne\n')
  })

  it('that goes away by itself leaves a draft, and the save to be pressed again', () => {
    const window = clashing().press().becomes(FILE)
    expect(window.state.kind).toBe('drafted')
    expect(window.sent).toEqual([])
  })

  it('needs no choice where the person put back what was there', () => {
    const window = clashing().type('a\nb\nc\nd\nE\n').press()
    expect(window.sent).toMatchObject([{ content: 'a\nX\nc\nd\nE\n' }])
  })
})

describe('contents that do not merge by lines', () => {
  it.each<[string, DraftWindow]>([
    ['because the view says so', new DraftWindow('{}', false).type('{1}').becomes('{2}', 'ann')],
    [
      'because the file is no text any more',
      new DraftWindow('a\n').type('b\n').becomes(Uint8Array.of(0xff), 'ann'),
    ],
    [
      'because the source has no answer',
      (() => {
        const window = opened().type('a\nB\nc\nd\ne\n')
        window.merge = () => ({ kind: 'unmerged', reason: '没有 Git' })
        return window.becomes('a\nb\nc\nX\ne\n', 'ann')
      })(),
    ],
  ])('overlap as a whole, %s', (_why, window) => {
    expect(window.state).toMatchObject({
      kind: 'overlapping',
      overlaps: { kind: 'whole', by: 'ann' },
    })
    const mine = window.shown
    window.press().choose('draft')
    expect(window.sent).toMatchObject([{ content: mine, expected: version(window.file).version }])
  })

  it('leave the file as it is when the person takes it', () => {
    const file = Uint8Array.of(0xff)
    const window = new DraftWindow('a\n').type('b\n').becomes(file).choose('now')
    expect(window.state.kind).toBe('clean')
    expect(window.shown).toBe(file)
  })
})

describe('a save', () => {
  const typed = () => opened().type('a\nB\nc\nd\ne\n')

  it('is sent once with the version it was made from, however often save is pressed', () => {
    const window = typed().press().press()
    expect(window.sent).toEqual([{ id: 'p/1', content: 'a\nB\nc\nd\ne\n', expected: `v:${FILE}` }])
  })

  it('waits for the character being composed, whatever led to it, and then takes all of it', () => {
    const composing = (isComposing: boolean) => ({ kind: 'composing', isComposing }) as const
    const window = typed().do(composing(true)).type('a\nBni\nc\nd\ne\n').press()
    expect([window.state.kind, window.sent]).toEqual(['saving', []])
    window.type('a\nB你\nc\nd\ne\n')
    expect(window.sent).toEqual([])
    window.becomes('a\nb\nc\nX\ne\n')
    expect([window.shown, window.sent]).toEqual(['a\nB你\nc\nd\ne\n', []])
    window.do(composing(false))
    expect(window.sent).toMatchObject([{ content: 'a\nB你\nc\nX\ne\n' }])
    const other = clashing().press().do(composing(true)).choose('draft')
    expect(other.sent).toEqual([])
    expect(other.do(composing(false)).sent).toHaveLength(1)
  })

  it('is let go while it waits for a character that comes to nothing', () => {
    const window = opened().do({ kind: 'composing', isComposing: true })
    window.type('a\nbn\nc\nd\ne\n').press().type(FILE)
    expect(window.do({ kind: 'composing', isComposing: false }).sent).toEqual([])
    expect(window.state.kind).toBe('clean')
  })

  it('is not said to be there any more once those lines are changed or the file is gone', () => {
    const over = apart().press().saves().becomes('a\nX\nc\nX\ne\n', 'agent')
    expect([over.state.notes.lost.length, over.said]).toEqual([1, null])
    expect(apart().press().saves().becomes('a\nB\nc\nY\ne\n').said).not.toBeNull()
    expect(typed().press().saves().becomes(Uint8Array.of(0xff)).said).toBeNull()
    const gone = typed().press().saves()
    gone.isSlow = true
    gone.becomes('').do({ kind: 'looked', ticket: 1, answer: { kind: 'gone' } })
    expect(gone.said).toBeNull()
  })

  it('says it is saved until the person types on', () => {
    const window = typed().press().saves()
    expect(window.state.kind).toBe('clean')
    expect(window.said).toEqual({ kind: 'saved', withOthers: false })
    expect(window.type('a\nB\nc\nd\nE\n').said).toBeNull()
  })

  it('says both are in the file when changes of others came in', () => {
    const window = apart().press().saves()
    expect(window.said).toEqual({ kind: 'saved', withOthers: true })
    expect(window.type('a\nBB\nc\nX\ne\n').press().saves().said).toEqual({
      kind: 'saved',
      withOthers: false,
    })
  })

  it('no longer says that both are there once the others changed the file again, and still that it is saved', () => {
    const window = apart().press().saves()
    expect(window.said).toEqual({ kind: 'saved', withOthers: true })
    window.becomes('a\nB\nc\nd\ne\n', 'agent')
    expect(window.said).toEqual({ kind: 'saved', withOthers: false })
    window.becomes('a\nb\nc\nd\ne\n', 'agent')
    expect(window.said).toBeNull()
  })

  it('says both only when all that others changed is in what was saved', () => {
    const saidAfter = (window: DraftWindow) => window.press().saves().said
    const both = { kind: 'saved', withOthers: true }
    const only = { kind: 'saved', withOthers: false }
    const chosen = () =>
      opened().type('a\nb\nc\nd\nE\n').becomes('A\nb\nc\nd\nX\n', 'agent').choose('draft')
    expect(saidAfter(chosen())).toEqual(only)
    expect(saidAfter(chosen().becomes('A\nb\nC\nd\nX\n', 'agent'))).toEqual(only)
    expect(saidAfter(apart().type('a\nB\nc\nXX\ne\n'))).toEqual(only)
    expect(saidAfter(apart().type('a\nB\nc\nXX\ne\n').type('a\nB\nc\nX\ne\n'))).toEqual(both)
    const without = () => opened().type('a\nB\nc\nd\ne\n').becomes('a\nb\nc\ne\n', 'agent')
    expect(saidAfter(without().type('a\nB\nc\nd\ne\n'))).toEqual(only)
    expect(saidAfter(without().type('a\nB\nc\nnew\ne\n'))).toEqual(both)
  })

  it('leaves the marks of whose lines it put into the file, until the person types on', () => {
    const window = apart().press().saves()
    expect(window.state.notes).toMatchObject({
      others: [],
      justSaved: { mine: [line(1)], others: [others('agent', [line(3)])] },
    })
    window.type('a\nB\nc\nX\nE\n')
    expect(window.state.notes.justSaved).toBeNull()
    expect(ownLines(window.state)).toEqual([line(4)])
  })

  it('leaves no marks of itself once others change the file, or when the person typed meanwhile', () => {
    const window = apart().press().saves().becomes('0\na\nB\nc\nX\ne\n', 'ann')
    expect(window.state.notes).toMatchObject({
      others: [others('ann', [line(0)])],
      justSaved: null,
    })
    const ahead = apart().press().type('a\nB\nc\nX\nE\n').saves()
    expect(ahead.state.notes).toMatchObject({ others: [], justSaved: null })
  })

  it('leaves a draft of what was typed meanwhile', () => {
    const window = typed().press().type('a\nB\nc\nd\nE\n').saves()
    expect(window.state.kind).toBe('drafted')
    expect(ownLines(window.state)).toEqual([line(4)])
    expect(window.said).toBeNull()
  })

  it('goes again under the name its source gives, with all that was typed, and takes no write for it', () => {
    const window = typed().press(1).type('a\nB\nc\nd\nE\n').answer({ kind: 'renamed', press: 'q' })
    expect([window.state.kind, window.said]).toEqual(['saving', null])
    expect(window.sent).toMatchObject([
      { id: 'q/1', content: 'a\nB\nc\nd\nE\n', expected: `v:${FILE}` },
    ])
    expect(storedDraft(window.state)).toMatchObject({ sent: { id: 'q/1' } })
    expect(window.saves().said).toEqual({ kind: 'saved', withOthers: false })
  })

  it('merges and goes on by itself when the file changed elsewhere', () => {
    const window = typed().press()
    window.file = 'a\nb\nc\nX\ne\n'
    window.conflicts()
    expect(window.sent).toMatchObject([
      { id: 'p/2', content: 'a\nB\nc\nX\ne\n', expected: 'v:a\nb\nc\nX\ne\n' },
    ])
    expect(window.saves().said).toEqual({ kind: 'saved', withOthers: true })
  })

  it('is not made again from the version that did not do, and says so when no other can be read', () => {
    const window = typed().press()
    window.isLate = true
    window.conflicts()
    expect([window.state.kind, window.sent]).toEqual(['drafted', []])
    expect(window.said).toEqual({ kind: 'not-caught-up' })
    window.isLate = false
    window.becomes('a\nb\nc\nX\ne\n', 'agent')
    expect([window.shown, window.said, window.sent]).toEqual(['a\nB\nc\nX\ne\n', null, []])
  })

  it('still knows it was in the way when there is news of something else before it is read', () => {
    const window = typed().press()
    window.isSlow = true
    window.conflicts().do({ kind: 'heard' })
    const looks = window.waits.filter(each => each.kind === 'look')
    expect(looks).toMatchObject([{ met: 'v:new' }, { met: 'v:new' }])
  })

  it('stops at an overlap, shows it, and goes on after the choice', () => {
    const window = typed().press()
    window.file = 'a\nX\nc\nd\ne\n'
    window.conflicts()
    expect(window.state.kind).toBe('overlapping')
    expect(window.waits).toMatchObject([{ kind: 'point-to' }])
    expect(window.choose('draft').sent).toMatchObject([{ id: 'p/2' }])
  })

  it('is given up after so many writes when the file keeps changing', () => {
    const window = typed().press(2)
    for (const file of ['a\nb\nc\nd\nX\n', 'a\nb\nc\nd\nY\n']) {
      window.file = file
      window.conflicts()
    }
    expect(window.state.kind).toBe('drafted')
    expect(window.sent).toEqual([])
    expect(window.said).toEqual({ kind: 'keeps-changing' })
  })

  it('looks at what changed meanwhile only when it has its answer', () => {
    const window = typed().press()
    window.becomes('a\nB\nc\nX\ne\n', 'agent')
    expect(window.shown).toBe('a\nB\nc\nd\ne\n')
    window.waits = window.waits.filter(({ kind }) => kind !== 'look')
    window.do({ kind: 'answered', id: 'p/1', answer: { kind: 'saved', version: 'v:1' } })
    expect(window.shown).toBe('a\nB\nc\nX\ne\n')
    expect(window.state.notes.others).toEqual([others('agent', [line(3)])])
  })

  it.each(['refused', 'unavailable'] as const)('says why it was %s, and keeps the draft', kind => {
    const window = typed().press().answer({ kind, reason: '没有写的权限' })
    expect(window.state.kind).toBe('drafted')
    expect(window.said).toEqual({ kind, reason: '没有写的权限' })
    expect(window.type(FILE).said).toBeNull()
  })

  it('says so when the file cannot be read to merge with', () => {
    const window = typed().press()
    window.isSlow = true
    window.conflicts()
    window.do({ kind: 'looked', ticket: 1, answer: { kind: 'unreadable', reason: '断了' } })
    expect(window.state.kind).toBe('drafted')
    expect(window.said).toEqual({ kind: 'not-read', reason: '断了' })
  })
})

describe('a save nobody heard of again', () => {
  const unsure = () => opened().type('a\nB\nc\nd\ne\n').press().answer({ kind: 'unknown' })

  it('is asked about before anything else is sent', () => {
    const window = unsure()
    expect(window.state.kind).toBe('unsure')
    expect(window.waits).toEqual([{ kind: 'ask', id: 'p/1', times: 0 }])
    window.outcome({ kind: 'no-word' })
    expect(window.waits).toEqual([{ kind: 'ask', id: 'p/1', times: 1 }])
    expect(window.press().sent).toEqual([])
  })

  it('is asked about again at once when the person presses save', () => {
    const window = unsure().outcome({ kind: 'no-word' })
    window.waits = []
    expect(window.press().waits).toEqual([{ kind: 'ask', id: 'p/1', times: 0 }])
  })

  it('was saved', () => {
    const window = unsure().type('a\nB\nc\nd\nE\n')
    window.outcome({ kind: 'saved', version: 'v:1' })
    expect(window.state.kind).toBe('drafted')
    expect(ownLines(window.state)).toEqual([line(4)])
  })

  it('goes on like any other when it met another version', () => {
    const window = unsure()
    window.file = 'a\nb\nc\nX\ne\n'
    expect(
      window.outcome({ kind: 'conflict', version: version(window.file).version }).sent,
    ).toMatchObject([{ id: 'p/2', content: 'a\nB\nc\nX\ne\n' }])
  })

  it('was not saved when it never came, and is not sent again unasked', () => {
    const window = unsure()
    window.file = 'a\nb\nc\nX\ne\n'
    window.outcome({ kind: 'never-arrived' })
    expect(window.state.kind).toBe('drafted')
    expect(window.shown).toBe('a\nB\nc\nX\ne\n')
    expect(window.sent).toEqual([])
    expect(window.said).toEqual({ kind: 'not-there' })
    expect(window.press().saves().said).toEqual({ kind: 'saved', withOthers: true })
  })

  it('is sent again when the person pressed save meanwhile', () => {
    const window = unsure().do({ kind: 'press', press: 'q', mostWrites: 3 })
    window.waits = window.waits.slice(0, 1)
    expect(window.outcome({ kind: 'never-arrived' }).sent).toMatchObject([{ id: 'q/1' }])
    expect(window.said).toBeNull()
  })

  it('was saved when the file says all of it, though the source knows no more', () => {
    const window = unsure()
    window.file = 'a\nB\nc\nd\ne\n'
    expect(window.outcome({ kind: 'forgotten' }).state.kind).toBe('clean')
    expect(window.said).toEqual({ kind: 'saved', withOthers: false })
  })

  it('was not saved when the file has nothing of it and the source knows no more', () => {
    expect(unsure().outcome({ kind: 'forgotten' })).toMatchObject({
      said: { kind: 'not-there' },
      state: { kind: 'drafted' },
    })
    const window = unsure()
    window.file = 'a\nb\nc\nX\ne\n'
    expect(window.outcome({ kind: 'forgotten' }).said).toEqual({ kind: 'not-there' })
  })

  it('is not said to be missing when all of it is there, and the draft is what was typed since', () => {
    const window = new DraftWindow('1\n2\n3\n4\n5\n').type('A\n2\n3\n4\n5\n').press()
    window.answer({ kind: 'unknown' }).type('A\n2\n3\n4\nmine\n')
    window.file = 'A\n2\nX\n4\n5\n'
    window.outcome({ kind: 'forgotten' })
    expect([window.shown, window.said]).toEqual(['A\n2\nX\n4\nmine\n', null])
  })

  it('counts as saved where the file has its lines, when the source knows no more', () => {
    const window = opened().type('A\nb\nc\nd\nE\n').press().answer({ kind: 'unknown' })
    window.type('AA\nb\nc\nd\nE\n')
    window.file = 'A\nb\nc\nd\nX\n'
    window.outcome({ kind: 'forgotten' })
    expect(window.shown).toBe('AA\nb\nc\nd\nE\n')
    expect(window.overlaps).toMatchObject([{ was: 'e\n', draft: line(4) }])
  })
})

describe('a save that came upon what an earlier one, stopped midway, had left', () => {
  const leftover = { id: 'left-1' }
  const saved = (more: object = {}) =>
    opened()
      .type('a\nB\nc\nd\ne\n')
      .press()
      .answer({ kind: 'saved', version: 'v:a\nB\nc\nd\ne\n', leftover, ...more })

  it('is saved all the same, and says that it is kept until the next save', () => {
    const window = saved()
    expect(window.state.kind).toBe('clean')
    expect(window.said).toEqual({ kind: 'saved', withOthers: false })
    expect(window.state.notes.leftovers).toEqual([leftover])
    window.type('A\nB\nc\nd\ne\n')
    expect(window.state.notes.leftovers).toEqual([leftover])
    window.press().saves()
    expect(window.state.notes.leftovers).toEqual([])
  })

  it('still says so once what another wrote at that moment was brought in by a second write', () => {
    const window = saved({ aside: { id: 'kept-1' } })
      .readAside('a\nb\nc\nX\ne\n')
      .saves()
    expect(window.said).toEqual({ kind: 'saved', withOthers: true })
    expect(window.state.notes.leftovers).toEqual([leftover])
  })

  it('says as much of what was written into the new content before it was taken back', () => {
    const window = opened().type('a\nB\nc\nd\ne\n').press()
    window.file = 'a\nb\nc\nd\nE\n'
    window.answer({ kind: 'conflict', version: 'v:a\nb\nc\nd\nE\n', aside: { id: 'kept-1' } })
    const met = { id: 'kept-1', isMet: true }
    expect(window.state.notes.leftovers).toEqual([met])
    expect(window.shown).toBe('a\nB\nc\nd\nE\n')
    window.saves()
    expect(window.state.notes.leftovers).toEqual([met])
    window.type('A\nB\nc\nd\nE\n').press().saves()
    expect(window.state.notes.leftovers).toEqual([])
  })
})

it('does not say that a saved line was taken out when others changed many lines around it', () => {
  const text = (line: (at: number) => string) =>
    Array.from({ length: 3_000 }, (_, at) => `${line(at)}\n`).join('')
  const mine = (at: number) => (at === 702 ? 'MINE' : `${at}`)
  const window = new DraftWindow(text(String)).type(text(mine)).press().saves()
  window.becomes(`first\n${text(at => (at % 10 === 0 ? `x${at}` : mine(at)))}`, 'agent')
  expect(window.state.notes.lost).toEqual([])
})

it('says where each of them is when more than one was put aside within one save', () => {
  const window = opened().type('a\nB\nc\nd\ne\n').press()
  window.file = 'a\nb\nc\nd\nE\n'
  window.answer({ kind: 'conflict', version: 'v:a\nb\nc\nd\nE\n', aside: { id: 'kept-1' } })
  window.file = 'a\nb\nc\nd\nEE\n'
  window.answer({ kind: 'conflict', version: 'v:a\nb\nc\nd\nEE\n', aside: { id: 'kept-2' } })
  const [one, two] = [
    { id: 'kept-1', isMet: true },
    { id: 'kept-2', isMet: true },
  ]
  expect(window.state.notes.leftovers).toEqual([one, two])
  const version = 'v:a\nB\nc\nd\nEE\n'
  window.answer({ kind: 'saved', version, leftover: { id: 'left-1' } })
  expect(window.state.notes.leftovers).toEqual([one, two, { id: 'left-1' }])
  const unsure = opened().type('a\nB\nc\nd\ne\n').press().answer({ kind: 'unknown' })
  const [aside, leftover] = [{ id: 'kept-1' }, { id: 'left-1' }]
  unsure.outcome({ kind: 'forgotten', aside, leftover })
  expect(unsure.state.notes.leftovers).toEqual([one, leftover])
})

it('a save of which nobody knows the end says where that is which another wrote meanwhile', () => {
  const window = opened().type('a\nB\nc\nd\ne\n').press().answer({ kind: 'unknown' })
  window.file = 'a\nB\nc\nd\ne\n'
  window.outcome({ kind: 'forgotten', aside: { id: 'kept-1' } })
  expect(window.state.kind).toBe('clean')
  expect(window.state.notes.leftovers).toEqual([{ id: 'kept-1', isMet: true }])
})

describe('what was told of a save is over once the person presses again', () => {
  const taken = () => {
    const window = opened().type('a\nB\nc\nd\ne\n').press().saves()
    window.becomes('a\nb\nc\nd\ne\n', 'agent')
    expect(window.state.notes.lost).toMatchObject([{ mine: 'B\n' }])
    return window
  }

  it('also where they have to choose before it is saved', () => {
    const window = taken().type('a\nb\nc\nd\nmine\n').becomes('a\nb\nc\nd\ntheirs\n', 'agent')
    expect(window.state.kind).toBe('overlapping')
    window.press()
    expect(window.state.notes.lost).toEqual([])
    window.choose('draft').saves()
    expect(window.said).toEqual({ kind: 'saved', withOthers: false })
    expect(window.state.notes.lost).toEqual([])
  })

  it('and what another wrote into an earlier save is not told as of the one nobody knows the end of', () => {
    const window = opened().type('a\nB\nc\nd\ne\n').press()
    window.file = 'a\nb\nc\nd\nE\n'
    window.answer({ kind: 'conflict', version: 'v:a\nb\nc\nd\nE\n', aside: { id: 'kept-1' } })
    window.saves()
    expect(window.state.notes.leftovers).toEqual([{ id: 'kept-1', isMet: true }])
    window.type('A\nB\nc\nd\nE\n').press().answer({ kind: 'unknown' })
    window.outcome({ kind: 'saved', version: 'v:A\nB\nc\nd\nE\n' })
    expect(window.state.kind).toBe('clean')
    expect(window.state.notes.leftovers).toEqual([])
  })
})

it('says what an earlier change had left when a save of which nobody knows the end is found there', () => {
  const window = opened().type('a\nB\nc\nd\ne\n').press().answer({ kind: 'unknown' })
  window.file = 'a\nB\nc\nd\ne\n'
  const [aside, leftover] = [{ id: 'kept-1' }, { id: 'left-1' }]
  window.outcome({ kind: 'forgotten', aside, leftover })
  expect(window.state.kind).toBe('clean')
  expect(window.state.notes.leftovers).toEqual([{ ...aside, isMet: true }, leftover])
})

it('goes on saying where that is which another wrote while the person chooses between other lines', () => {
  const window = opened()
    .type('a\nB\nc\nd\ne\n')
    .press()
    .answer({ kind: 'saved', version: 'v:a\nB\nc\nd\ne\n', aside: { id: 'kept-1' } })
    .readAside('a\nX\nc\nd\ne\n')
  expect(window.said).toMatchObject({ kind: 'set-aside' })
  window.type('a\nB\nc\nd\nmine\n').becomes('a\nB\nc\nd\ntheirs\n', 'agent').choose('draft')
  expect(window.said).toMatchObject({ kind: 'set-aside' })
})

it('goes on saying which lines of a save were taken out when that came up after the person had pressed again', () => {
  const window = opened()
    .type('a\nB\nc\nd\ne\n')
    .press()
    .answer({ kind: 'saved', version: 'v:a\nB\nc\nd\ne\n', aside: { id: 'kept-1' } })
    .readAside('a\nb\nc\nX\ne\n')
    .answer({ kind: 'unknown' })
    .press()
  window.file = 'a\nb\nc\nd\ne\n'
  window.outcome({ kind: 'never-arrived' })
  expect(window.state.notes.lost).toMatchObject([{ mine: 'B\n' }])
  window.saves()
  expect(window.state.kind).toBe('clean')
  expect(window.state.notes.lost).toMatchObject([{ mine: 'B\n' }])
})

describe('a save that set aside what someone wrote at that moment', () => {
  const aside = { id: 'kept-1' }
  const saved = () =>
    opened()
      .type('a\nB\nc\nd\ne\n')
      .press()
      .answer({ kind: 'saved', version: 'v:a\nB\nc\nd\ne\n', aside })

  it('brings it into the file too, and only then says that both are there', () => {
    const window = saved()
    expect(window.said).toBeNull()
    window.readAside('a\nb\nc\nX\ne\n')
    expect(window.sent).toMatchObject([
      { id: 'p/2', content: 'a\nB\nc\nX\ne\n', expected: 'v:a\nB\nc\nd\ne\n' },
    ])
    expect(window.saves().said).toEqual({ kind: 'saved', withOthers: true })
    expect(window.state.notes.justSaved).toEqual({
      mine: [line(1)],
      others: [others(null, [line(3)])],
    })
  })

  it('says which lines and where it is kept, when both changed the same ones', () => {
    const window = saved().readAside('a\nX\nc\nd\ne\n')
    expect(window.sent).toEqual([])
    expect(window.shown).toBe('a\nB\nc\nd\ne\n')
    expect(window.said).toEqual({ kind: 'set-aside', aside, lines: [line(1)] })
  })

  it('says so as well when it cannot be read, and when no write is left', () => {
    expect(saved().readAside(null).said).toEqual({ kind: 'set-aside', aside, lines: [] })
    const window = opened()
      .type('a\nB\nc\nd\ne\n')
      .press(1)
      .answer({ kind: 'saved', version: 'v:1', aside })
      .readAside('a\nb\nc\nX\ne\n')
    expect(window.state.kind).toBe('drafted')
    expect(window.said).toEqual({ kind: 'set-aside', aside, lines: [line(3)] })
  })

  it('still says where it is kept when the file is gone or cannot be read', () => {
    for (const answer of [{ kind: 'gone' }, { kind: 'unreadable', reason: '断了' }] as const) {
      const window = saved().readAside('a\nX\nc\nd\ne\n')
      window.isSlow = true
      window.becomes('x')
      const [look] = window.waits
      if (look?.kind !== 'look') throw new Error('the file is not read')
      window.do({ kind: 'looked', ticket: look.ticket, answer })
      expect(window.said).toEqual({ kind: 'set-aside', aside, lines: [line(1)] })
    }
  })

  it('is told of the same when only the record of the source knows of the save, after a new start', () => {
    const window = opened().type('a\nB\nc\nd\ne\n').press().answer({ kind: 'unknown' })
    window.file = 'a\nB\nc\nd\ne\n'
    window
      .outcome({ kind: 'saved', version: version(window.file).version, aside })
      .readAside('a\nX\nc\nd\ne\n')
    expect(window.shown).toBe('a\nB\nc\nd\ne\n')
    expect(window.said).toEqual({ kind: 'set-aside', aside, lines: [line(1)] })
  })

  it('is not said to be there by a later save either, as long as it was not read or is not taken in', () => {
    const before = () =>
      apart().press().type('a\nB\nc\nX\nE\n').answer({ kind: 'saved', version: 'v:1', aside })
    for (const content of [null, 'a\nY\nc\nX\ne\n']) {
      const window = before().readAside(content)
      expect(window.said).toMatchObject({ kind: 'set-aside' })
      expect(window.press().saves().said).toEqual({ kind: 'saved', withOthers: false })
    }
  })

  it('is not told of when the source stopped before it was recorded: the file has only what was saved', () => {
    const window = opened().type('a\nB\nc\nd\ne\n').press().answer({ kind: 'unknown' })
    window.file = 'a\nB\nc\nd\ne\n'
    window.outcome({ kind: 'forgotten' })
    expect(window.state.kind).toBe('clean')
    expect(window.said).toEqual({ kind: 'saved', withOthers: false })
  })

  it('is not all there when others wrote over the lines of the person before it was in the file too', () => {
    const window = saved().readAside('a\nb\nc\nX\ne\n')
    window.file = 'a\nb\nc\nd\ne\n'
    window.conflicts().saves()
    expect(window.shown).toBe('a\nb\nc\nX\ne\n')
    expect(window.said).toBeNull()
    expect(window.state.notes.lost).toMatchObject([{ mine: 'B\n' }])
    expect(window.type('a\nb\nc\nX\nE\n').press().saves().state.notes.lost).toEqual([])
  })

  it('is told of when it was over what the person had saved a moment before, with the same press', () => {
    const window = saved().readAside('a\nb\nc\nX\ne\n')
    window.answer({ kind: 'saved', version: 'v:2', aside: { id: 'kept-2' } })
    window.readAside('a\nY\nc\nd\ne\n').saves()
    expect([window.shown, window.said]).toEqual(['a\nY\nc\nX\ne\n', null])
    expect(window.state.notes.lost).toMatchObject([{ mine: 'B\n', now: line(1), draft: line(1) }])
  })

  it('leaves all as the person has it where they chose it over what came next, and tells when that is changed', () => {
    const window = opened()
      .type('M\na\nb\nc\nd\ne\n')
      .press()
      .answer({ kind: 'saved', version: 'v:1', aside })
      .readAside('a\nX\nc\nd\ne\n')
    window.file = 'b\nc\nd\ne\n'
    window.conflicts().choose('draft').saves()
    expect(window.said).toMatchObject({ kind: 'saved' })
    window.becomes('a\nX\nc\nd\ne\n')
    expect(window.said).toBeNull()
    expect(window.state.notes.lost).toMatchObject([{ kind: 'over', mine: 'M\n' }])
  })

  it('is asked about again when the window was closed before it was read', () => {
    const stored = storedDraft(saved().state)
    expect(stored).toMatchObject({ read: { content: FILE }, sent: { id: 'p/1' } })
  })
})

describe('lines the person saved', () => {
  const saved = () => opened().type('a\nB\nc\nd\ne\n').press().saves()

  it('are told of when they are changed, and put back as a draft', () => {
    const window = saved().becomes('new\na\nX\nc\nd\ne\n', 'agent')
    const [lost] = window.state.notes.lost
    expect(lost).toMatchObject({ saved: line(1), mine: 'B\n', draft: line(2), by: 'agent' })
    window.do({ kind: 'put-back', id: lost?.id ?? -1 })
    expect(window.shown).toBe('new\na\nB\nc\nd\ne\n')
    expect(window.state).toMatchObject({ kind: 'drafted', notes: { lost: [] } })
  })

  it('are shown beside what the file says there now, not what the person types', () => {
    const window = saved().becomes('a\nX\nc\nd\ne\n', 'agent').type('n\na\nX!\nc\nd\ne\n')
    expect(window.state.notes.lost).toMatchObject([{ draft: line(2), now: line(1) }])
    window.becomes('m\na\nX\nc\nd\ne\n')
    expect(window.state.notes.lost).toMatchObject([{ now: line(2) }])
    expect(saved().becomes('a\nX\nc\nd\ne\n').becomes('a\nB\nc\nd\ne\n').state.notes.lost).toEqual(
      [],
    )
  })

  it('are put back alone when others changed the lines around them too', () => {
    const window = saved().becomes('A\nX\nC\nd\ne\n')
    const [lost] = window.state.notes.lost
    window.do({ kind: 'put-back', id: lost?.id ?? -1 })
    expect(window.shown).toBe('A\nB\nC\nd\ne\n')
  })

  it('are put back only where the person asked for it when others changed several', () => {
    const window = opened()
      .type('a\nB\nc\nD\ne\n')
      .press()
      .saves()
      .becomes('a\nX\nc\nD\ne\n', 'agent')
      .becomes('a\nX\nc\nY\ne\n', 'ann')
    const [first, second] = window.state.notes.lost
    expect([first?.mine, second?.mine]).toEqual(['B\n', 'D\n'])
    window.do({ kind: 'put-back', id: second?.id ?? -1 })
    expect(window.shown).toBe('a\nX\nc\nD\ne\n')
    expect(window.state.notes.lost).toMatchObject([{ id: first?.id }])
  })

  it('are not told of when others change something else', () => {
    expect(saved().becomes('new\na\nB\nc\nX\ne\n').state.notes.lost).toEqual([])
  })

  it('are told of no more after the next save, or when the person lets it be', () => {
    const changed = () => saved().becomes('a\nX\nc\nd\ne\n')
    expect(changed().type('a\nX\nc\nd\nE\n').press().saves().state.notes.lost).toEqual([])
    const window = changed().do({ kind: 'let-be' }).becomes('a\nY\nc\nd\ne\n')
    expect(window.state.notes.lost).toEqual([])
  })

  it('are an overlap, and nothing else, where the person has typed on', () => {
    const window = saved().type('a\nBB\nc\nd\ne\n').becomes('a\nX\nc\nd\ne\n')
    expect(window.overlaps).toHaveLength(1)
    expect(window.state.notes.lost).toEqual([])
  })
})

describe('lines the person saved to be gone', () => {
  const saved = () => opened().type('a\nb\nc\ne\n').press().saves()

  it('are told of when they are back, and taken out again as a draft', () => {
    const window = saved().becomes(`new\n${FILE}`, 'agent')
    expect(window.said).toBeNull()
    const [lost] = window.state.notes.lost
    const back = {
      saved: line(3, 0),
      kind: 'back',
      mine: '',
      draft: line(4),
      now: line(4),
      by: 'agent',
    }
    expect(lost).toMatchObject(back)
    window.do({ kind: 'put-back', id: lost?.id ?? -1 })
    expect(window.shown).toBe('new\na\nb\nc\ne\n')
    expect(window.state).toMatchObject({ kind: 'drafted', notes: { lost: [] } })
  })

  it('are told of beside others that stayed, and without what else came there', () => {
    const cut = () => opened().type('a\nD\ne\n').press().saves()
    const [lost, ...more] = cut().becomes('a\nb\nc\nD\ne\n').state.notes.lost
    expect([lost, more]).toMatchObject([{ kind: 'back', now: line(1, 2) }, []])
    const among = cut().becomes('a\nb\nnew\nD\ne\n')
    expect(among.state.notes.lost).toMatchObject([{ kind: 'back', now: line(1) }])
    expect(cut().becomes(FILE).state.notes.lost).toMatchObject([{ mine: 'D\n', now: line(1, 3) }])
  })

  it('leave what the person types beside them when they are taken out again', () => {
    const window = saved().becomes(FILE, 'agent').type('a\nb\nc\nd\nmine\ne\n')
    window.do({ kind: 'put-back', id: window.state.notes.lost[0]?.id ?? -1 })
    expect(window.shown).toBe('a\nb\nc\nmine\ne\n')
  })

  it('are not told of when something else came there, or the same elsewhere, or an empty line', () => {
    for (const file of ['a\nb\nc\nnew\ne\n', 'd\na\nb\nc\ne\n', 'a\nb\nC\ne\n']) {
      const window = saved().becomes(file)
      expect(window.state.notes.lost).toEqual([])
      expect(window.said).toEqual({ kind: 'saved', withOthers: false })
    }
    const spaced = new DraftWindow('a\n\nb\nc\n').type('a\nc\n').press().saves()
    expect(spaced.becomes('a\n\nnew\nc\n').state.notes.lost).toEqual([])
    const blank = new DraftWindow('a\n\nc\n').type('a\nc\n').press().saves()
    expect(blank.becomes('a\n\nc\n').state.notes.lost).toHaveLength(1)
  })

  it('are told of however the file came there, and no more once they are gone again or let be', () => {
    const later = saved().becomes('a\nb\nc\nnew\ne\n').becomes('a\nb\nc\nd\nnew\ne\n')
    expect(later.state.notes.lost).toMatchObject([{ kind: 'back', now: line(3) }])
    expect(later.becomes('a\nb\nc\nnew\ne\n').state.notes.lost).toEqual([])
    const letBe = saved().do({ kind: 'let-be' }).becomes(FILE)
    expect(letBe.state.notes.lost).toEqual([])
    expect(saved().type('a\nb\nc\nE\n').press().saves().becomes('a\nb\nc\nd\nE\n').said).toEqual({
      kind: 'saved',
      withOthers: false,
    })
  })
})

describe('a file that is not there any more', () => {
  it('leaves the draft, and is as before once it is back', () => {
    const window = opened().type('a\nB\nc\nd\ne\n')
    window.isSlow = true
    window.becomes('').do({ kind: 'looked', ticket: 1, answer: { kind: 'gone' } })
    expect(window.state).toMatchObject({ kind: 'drafted', isGone: true, draft: 'a\nB\nc\nd\ne\n' })
    window.waits = []
    window.isSlow = false
    expect(window.becomes('a\nb\nc\nX\ne\n').state.isGone).toBe(false)
    expect(window.shown).toBe('a\nB\nc\nX\ne\n')
  })
})

describe('how a draft is kept', () => {
  const reason = '没有写这个工作区的权限'
  const never = () => Promise.reject(new Error('not asked for here'))
  const facts = (access: SourceAccess) => () => ({
    name: 'a.md',
    origin: 'docs/a.md',
    bytes: 1,
    version: 'v:1',
    scriptsOpen: 'reading' as const,
    access,
  })
  const writable = facts({
    kind: 'writable',
    newSave: () => '',
    save: never,
    outcomeOf: never,
    readAside: never,
  })
  const locked = facts({ kind: 'read-only', reason })
  const saveElsewhere = never
  const draft = opened().type('a\n').state

  it.each([
    ['nothing without a draft', opened().state, { facts: writable }, null],
    ['saved where it can be', draft, { facts: writable, saveElsewhere }, 'save'],
    ['saved elsewhere where it cannot', draft, { facts: locked, saveElsewhere }, 'elsewhere'],
    ['taken away when there is no elsewhere', draft, { facts: locked }, 'copy'],
    [
      'saved elsewhere when the file is gone',
      { ...draft, isGone: true },
      { facts: writable, saveElsewhere },
      'elsewhere',
    ],
  ])('%s', (_how, state, source, way) => {
    expect(wayToKeep(state, source)).toBe(way)
  })
})

describe('an answer nothing waits for any more', () => {
  it('changes nothing', () => {
    const { state } = opened().type('a\nB\nc\nd\ne\n').press().saves()
    const window = opened()
    window.state = state
    window.do({ kind: 'answered', id: 'p/1', answer: { kind: 'conflict', version: 'v:x' } })
    window.do({ kind: 'outcome', id: 'p/1', outcome: { kind: 'forgotten' } })
    window.do({ kind: 'looked', ticket: 9, answer: { kind: 'gone' } })
    window.do({ kind: 'merged', ticket: 9, answer: mergeByLines({ base: '', draft: '', now: '' }) })
    window.do({ kind: 'aside-read', ticket: 9, content: 'x' })
    window.do({ kind: 'put-back', id: 9 })
    expect(window.state).toBe(state)
  })

  const looksForTheSave = () => {
    const window = opened().type('a\nB\nc\nd\ne\n').press().answer({ kind: 'unknown' })
    window.isSlow = true
    window.file = 'a\nb\nc\nX\ne\n'
    return window.outcome({ kind: 'forgotten' })
  }
  const gone = { kind: 'gone' } as const

  it.each<[string, DraftWindow, DraftEvent]>([
    [
      'what the file says',
      Object.assign(opened(), { isSlow: true }).becomes('x').becomes('y'),
      { kind: 'looked', ticket: 1, answer: gone },
    ],
    [
      'what the file says after a save nobody heard of',
      looksForTheSave(),
      { kind: 'looked', ticket: 9, answer: gone },
    ],
    [
      'whether the save is in the file',
      looksForTheSave().goOn(),
      { kind: 'merged', ticket: 9, answer: mergeByLines({ base: '', draft: '', now: '' }) },
    ],
    [
      'what was set aside',
      opened()
        .type('B\n')
        .press()
        .answer({ kind: 'saved', version: 'v:1', aside: { id: 'kept-1' } }),
      { kind: 'aside-read', ticket: 9, content: 'x' },
    ],
    [
      'the save that was sent',
      opened().type('B\n').press(),
      { kind: 'answered', id: 'o/1', answer: { kind: 'saved', version: 'v:x' } },
    ],
    [
      'the save that was asked about',
      opened().type('B\n').press().answer({ kind: 'unknown' }),
      { kind: 'outcome', id: 'o/1', outcome: { kind: 'never-arrived' } },
    ],
  ])('is not taken for the one that is waited for: %s', (_what, window, late) => {
    const { state } = window
    expect(window.do(late).state).toBe(state)
  })
})

describe('a draft that is kept while nobody has the file open', () => {
  const reopen = (window: DraftWindow, file: string) => {
    const step = reopened(structuredClone(storedDraft(window.state)), true)
    if (step === null) throw new Error('it is not read')
    const next = new DraftWindow('')
    next.file = file
    return next.follow(step)
  }

  it('is not there without a draft', () => {
    expect(storedDraft(opened().state)).toBeNull()
  })

  it('catches up with the file when it is opened again', () => {
    const window = reopen(opened().type('a\nB\nc\nd\ne\n'), 'a\nb\nc\nX\ne\n')
    expect(window.shown).toBe('a\nB\nc\nX\ne\n')
  })

  it('has its overlaps again, and does not save by itself', () => {
    const window = reopen(clashing().press(), 'a\nX\nc\nd\ne\n')
    expect(window.overlaps).toHaveLength(1)
    expect(window.choose('draft').sent).toEqual([])
  })

  it('still knows what others changed in it, and what the person did not take of that', () => {
    const saidAfter = (window: DraftWindow, file: string) =>
      reopen(window, file).press().saves().said
    expect(saidAfter(apart(), 'a\nb\nc\nX\ne\n')).toEqual({ kind: 'saved', withOthers: true })
    expect(saidAfter(clashing().choose('draft'), 'a\nX\nc\nY\ne\n')).toEqual({
      kind: 'saved',
      withOthers: false,
    })
  })

  it('asks first about a save that was under way', () => {
    const window = reopen(opened().type('a\nB\nc\nd\ne\n').press(), 'a\nB\nc\nd\ne\n')
    expect(window.waits).toEqual([{ kind: 'ask', id: 'p/1', times: 0 }])
    window.outcome({ kind: 'saved', version: 'v:a\nB\nc\nd\ne\n' })
    expect(window.state.kind).toBe('clean')
  })

  it.each([
    ['nothing', null],
    ['another format', { ...storedDraft(clashing().state), format: 9 }],
    ['a broken one', { ...storedDraft(clashing().state), overlaps: { kind: 'lines', places: [] } }],
  ])('is not read from %s', (_what, stored) => {
    expect(reopened(stored, true)).toBeNull()
  })
})
