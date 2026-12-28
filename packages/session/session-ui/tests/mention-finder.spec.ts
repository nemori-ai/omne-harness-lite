import { describe, expect, it } from 'vitest'
import { MentionFinder, type MentionKey } from '../src/model/mention-finder.ts'
import {
  groupOf,
  whyHere,
  type AtHand,
  type MentionQuery,
  type Thing,
} from '../src/model/mention-list.ts'
import type { MentionsAnswer } from '../src/model/session-driver.ts'
import { wordsOf } from '../src/model/words.ts'

const thing = (name: string, over: Partial<Thing> = {}): Thing => ({
  source: 'workspace',
  identity: `at:${name}`,
  version: null,
  shown: `@${name}`,
  name,
  kind: 'file',
  icon: 'file',
  directory: 'src',
  workspace: null,
  match: 'name-start',
  why: null,
  opens: false,
  ignored: false,
  link: false,
  ...over,
})
const DOCS = thing('docs', { kind: 'directory', opens: true })

type Body = Extract<MentionsAnswer, { outcome: 'succeeded' }>['body']
type Found = Extract<Body['sources'][number]['answer'], { kind: 'found' }>
const found = (things: readonly Thing[], over: Partial<Found> = {}): Found => ({
  kind: 'found',
  things,
  unattached: [],
  missing: [],
  end: { kind: 'all' },
  ...over,
})
const answered = (...answers: readonly Body['sources'][number]['answer'][]): MentionsAnswer => ({
  outcome: 'succeeded',
  body: {
    sources: answers.map((answer, at) => ({
      source: `source-${String(at)}`,
      title: at === 0 ? '工作区' : '便签',
      icon: 'folder',
      answer,
    })),
  },
})
const OUTSIDE = {
  thing: thing('docs-site', { identity: 'at:site', kind: 'workspace' }),
  attach: { workspace: 'ws_2', instance: 'in_2' },
  holds: null,
}

const settle = () => new Promise(resolve => setTimeout(resolve))

/** One field as the person types in it: every request waits for the case to answer it. */
function writing({
  recent = [] as readonly AtHand[],
  attaches = true as boolean | Promise<boolean>,
  version = 'sha256:9',
} = {}) {
  const asked: Omit<MentionQuery, 'tenant' | 'session'>[] = []
  const waiting: ((answer: MentionsAnswer) => void)[] = []
  const done: unknown[] = []
  let text = ''
  const finder = new MentionFinder(
    {
      find: query => {
        asked.push(query)
        return new Promise(resolve => waiting.push(resolve))
      },
      locate: async () => ({ outcome: 'succeeded', body: { thing: thing('any', { version }) } }),
      recent: () => recent,
      used: () => [{ workspace: 'ws_1', instance: 'in_1' }],
      attach: async (target, name) => {
        done.push(['attach', target.workspace, name])
        return attaches
      },
    },
    {
      point: (from, was, { shown, within }) => done.push(['point', from, was, shown, within]),
      rewrite: (from, to, words) => {
        text = text.slice(0, from) + words + text.slice(to)
        finder.input(wordsOf(text), from + words.length, false)
      },
      version: ({ identity }, given) => done.push(['version', identity, given]),
    },
  )
  const type = (next: string) => {
    text = next
    finder.input(wordsOf(next), next.length, true)
  }
  return {
    finder,
    asked,
    done,
    type,
    text: () => text,
    left: () => waiting.length,
    isWaiting: () => waiting.length > 0,
    answer: async (given: MentionsAnswer) => {
      waiting.shift()?.(given)
      await settle()
    },
    names: () => finder.read()?.options.map(option => option.thing.name),
    note: () => finder.read()?.note,
    selected: () =>
      finder.read()?.options.find(({ id }) => id === finder.read()?.selected)?.thing.name,
  }
}

const opened = async (things: readonly Thing[] = [thing('cart.ts'), thing('coupon.ts')]) => {
  const w = writing()
  w.type('看 @c')
  await w.answer(answered(found(things)))
  return w
}

describe('what is found', () => {
  it('asks at every letter, with one name for the whole opening, and takes only the latest answer', async () => {
    const w = writing({ recent: [{ source: 'workspace', identity: 'at:x', why: 'open' }] })
    w.type('@')
    w.type('@c')
    expect(w.asked.map(({ words }) => words)).toEqual(['', 'c'])
    expect(w.asked[0]?.opening).toBe(w.asked[1]?.opening)
    expect(w.asked[1]).toMatchObject({
      recent: [{ identity: 'at:x', why: 'open' }],
      used: [{ workspace: 'ws_1', instance: 'in_1' }],
    })
    await w.answer(answered(found([thing('late.ts')])))
    expect(w.names()).toEqual([])
    await w.answer(answered(found([thing('cart.ts')])))
    expect(w.names()).toEqual(['cart.ts'])
  })

  it('stands in groups with nothing typed, each row saying why it is at hand', async () => {
    const w = writing()
    w.type('@')
    const at = (name: string, why: Thing['why']) => thing(name, { why, match: null })
    await w.answer(
      answered(
        found([
          at('shop', null),
          at('old.ts', 'pointed'),
          at('coupon.ts', 'changed'),
          at('cart.ts', 'open'),
        ]),
      ),
    )
    const options = w.finder.read()?.options ?? []
    expect(options.map(each => [groupOf(each), each.thing.name, whyHere(each)])).toEqual([
      ['眼前的', 'cart.ts', '正开着'],
      ['眼前的', 'coupon.ts', 'agent 刚改的'],
      ['最近指过', 'old.ts', null],
      ['挂着的工作区', 'shop', null],
    ])
  })

  it('is one list once something is typed: the best match first, then the latest', async () => {
    const w = writing({
      recent: [
        { source: 'workspace', identity: 'at:c2.ts', why: 'pointed' },
        { source: 'workspace', identity: 'at:c1.ts', why: 'pointed' },
      ],
    })
    w.type('@c')
    await w.answer(
      answered(
        found([thing('p.ts', { match: 'path' }), thing('c0.ts'), thing('c1.ts')]),
        found([thing('ac.ts', { match: 'name' }), thing('c2.ts')]),
      ),
    )
    expect(w.names()).toEqual(['c2.ts', 'c1.ts', 'c0.ts', 'ac.ts', 'p.ts'])
    expect(w.finder.read()?.options.map(groupOf)).toEqual([null, null, null, null, null])
  })

  it('puts what a late source finds after the rest, and leaves the row the person moved to', async () => {
    const w = writing()
    w.type('@c')
    await w.answer(
      answered(found([thing('c1.ts'), thing('c2.ts')]), { kind: 'unavailable', why: 'late' }),
    )
    expect(w.asked[1]?.from).toEqual([{ source: 'source-1', after: null }])
    w.finder.key('down')
    await w.answer(answered(found([]), found([thing('c0.ts')])))
    expect([w.names(), w.selected()]).toEqual([['c1.ts', 'c2.ts', 'c0.ts'], 'c2.ts'])
  })

  it('goes on past the last row, and a row that comes again stands once', async () => {
    const w = writing()
    w.type('@c')
    await w.answer(
      answered(found([thing('c1.ts')], { end: { kind: 'more', after: 'p1', stopped: 'time' } })),
    )
    expect(w.note()).toBe('还有更多，往下走接着找')
    w.finder.key('down')
    expect(w.asked[1]?.from).toEqual([{ source: 'source-0', after: 'p1' }])
    await w.answer(answered(found([thing('c1.ts'), thing('c3.ts')])))
    expect([w.names(), w.note()]).toEqual([['c1.ts', 'c3.ts'], null])
  })

  it('goes on by itself afresh at every letter, and down goes on where nothing is found yet', async () => {
    const w = writing()
    const more = answered(found([], { end: { kind: 'more', after: 'p', stopped: 'time' } }))
    const rounds = async (words: string) => {
      const before = w.asked.length
      w.type(words)
      for (let round = 0; round < 9; round += 1) await w.answer(more)
      return w.asked.length - before
    }
    expect([await rounds('@c'), await rounds('@ca')]).toEqual([5, 5])
    expect(w.note()).toBe('还有更多，往下走接着找')
    expect(w.finder.key('down')).toBe(true)
    expect(w.asked).toHaveLength(11)
    await w.answer(answered(found([thing('cart.ts')])))
    expect(w.names()).toEqual(['cart.ts'])
  })

  it('asks a slow source on its own until it answers, however often it takes, or until the person stops', async () => {
    const w = writing()
    const late = { kind: 'unavailable', why: 'late' } as const
    w.type('@c')
    await w.answer(
      answered(
        found([thing('c1.ts')], { end: { kind: 'more', after: 'p1', stopped: 'page' } }),
        late,
      ),
    )
    for (let round = 0; round < 8; round += 1)
      await w.answer({
        outcome: 'succeeded',
        body: { sources: [{ source: 'source-1', title: '便签', icon: 'note', answer: late }] },
      })
    expect(w.asked).toHaveLength(10)
    expect(w.asked.at(-1)?.from).toEqual([{ source: 'source-1', after: null }])
    expect(w.note()).toBe('还有更多，往下走接着找；便签还没答上来')
    w.finder.key('down')
    expect(w.asked.at(-1)?.from).toEqual([{ source: 'source-0', after: 'p1' }])
    await w.answer({
      outcome: 'succeeded',
      body: {
        sources: [
          { source: 'source-1', title: '便签', icon: 'note', answer: found([thing('c9.ts')]) },
        ],
      },
    })
    expect(w.names()).toEqual(['c1.ts', 'c9.ts'])
    await w.answer(answered(found([thing('c2.ts')])))
    expect([w.names(), w.note()]).toEqual([['c1.ts', 'c9.ts', 'c2.ts'], null])
    const stopped = writing()
    stopped.type('@c')
    await stopped.answer(answered(late))
    stopped.finder.key('escape')
    await stopped.answer(answered(late))
    expect(stopped.asked).toHaveLength(2)
  })

  it('names the place that could not be looked through, and why; it is not said that nothing was found', async () => {
    const w = writing()
    w.type('@c')
    await w.answer(answered(found([], { missing: [{ name: 'shop', reason: '目录不在了' }] })))
    expect(w.note()).toBe('「shop」搜不了：目录不在了')
    w.type('@')
    await w.answer(answered(found([thing('a')]), { kind: 'unavailable', why: 'failed' }))
    expect([w.names(), w.note()]).toEqual([['a'], '便签现在取不到'])
  })
})

describe('the keys', () => {
  it('up and down go round, and Enter points at the row, whose version is asked for after', async () => {
    const w = await opened()
    w.finder.key('up')
    expect(w.selected()).toBe('coupon.ts')
    w.finder.key('down')
    expect(w.selected()).toBe('cart.ts')
    expect(w.finder.key('enter')).toBe(true)
    await settle()
    expect(w.done).toEqual([
      ['point', 2, '@c', '@cart.ts', null],
      ['version', 'at:cart.ts', 'sha256:9'],
    ])
    expect(w.finder.read()).toBeNull()
  })

  it('Enter while it is still looking does nothing at all, and has to be pressed again once something is found', async () => {
    const w = writing()
    w.type('@c')
    expect(w.finder.key('enter')).toBe(true)
    await w.answer(answered(found([thing('cart.ts')])))
    expect(w.done).toEqual([])
    w.finder.key('enter')
    expect(w.done).toHaveLength(1)
  })

  it('Enter is left to send only once every source has said there is nothing', async () => {
    const nothing = writing()
    nothing.type('@小王')
    await nothing.answer(answered(found([]), found([])))
    expect([nothing.note(), nothing.finder.key('enter')]).toEqual(['没有找到', false])
    const failed = writing()
    failed.type('@小王')
    await failed.answer(answered(found([]), { kind: 'unavailable', why: 'failed' }))
    expect(failed.finder.key('enter')).toBe(true)
    const away = writing()
    away.type('@小王')
    await away.answer({ outcome: 'unavailable' })
    expect([away.note(), away.finder.key('enter')]).toEqual(['现在找不了能指的东西', true])
  })

  it('Escape puts it away for this one, however much is typed after; another one opens it', async () => {
    const w = await opened()
    expect(w.finder.key('escape')).toBe(true)
    w.type('看 @ca')
    expect(w.finder.read()).toBeNull()
    expect(w.finder.key('enter')).toBe(false)
    w.type('再看 @ca')
    expect(w.finder.read()).toBeNull()
    w.type('再看 @ca @')
    expect(w.finder.read()).not.toBeNull()
  })

  it('Tab goes into a directory, as a slash does after its whole name, and Backspace comes out again', async () => {
    const w = await opened([DOCS, thing('cart.ts')])
    expect(w.finder.key('tab')).toBe(true)
    expect(w.text()).toBe('看 @docs/')
    expect(w.asked.at(-1)).toMatchObject({
      words: '',
      within: { source: 'workspace', identity: 'at:docs' },
    })
    await w.answer(answered(found([thing('api', { opens: true })])))
    w.type('看 @docs/ap')
    expect(w.asked.at(-1)).toMatchObject({ words: 'ap', within: { identity: 'at:docs' } })
    expect(w.finder.key('slash')).toBe(false)
    expect(w.finder.key('backspace')).toBe(false)
    w.type('看 @docs/api')
    await w.answer(answered(found([])))
    await w.answer(answered(found([thing('api', { opens: true })])))
    expect(w.finder.key('slash')).toBe(true)
    expect(w.text()).toBe('看 @docs/api/')
    expect(w.finder.key('backspace')).toBe(true)
    expect(w.text()).toBe('看 @docs/')
    expect(w.asked.at(-1)).toMatchObject({ within: { identity: 'at:docs' } })
    w.finder.key('backspace')
    expect(w.text()).toBe('看 @')
    expect(w.asked.at(-1)).not.toHaveProperty('within')
  })

  it('Tab points at what is no directory, and Enter at a directory itself', async () => {
    const w = await opened([thing('cart.ts')])
    w.finder.key('tab')
    expect(w.done[0]).toEqual(['point', 2, '@c', '@cart.ts', null])
    const other = await opened([DOCS])
    other.finder.key('enter')
    await settle()
    expect(other.done).toEqual([['point', 2, '@c', '@docs', null]])
  })

  it('takes none while an input method composes, and looks once it is done', async () => {
    const w = await opened()
    w.finder.composing(true)
    w.type('看 @czhe')
    for (const key of ['enter', 'down', 'tab', 'escape', 'backspace'] satisfies MentionKey[])
      expect(w.finder.key(key)).toBe(false)
    expect(w.asked).toHaveLength(1)
    w.type('看 @c折')
    w.finder.composing(false)
    expect(w.asked.at(-1)?.words).toBe('c折')
  })
})

describe('when it opens and goes', () => {
  it('does not open for words that come back or for a caret that passes by', () => {
    const w = writing()
    w.finder.input(wordsOf('看 @cart'), 7, false)
    expect(w.asked).toEqual([])
  })

  it('goes on over a space only while something answers the words', async () => {
    const w = await opened([thing('cart.ts', { directory: 'src/shop' })])
    w.type('看 @c shop')
    expect(w.names()).toEqual(['cart.ts'])
    await w.answer(answered(found([])))
    expect(w.finder.read()).toBeNull()
  })
})

describe('what comes late', () => {
  const attaching = async () => {
    let answerWith: (isAttached: boolean) => void = () => undefined
    const w = writing({ attaches: new Promise(resolve => (answerWith = resolve)) })
    w.type('看 @doc')
    await w.answer(answered(found([], { unattached: [OUTSIDE] })))
    w.finder.key('down')
    w.finder.key('enter')
    const attached = async () => {
      answerWith(true)
      await settle()
    }
    return { ...w, attached, points: () => w.done.slice(1) }
  }

  it('is taken back by Escape: nothing is pointed at once the workspace is attached', async () => {
    const w = await attaching()
    expect(w.finder.key('escape')).toBe(true)
    await w.attached()
    expect(w.points()).toEqual([])
  })

  it('is taken back by sending what is written, and does not go into what is written next', async () => {
    const w = await attaching()
    w.finder.input(wordsOf(''), 0, false)
    expect(w.finder.read()).toBeNull()
    w.type('下一句')
    await w.attached()
    expect(w.points()).toEqual([])
  })

  it.each([
    ['its name typed on', '看 @docs-si', 2, '@docs-si'],
    ['words written after it', '看 @doc，讲讲', 2, '@doc'],
    ['words that are no part of its name', '看 @docfix it', 2, '@doc'],
    ['its name typed on, then others', '看 @docs-si再看', 2, '@docs-si'],
    ['words written before it', '先看看 @doc', 4, '@doc'],
  ])('stands in the place it has by then: %s', async (_what, text, from, was) => {
    const w = await attaching()
    if (text.startsWith('先')) w.finder.input(wordsOf(text), 1, true)
    else w.type(text)
    await w.attached()
    expect(w.points()[0]).toEqual(['point', from, was, '@docs-site', null])
  })

  it('waits for an input method to be done', async () => {
    const w = await attaching()
    w.finder.composing(true)
    w.type('看 @doc讲')
    await w.attached()
    expect(w.points()).toEqual([])
    w.type('看 @doc讲讲')
    w.finder.composing(false)
    await settle()
    expect(w.points()[0]).toEqual(['point', 2, '@doc', '@docs-site', null])
  })
})

describe('a workspace that is not attached', () => {
  const found_ = answered(found([], { unattached: [OUTSIDE] }))

  it('is never chosen for the person: Enter does with it alone what it does with nothing', async () => {
    const w = writing()
    w.type('@docs')
    await w.answer(found_)
    const options = w.finder.read()?.options ?? []
    expect(options.map(each => [groupOf(each), whyHere(each)])).toEqual([
      ['没挂上的工作区', '选它会挂上'],
    ])
    expect(w.note()).toBe('还没有指给它：先用上下键移到要的那一个，不然发出去的只是这几个字')
    expect([w.selected(), w.finder.key('enter'), w.done]).toEqual([undefined, false, []])
    w.finder.key('down')
    expect(w.note()).toBeNull()
  })

  it('that is listed for a file of it says which', async () => {
    const w = writing()
    w.type('@coupon')
    await w.answer(answered(found([], { unattached: [{ ...OUTSIDE, holds: 'coupon.md' }] })))
    expect(w.finder.read()?.options.map(whyHere)).toEqual(['里面有 coupon.md，选它会挂上'])
  })

  it('is attached and pointed at in one go once it is moved to', async () => {
    const w = writing()
    w.type('@docs')
    await w.answer(found_)
    w.finder.key('down')
    w.finder.key('enter')
    expect(w.note()).toBe('正在挂上「docs-site」…')
    expect(w.finder.key('enter')).toBe(true)
    await settle()
    expect(w.done.slice(0, 2)).toEqual([
      ['attach', 'ws_2', 'docs-site'],
      ['point', 0, '@docs', '@docs-site', null],
    ])
  })

  it('that could not be attached is not pointed at', async () => {
    const w = writing({ attaches: false })
    w.type('@docs')
    await w.answer(found_)
    w.finder.take(w.finder.read()?.options[0]?.id ?? '')
    await settle()
    expect(w.done).toEqual([['attach', 'ws_2', 'docs-site']])
    expect(w.finder.read()).toBeNull()
  })
})

it('lists what answers the words that stand there, in whatever order they are typed and answered', async () => {
  const NAMES = ['cart.ts', 'card.ts', 'coupon.ts', 'docs']
  const TYPED = ['看 @', '看 @c', '看 @ca', '看 @car', '看 @card', '看 @co', '看 @d']
  const sought = (text: string) => text.slice(text.indexOf('@') + 1)
  const answering = (words: string) => NAMES.filter(name => name.startsWith(words))
  let seed = 1
  const next = (below: number): number => {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9
    return (seed >>> 0) % below
  }
  const answers = (words: string) => answered(found(answering(words).map(name => thing(name))))
  const late = answered({ kind: 'unavailable', why: 'late' })
  const failed: MentionsAnswer = { outcome: 'failed' } as never
  for (let round = 0; round < 300; round += 1) {
    const w = writing()
    w.type(TYPED[next(TYPED.length)] ?? '')
    for (let step = 0; step < 12; step += 1) {
      const move = next(5)
      if (move <= 1) w.type(TYPED[next(TYPED.length)] ?? '')
      else if (move === 2) w.finder.key(next(2) === 0 ? 'down' : 'up')
      else if (w.isWaiting()) {
        const words = w.asked[w.asked.length - w.left()]?.words ?? ''
        await w.answer(move === 3 ? answers(words) : next(2) === 0 ? late : failed)
      }
      const chosen = w.selected()
      expect(chosen === undefined || `src/${chosen}`.includes(sought(w.text()))).toBe(true)
    }
    while (w.isWaiting()) await w.answer(answers(w.asked[w.asked.length - w.left()]?.words ?? ''))
    if (w.note() !== '现在找不了能指的东西')
      expect(w.names()?.toSorted()).toEqual(answering(sought(w.text())).toSorted())
  }
})
