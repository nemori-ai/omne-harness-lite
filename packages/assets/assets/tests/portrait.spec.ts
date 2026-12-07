import { describe, expect, it } from 'vitest'
import {
  PORTRAIT_LIMITS,
  askedBy,
  createCategoryPoint,
  readPortrait,
  type AssetPortrait,
  type BodyContract,
  type CategoryPortrait,
  type PortraitDraft,
} from '@omne-harness/assets'

const text = (name: string, body: string) => ({ name, text: body })

function draft(sections: PortraitDraft['sections']): PortraitDraft {
  return {
    lead: { caption: '给模型的说明', text: text('description', 'Runs a command.') },
    standing: [{ kind: 'text', text: '3 个命令' }],
    sections,
  }
}

const utf8 = (value: string) => new TextEncoder().encode(value).length

describe('readPortrait', () => {
  it('reads every block and inline kind, and measures each text', () => {
    const read = readPortrait(
      draft([
        {
          id: 'all',
          title: '全部',
          blocks: [
            {
              kind: 'facts',
              facts: [
                {
                  name: '谁带着它',
                  value: [
                    {
                      kind: 'asset',
                      category: 'AgentDefinition',
                      name: 'coding',
                      state: { kind: 'held' },
                    },
                    {
                      kind: 'asset',
                      category: 'tool',
                      name: 'X',
                      state: { kind: 'not-in-effect', says: '被禁止' },
                    },
                  ],
                },
              ],
            },
            {
              kind: 'rows',
              columns: ['命令', '放行'],
              rows: [
                {
                  cells: [
                    [{ kind: 'code', text: 'run' }],
                    [{ kind: 'setting', item: 'gate.run', text: '询问' }],
                  ],
                  detail: [{ kind: 'code', text: text('call', '{"command":"run"}') }],
                },
              ],
            },
            { kind: 'share', parts: [{ name: '指令', bytes: 10 }] },
            { kind: 'bars', bars: [{ label: [{ kind: 'caution', text: '会改动' }], bytes: 4 }] },
            { kind: 'document', text: text('SKILL.md', '# 标题') },
            { kind: 'tree', entries: [{ path: 'SKILL.md', bytes: 8 }] },
            {
              kind: 'footprint',
              moment: 'every-round',
              what: '工具声明',
              texts: [text('declaration', '你好')],
            },
            { kind: 'note', text: '按下一轮' },
            { kind: 'gap', says: '现在算不出' },
          ],
        },
      ]),
    )
    expect(read).toBeDefined()
    const blocks = (read as AssetPortrait).sections[0]!.blocks
    expect(blocks.map(block => block.kind)).toEqual([
      'facts',
      'rows',
      'share',
      'bars',
      'document',
      'tree',
      'footprint',
      'note',
      'gap',
    ])
    expect(blocks[6]).toEqual({
      kind: 'footprint',
      moment: 'every-round',
      what: '工具声明',
      texts: [{ name: 'declaration', text: '你好', bytes: 6, shown: 6 }],
    })
    expect(read?.lead).toEqual({
      caption: '给模型的说明',
      text: { name: 'description', text: 'Runs a command.', bytes: 15, shown: 15 },
    })
  })

  it('takes no portrait whose shape is wrong anywhere', () => {
    const bad: unknown[] = [
      null,
      'portrait',
      { lead: null, standing: [] },
      draft([{ id: 's', title: 'S', blocks: [{ kind: 'chart' } as never] }]),
      draft([
        {
          id: 's',
          title: 'S',
          blocks: [{ kind: 'footprint', moment: 'later', what: '', texts: [] } as never],
        },
      ]),
      draft([{ id: 's', title: 'S', blocks: [{ kind: 'note', text: 3 } as never] }]),
      draft([
        {
          id: 's',
          title: 'S',
          blocks: [
            {
              kind: 'facts',
              facts: [
                {
                  name: 'a',
                  value: [
                    {
                      kind: 'asset',
                      category: 'tool',
                      name: 'X',
                      state: { kind: 'gone' } as never,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]),
    ]
    for (const value of bad) expect(readPortrait(value)).toBeUndefined()
  })

  it('cuts a long text at a whole character within the bound and keeps the original size', () => {
    const long = '字'.repeat(PORTRAIT_LIMITS.text / 3 + 10)
    const read = readPortrait(
      draft([
        { id: 's', title: 'S', blocks: [{ kind: 'document', text: text('SKILL.md', long) }] },
      ]),
    )
    const block = read?.sections[0]?.blocks[0]
    if (block?.kind !== 'document') throw new Error('not a document')
    expect(block.text.bytes).toBe(utf8(long))
    expect(block.text.shown).toBe(utf8(block.text.text))
    expect(block.text.shown).toBeLessThanOrEqual(PORTRAIT_LIMITS.text)
    expect(block.text.shown).toBeGreaterThan(PORTRAIT_LIMITS.text - 3)
    expect(long.startsWith(block.text.text)).toBe(true)
  })

  it('shows nothing more of later texts once the whole portrait has used its bound', () => {
    const each = 'a'.repeat(PORTRAIT_LIMITS.text)
    const count = PORTRAIT_LIMITS.total / PORTRAIT_LIMITS.text + 2
    const read = readPortrait(
      draft([
        {
          id: 's',
          title: 'S',
          blocks: [
            {
              kind: 'footprint',
              moment: 'use',
              what: 'help',
              texts: Array.from({ length: count }, (_, i) => text(`t${i}`, each)),
            },
          ],
        },
      ]),
    )
    const block = read?.sections[0]?.blocks[0]
    if (block?.kind !== 'footprint') throw new Error('not a footprint')
    const shown = block.texts.reduce((sum, t) => sum + t.shown, read?.lead?.text.shown ?? 0)
    expect(shown).toBeLessThanOrEqual(PORTRAIT_LIMITS.total)
    expect(block.texts.at(-1)).toMatchObject({ text: '', bytes: PORTRAIT_LIMITS.text, shown: 0 })
  })

  it('keeps at most the bound of sections, blocks and rows', () => {
    const row = { cells: [[{ kind: 'text' as const, text: 'r' }]], detail: [] }
    const read = readPortrait(
      draft(
        Array.from({ length: PORTRAIT_LIMITS.sections + 1 }, (_, i) => ({
          id: `s${i}`,
          title: 'S',
          blocks: Array.from({ length: PORTRAIT_LIMITS.blocks + 1 }, () => ({
            kind: 'rows' as const,
            columns: ['c'],
            rows: Array.from({ length: PORTRAIT_LIMITS.rows + 1 }, () => row),
          })),
        })),
      ),
    )
    expect(read?.sections).toHaveLength(PORTRAIT_LIMITS.sections)
    expect(read?.sections[0]?.blocks).toHaveLength(PORTRAIT_LIMITS.blocks)
    const block = read?.sections[0]?.blocks[0]
    if (block?.kind !== 'rows') throw new Error('not rows')
    expect(block.rows).toHaveLength(PORTRAIT_LIMITS.rows)
  })

  it('opens a row one level only: rows inside a detail lose their own detail', () => {
    const inner = {
      cells: [[{ kind: 'text' as const, text: 'in' }]],
      detail: [{ kind: 'note' as const, text: 'deep' }],
    }
    const read = readPortrait(
      draft([
        {
          id: 's',
          title: 'S',
          blocks: [
            {
              kind: 'rows',
              columns: ['c'],
              rows: [
                {
                  cells: [[{ kind: 'text', text: 'out' }]],
                  detail: [{ kind: 'rows', columns: ['c'], rows: [inner] }],
                },
              ],
            },
          ],
        },
      ]),
    )
    const outer = read?.sections[0]?.blocks[0]
    if (outer?.kind !== 'rows') throw new Error('not rows')
    const nested = outer.rows[0]?.detail[0]
    if (nested?.kind !== 'rows') throw new Error('not rows')
    expect(nested.rows[0]?.detail).toEqual([])
  })
})

const contract = (category: string): BodyContract => ({
  category,
  schema: { kind: 'null' },
  judge: () => ({ ok: true }),
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
})

describe('the portrait a category owner gives', () => {
  const drawn: CategoryPortrait = {
    of: async () => ({ kind: 'unavailable', reason: 'told by the owner' }),
  }

  it('is given by the view for the category that contributed it, and not for another', () => {
    const point = createCategoryPoint()
    point.contribute({
      contract: contract('tool'),
      display: { title: '工具', summary: 't' },
      point: 'tool.tools',
      portrait: drawn,
    })
    point.contribute({
      contract: contract('skin'),
      display: { title: '皮肤', summary: 's' },
      point: 'skin.skins',
    })
    expect(point.portraitOf('tool', null)).toBe(drawn)
    expect(askedBy(point, 'tenant-a').portraitOf('tool')).toBe(drawn)
    expect(point.portraitOf('skin', null)).toBeUndefined()
    expect(point.portraitOf('none', null)).toBeUndefined()
  })

  it('is not given while two contributions of the category stand', () => {
    const point = createCategoryPoint()
    const one = {
      contract: contract('tool'),
      display: { title: '工具', summary: 't' },
      point: 'tool.tools',
      portrait: drawn,
    }
    point.contribute(one)
    point.contribute({ ...one })
    expect(point.portraitOf('tool', null)).toBeUndefined()
  })
})
