import { describe, expect, it } from 'vitest'
import { carriedText, requirementText } from '../src/model/jobs.ts'

describe('where a Job is carried out, in one line', () => {
  it('says nothing while nothing carries it, and names the program without its execution', () => {
    expect(carriedText(null)).toBeUndefined()
    expect(carriedText({ kind: 'program', program: 'probe', execution: 'program:g:j' })).toBe(
      '程序「probe」',
    )
  })

  it('names the session alone while what it left cannot be read', () => {
    expect(carriedText({ kind: 'session', session: 's-9', account: null })).toBe('一个会话')
  })

  it('names the session by its title, or as a session; never by its reference', () => {
    const session = 'a174d50a474c38d227643f017430e0f80cbe26e8098d55e33011be54e52c5ab9'
    const where = { kind: 'session', session, account: null } as const
    expect(carriedText(where, '每两分钟写周报')).toBe('会话「每两分钟写周报」')
    expect(carriedText(where, null)).toBe('一个会话')
    expect(carriedText(where)).toBe('一个会话')
  })

  it.each([
    ['achieved', undefined],
    ['exit:0', undefined],
    ['exit:3', '退出码 3'],
    ['exit:X2', '照退出 X2 收场'],
    ['unattainable', '目标无法达成'],
    ['stalled', '目标停滞了'],
    ['judge-unavailable', '没能判断目标达没达成'],
    ['aborted', '中途停了'],
    ['aborted:kept-breaking', '接连中断，没有做完'],
    ['aborted:unit-paused', '接连让服务进程意外退出，没有做完'],
    ['aborted:cannot-fit', '上下文装不进这个型号，没有做完'],
    ['aborted:extension-stop', '一个拓展件叫停了它'],
    ['exit:-12', '退出码 -12'],
    ['exit:12a', '照退出 12a 收场'],
    ['aborted:handoffs-spent', '交接次数用完，没有做完'],
    ['aborted:model-refused', '型号拒绝了请求，没有做完'],
    ['cancelled', '被取消了'],
  ])(
    'reads the end %s of the goal in words only when it is not the one asked; no definition, nothing delivered',
    (outcome, words) => {
      const account = {
        definition: { name: 'coding', version: 'v7' },
        outcome,
        deliverables: ['report.md', 'notes.md'],
        since: 'e-1',
        run: 'run-1',
      }
      expect(carriedText({ kind: 'session', session: 's-9', account })).toBe(
        words === undefined ? '一个会话' : `一个会话；${words}`,
      )
    },
  )

  it('leaves out what is not there: no definition read, a goal still going, nothing delivered', () => {
    const account = { definition: null, outcome: null, deliverables: [], since: null, run: null }
    expect(carriedText({ kind: 'session', session: 's-9', account })).toBe('一个会话')
  })
})

/** A JSON value as the protocol client decodes it. */
function tree(value: unknown): unknown {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tree) }
  const entries = Object.entries(value as object).map(([key, inner]) => ({
    key,
    value: tree(inner),
  }))
  return { kind: 'object', entries }
}

describe('what a Job was asked to do, in one line', () => {
  it('names the program, never its raw input', () => {
    const work = { kind: 'program', programRef: 'probe', input: { n: 2, on: true, tags: ['a'] } }
    expect(requirementText(tree(work))).toBe('运行程序「probe」')
    expect(requirementText(tree({ kind: 'program', programRef: 'probe' }))).toBe(
      '运行程序「probe」',
    )
  })

  it('says the purpose of agent work, and nothing when the work carries none', () => {
    const work = { kind: 'agent', instruction: { purpose: '写月报', criteria: [] } }
    expect(requirementText(tree(work))).toBe('写月报')
    expect(requirementText(tree({ kind: 'agent' }))).toBe('')
    expect(requirementText(tree({ kind: 'agent', instruction: {} }))).toBe('')
  })

  it('says nothing when the work is neither', () => {
    expect(requirementText(tree({ kind: 'reminder' }))).toBe('')
    expect(requirementText(tree(null))).toBe('')
  })
})
