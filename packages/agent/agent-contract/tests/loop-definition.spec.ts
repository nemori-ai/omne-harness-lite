import { describe, expect, it } from 'vitest'
import {
  digestBytes,
  judgePackageContent,
  type JsonValue,
  type PackageReader,
} from '@omne-harness/assets'
import { readBodyText } from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import {
  decodeLoopDefinition,
  loopBodyContract,
  loopDefinitionCategoryDisplay,
  loopDefinitionLayout,
} from '@omne-harness/agent-contract'

const utf8 = new TextEncoder()

function packageOf(files: Readonly<Record<string, string | Uint8Array>>): PackageReader {
  const bytes = new Map(
    Object.entries(files).map(([path, value]) => [
      path,
      typeof value === 'string' ? utf8.encode(value) : value,
    ]),
  )
  return {
    manifest: async () => ({
      ok: {
        entries: [...bytes].map(([path, content]) => ({
          path,
          bytes: content.byteLength,
          digest: digestBytes(content),
        })),
      },
    }),
    async open(path) {
      const found = bytes.get(path)
      return found === undefined ? { failure: 'entry-not-found' } : { ok: found }
    },
  }
}

const SCRIPT = 'const batch = await take()\nreturn finish((await model()).text)\n'
const LOOP = `---
name: planner
summary: Plans first, then asks the model step by step.
points:
  - name: review
    side: before
    shape: { type: object, properties: { draft: { type: string } }, required: [draft] }
    allows: [rewrite, veto, ask]
    rewritable: [[draft]]
  - name: noted
    side: after
    shape: { type: object }
---
Plans the work before it starts.
`

const judge = (files: Readonly<Record<string, string | Uint8Array>>, name = 'planner') =>
  judgePackageContent(loopBodyContract(), packageOf(files), name)

async function refusal(files: Readonly<Record<string, string | Uint8Array>>, name = 'planner') {
  const judged = await judge(files, name)
  if ('ok' in judged) throw new Error('the package was accepted')
  return judged.failure.kind === 'invalid-package' ? judged.failure.reason : judged.failure.kind
}

const withPoints = (points: string) =>
  LOOP.replace(/points:\n[\s\S]*?\n---/u, `points:\n${points}\n---`)

describe('a loop definition package', () => {
  it('reads the name, the summary, the points, the description and the script', async () => {
    const judged = await judge({ 'LOOP.md': LOOP, 'loop.ts': SCRIPT })
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
    const { manifest, ...body } = JSON.parse(writeJsonText(judged.ok.body)) as Record<
      string,
      unknown
    >
    expect(manifest).toBeDefined()
    expect(body).toEqual({
      name: 'planner',
      summary: 'Plans first, then asks the model step by step.',
      description: 'Plans the work before it starts.',
      source: SCRIPT,
      points: [
        {
          name: 'review',
          side: 'before',
          shape: { type: 'object', properties: { draft: { type: 'string' } }, required: ['draft'] },
          allows: ['rewrite', 'veto', 'ask'],
          rewritable: [['draft']],
        },
        { name: 'noted', side: 'after', shape: { type: 'object' }, allows: [], rewritable: [] },
      ],
    })
  })

  it('is refused, with the reason, when a file is missing or another is there', async () => {
    expect(await refusal({ 'loop.ts': SCRIPT })).toContain('LOOP.md')
    expect(await refusal({ 'LOOP.md': LOOP })).toContain('loop.ts')
    expect(await refusal({ 'LOOP.md': LOOP, 'loop.ts': SCRIPT, 'extra.md': 'x' })).toContain(
      'extra.md',
    )
    expect(await refusal({ 'LOOP.md': LOOP, 'loop.ts': '  \n' })).toBe('loop.ts is empty')
    expect(await refusal({ 'LOOP.md': LOOP, 'loop.ts': new Uint8Array([0xff]) })).toContain('UTF-8')
  })

  it('reads a frontmatter never closed as none, and an empty one as no fields', async () => {
    expect(await refusal({ 'LOOP.md': '---\nname: planner\n', 'loop.ts': SCRIPT })).toContain(
      'has no frontmatter',
    )
    expect(await refusal({ 'LOOP.md': '---\n---\n', 'loop.ts': SCRIPT })).toContain(
      'not a mapping of fields',
    )
    const deep = `{ type: object, properties: ${'{ a: '.repeat(40)}{ type: string }${' }'.repeat(40)} }`
    const point = `  - { name: deep, side: before, shape: ${deep} }`
    expect(await refusal({ 'LOOP.md': withPoints(point), 'loop.ts': SCRIPT })).toContain(
      'too large or too deep',
    )
  })

  it('answers a source that cannot be read as the source failing', async () => {
    const files = packageOf({ 'LOOP.md': LOOP, 'loop.ts': SCRIPT })
    const opens: readonly PackageReader['open'][] = [
      async () => ({ failure: 'material-unavailable' }),
      async (path, digest) =>
        path === 'LOOP.md' ? { ok: utf8.encode('something else') } : files.open(path, digest),
    ]
    for (const open of opens) {
      const judged = await judgePackageContent(
        loopBodyContract(),
        { manifest: files.manifest, open },
        'planner',
      )
      expect('failure' in judged && judged.failure).toEqual({
        kind: 'source-failed',
        failure: 'material-unavailable',
      })
    }
    const unlisted: PackageReader = {
      manifest: async () => ({ failure: 'unavailable' }),
      open: async () => ({ failure: 'unavailable' }),
    }
    expect(await loopDefinitionLayout.inspect(unlisted)).toEqual({
      failure: { kind: 'source-failed', failure: 'unavailable' },
    })
  })

  it('keeps a package in the namespace loops, within its limits', () => {
    expect(loopDefinitionLayout.namespace).toBe('loops')
    expect(loopDefinitionLayout.limits).toEqual({
      files: 16,
      fileBytes: 65_536,
      totalBytes: 131_072,
    })
  })

  it('is refused when the frontmatter is missing, not YAML or has a field that is not read', async () => {
    expect(await refusal({ 'LOOP.md': 'no frontmatter', 'loop.ts': SCRIPT })).toContain(
      'frontmatter',
    )
    expect(await refusal({ 'LOOP.md': '---\nname: [\n---\n', 'loop.ts': SCRIPT })).toContain('YAML')
    expect(
      await refusal({
        'LOOP.md': LOOP.replace('summary:', 'model: x\nsummary:'),
        'loop.ts': SCRIPT,
      }),
    ).toContain('"model"')
    expect(
      await refusal({ 'LOOP.md': LOOP.replace(/summary:.*\n/u, ''), 'loop.ts': SCRIPT }),
    ).toContain('summary')
  })

  it('is refused when the name is not the published one, or would not fit `<loop>.<point>`', async () => {
    expect(await refusal({ 'LOOP.md': LOOP, 'loop.ts': SCRIPT }, 'other')).toBe('name-mismatch')
    expect(
      await refusal(
        { 'LOOP.md': LOOP.replace('name: planner', 'name: a.b'), 'loop.ts': SCRIPT },
        'a.b',
      ),
    ).toContain('name')
  })

  it('is refused for each point that breaks a rule, naming the point', async () => {
    const cases: readonly (readonly [string, string])[] = [
      [
        '  - { name: review, side: before, shape: { type: object } }\n  - { name: review, side: after, shape: { type: object } }',
        'review',
      ],
      ['  - { name: Review!, side: before, shape: { type: object } }', 'Review!'],
      ['  - { name: review!, side: before, shape: { type: object } }', 'review!'],
      ['  - { name: Xreview, side: before, shape: { type: object } }', 'Xreview'],
      ['  - review', 'points[0] is not a mapping'],
      ['  - null', 'points[0] is not a mapping'],
      [
        '  - { name: review, side: before, shape: { type: object }, allows: veto }',
        'allows is not a list',
      ],
      [
        '  - { name: review, side: before, shape: { type: object }, allows: [rewrite], rewritable: [[draft, ""]] }',
        'rewritable',
      ],
      [
        '  - { name: review, side: before, shape: { type: object }, allows: [rewrite], rewritable: [[1]] }',
        'rewritable',
      ],
      [
        '  - { name: review, side: before, shape: { type: object }, allows: [rewrite], rewritable: [draft] }',
        'rewritable',
      ],
      ['  - { name: review, side: around, shape: { type: object } }', 'side'],
      ['  - { name: review, side: after, shape: { type: object }, allows: [veto] }', 'veto'],
      ['  - { name: review, side: before, shape: { type: object }, allows: [stop] }', 'stop'],
      ['  - { name: review, side: before, shape: { type: object }, allows: [veto, veto] }', 'veto'],
      [
        '  - { name: review, side: before, shape: { type: object }, allows: [rewrite] }',
        'rewritable',
      ],
      [
        '  - { name: review, side: before, shape: { type: object }, rewritable: [[draft]] }',
        'rewritable',
      ],
      [
        '  - { name: review, side: before, shape: { type: object }, allows: [rewrite], rewritable: [[]] }',
        'rewritable',
      ],
      ['  - { name: review, side: before, shape: { type: string } }', 'shape'],
      ['  - { name: review, side: before }', 'shape'],
      ['  - { name: review, side: before, shape: { type: object }, when: always }', '"when"'],
    ]
    for (const [points, word] of cases) {
      const reason = await refusal({ 'LOOP.md': withPoints(points), 'loop.ts': SCRIPT })
      expect(reason, points).toContain(word)
    }
  })

  it('may declare no points, and keeps no description it was not given', async () => {
    const judged = await judge({
      'LOOP.md': '---\nname: planner\nsummary: Asks the model.\n---\n',
      'loop.ts': SCRIPT,
    })
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
    const body = JSON.parse(writeJsonText(judged.ok.body)) as Record<string, unknown>
    expect(body['points']).toEqual([])
    expect('description' in body).toBe(false)
  })

  it('takes thirty-two points and no more', async () => {
    const points = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `  - { name: p${String(index)}, side: after, shape: { type: object } }`,
      ).join('\n')
    expect('ok' in (await judge({ 'LOOP.md': withPoints(points(32)), 'loop.ts': SCRIPT }))).toBe(
      true,
    )
    expect(await refusal({ 'LOOP.md': withPoints(points(33)), 'loop.ts': SCRIPT })).toContain(
      'more than 32 points',
    )
  })
})

describe('the loop definition body', () => {
  const body = (value: unknown): JsonValue => {
    const read = readBodyText(JSON.stringify(value), {
      maxBytes: 1 << 20,
      maxDepth: 32,
      maxItems: 4096,
      maxMembers: 256,
      maxStringLength: 1 << 17,
      maxNumberLength: 32,
    })
    if (read.kind !== 'ok') throw new Error('not a body')
    return read.value
  }
  const whole = {
    name: 'planner',
    summary: 'Asks the model.',
    source: SCRIPT,
    points: [
      {
        name: 'review',
        side: 'before',
        shape: { type: 'object' },
        allows: ['veto'],
        rewritable: [],
      },
    ],
  }

  it('decodes a body kept in storage too, not only one read here', () => {
    const stored = JSON.parse(JSON.stringify(body(whole))) as JsonValue
    expect(decodeLoopDefinition(stored)).toEqual({ ok: { ...whole, description: '' } })
    expect(loopBodyContract().judge(stored)).toEqual({ ok: true })
  })

  it('decodes into the definition the engine runs, frozen', () => {
    const decoded = decodeLoopDefinition(body(whole))
    expect(decoded).toEqual({ ok: { ...whole, description: '' } })
    expect('ok' in decoded && Object.isFrozen(decoded.ok.points[0])).toBe(true)
  })

  it('is judged by the same rules as the package, and never throws', () => {
    const contract = loopBodyContract()
    expect(contract.category).toBe('LoopDefinition')
    expect(contract.judge(body(whole))).toEqual({ ok: true })
    expect(contract.judge(body({ ...whole, extra: 1 }))).toEqual({
      ok: false,
      rejected: 'unknown-field',
    })
    expect(contract.judge(body({ ...whole, source: '' }))).toEqual({
      ok: false,
      rejected: 'invalid-source',
    })
    expect(contract.judge(body(whole), { capabilityName: 'other' } as never)).toEqual({
      ok: false,
      rejected: 'name-mismatch',
    })
    for (const odd of [undefined, null, 1, 'x', [], () => 1])
      expect(contract.judge(odd).ok).toBe(false)
    expect(contract.references(body(whole), undefined as never)).toEqual([])
    const refused = (value: Record<string, unknown>) => contract.judge(body({ ...whole, ...value }))
    expect(refused({ name: 'a.b' })).toEqual({ ok: false, rejected: 'invalid-name' })
    expect(refused({ name: 5 })).toEqual({ ok: false, rejected: 'invalid-name' })
    expect(refused({ name: 'default' })).toEqual({ ok: false, rejected: 'invalid-name' })
    expect(refused({ summary: '  ' })).toEqual({ ok: false, rejected: 'invalid-summary' })
    expect(refused({ summary: 5 })).toEqual({ ok: false, rejected: 'invalid-summary' })
    expect(refused({ description: 5 })).toEqual({ ok: false, rejected: 'invalid-description' })
    expect(refused({ source: 5 })).toEqual({ ok: false, rejected: 'invalid-source' })
    expect(refused({ points: 'x' })).toEqual({ ok: false, rejected: 'invalid-points' })
    expect(refused({ points: [null] })).toEqual({ ok: false, rejected: 'invalid-points' })
    expect(contract.deriveDeclarations(body(whole))).toEqual({ entries: [] })
    expect(() => contract.summarize?.(body({ ...whole, source: '' }))).toThrow(TypeError)
    const shape = { type: 'object', default: null }
    const withNull = { ...whole, points: [{ ...whole.points[0], shape }] }
    expect(decodeLoopDefinition(body(withNull))).toMatchObject({ ok: { points: [{ shape }] } })
  })

  it('summarizes a version by its points', () => {
    const summary = loopBodyContract().summarize?.(
      body({
        ...whole,
        points: [
          {
            name: 'review',
            side: 'before',
            shape: { type: 'object' },
            allows: ['rewrite', 'veto'],
            rewritable: [['draft', 'text'], ['note']],
          },
          { name: 'noted', side: 'after', shape: { type: 'object' }, allows: [], rewritable: [] },
        ],
      }),
    )
    expect(summary).toEqual({
      title: 'planner',
      description: 'Asks the model.',
      facts: [
        { name: '点 review', text: '前置；可改写 draft.text、note，可否决' },
        { name: '点 noted', text: '后置；只看' },
      ],
    })
    const many = Array.from({ length: 10 }, (_, index) => ({
      name: `p${String(index)}`,
      side: 'after',
      shape: { type: 'object' },
      allows: [],
      rewritable: [],
    }))
    const facts = loopBodyContract().summarize?.(body({ ...whole, points: many }))?.facts ?? []
    expect(facts).toHaveLength(8)
    expect(facts.at(-1)).toEqual({ name: '其余的点', text: '还有 3 个' })
    const eight = loopBodyContract().summarize?.(body({ ...whole, points: many.slice(0, 8) }))
    expect(eight?.facts.map(fact => fact.name)).toEqual(
      many.slice(0, 8).map(point => `点 ${point.name}`),
    )
  })

  it('has a category display with a minimal whole example', () => {
    expect(loopDefinitionCategoryDisplay.title).toBe('环定义')
    expect(loopDefinitionCategoryDisplay.summary).not.toBe('')
    expect(loopDefinitionCategoryDisplay.authoring).toContain('LOOP.md')
    expect(loopDefinitionCategoryDisplay.authoring).toContain('loop.ts')
  })
})
