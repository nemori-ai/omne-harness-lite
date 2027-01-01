import type {
  LongRunAskView,
  LongRunLineView,
  LongRunSaidView,
} from '@omne-harness/long-run-protocol'
import { formatInstant } from '@omne-harness/ui-kit'
import type { Opened } from './line-driver.ts'

export type Sorted = Readonly<{
  open: readonly LongRunAskView[]
  met: readonly LongRunAskView[]
  /** Met, and nobody can look at them again: the person is the one who can say. */
  unchecked: readonly LongRunAskView[]
}>
export function sorted({ asks }: Pick<LongRunLineView, 'asks'>): Sorted {
  const done = asks.filter(ask => ask.with === 'nobody')
  return {
    open: asks.filter(ask => ask.with !== 'nobody'),
    met: done.filter(({ met }) => met?.again != null),
    unchecked: done.filter(({ met }) => met?.again == null),
  }
}

export function leadOf({
  asks,
  items,
  rules = [],
}: Pick<LongRunLineView, 'asks' | 'items' | 'rules'>): string {
  const { open } = sorted({ asks })
  if (open.length > 0) return `还差 ${String(open.length)} 件`
  if (asks.length > 0) return '要办的都办到了'
  if (rules.length > 0) return '眼下没有要办的'
  return items.length === 0 ? '还没有要办的事' : '刚开，等它来安排'
}

export function sharesOf({ asks, items }: Pick<LongRunLineView, 'asks' | 'items'>): string {
  const held = (...by: LongRunAskView['with'][]) => asks.filter(ask => by.includes(ask.with)).length
  const parts = [
    [held('person'), '件等你定'],
    [held('agent'), '件它在办'],
    [held('time', 'event'), '件在等时候'],
    [items.filter(({ kind }) => kind === 'word').length, '句话还没安排'],
  ] as const
  return parts
    .filter(([many]) => many > 0)
    .map(([many, what]) => `${String(many)} ${what}`)
    .join('，')
}

const momentOf = (at: string): string => formatInstant(at) || at

export function whereOf(ask: LongRunAskView): string {
  switch (ask.with) {
    case 'agent':
      return '在办'
    case 'person':
      return '等你定'
    case 'time':
    case 'event':
      return '在等'
    case 'nobody':
      return '办到了'
  }
}

type Back = NonNullable<LongRunAskView['back']>
const BACK: Readonly<Record<Exclude<Back['by'], 'person'>, string>> = {
  answered: '你在对话里回过了，它接着办。',
  closed: '问你的那张卡没等到答复，回到它手上了。',
  others: '看过之后文件又被别人改了，要再看一次。',
  self: '看过之后它自己又改了，要再看一次。',
  time: '等的时候到了，接着办。',
}
const backWords = ({ by, why }: Back): string => (by === 'person' ? `你说：${why}` : BACK[by])

function waitsFor({ with: by, waits }: LongRunAskView): string {
  if (waits === null) return ''
  if (by === 'person') return `问你：${waits}`
  return by === 'time' ? `等到 ${momentOf(waits)}` : `等：${waits}`
}

/** What stands under an ask: why it is back, what it waits for, or where the work goes on. */
export function underOf(ask: LongRunAskView): readonly string[] {
  return [
    ask.back === null ? '' : backWords(ask.back),
    waitsFor(ask),
    ask.next === null ? '' : `接下来：${ask.next}`,
    ask.was === null ? '' : `原来说的是：${ask.was}`,
  ].filter(line => line !== '')
}

export function becameOf(
  said: LongRunSaidView,
  { asks, rules = [] }: Pick<LongRunLineView, 'asks' | 'rules'>,
): readonly string[] {
  if (said.became === null) return ['刚收到，还没安排']
  const byId = new Map(asks.map(ask => [ask.id, ask]))
  const lines = said.became.asks.map(id => {
    const rule = rules.find(each => each.id === id)
    if (rule !== undefined) return `一直守着：${rule.says}`
    const ask = byId.get(id)
    return ask === undefined ? `${id} 后来不要了` : `${whereOf(ask)}：${ask.says}`
  })
  const { note } = said.became
  return [...lines, ...(note === null ? [] : [note])]
}

/** What the person is told after they asked for a book, when there is more to say than that it is open. */
export function afterOpening(opened: Opened): Readonly<{ title: string; body: string }> | null {
  if (opened.kind === 'opened') {
    if (opened.handoffs === 'lifted') return null
    return {
      title: '长程开了，交接次数还有上限',
      body:
        opened.handoffs === 'locked'
          ? '组织锁住了交接次数。写满几次之后它会停下来，等你来接着。'
          : '这一项没有一起放开。可以在这段对话的「⋯」里自己打开「不限交接次数」。',
    }
  }
  const title = '长程没有开成'
  switch (opened.kind) {
    case 'archived':
      return { title, body: '这段对话已经归档了。' }
    case 'not-a-conversation':
      return { title, body: '这是派出去办事的一段。长程开在派它的那段对话里。' }
    case 'denied':
      return { title, body: '你现在不能对这段对话做这件事。' }
    case 'not-sent':
      return { title, body: '服务暂时不可用，什么都没有变。可以在「⋯」里再开一次。' }
    case 'unknown':
      return {
        title: '不知道长程开了没有',
        body: '等连上之后看右侧有没有「长程」这一页，没有就再开一次。',
      }
  }
}
