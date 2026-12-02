import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compare, gaps, score, validate } from '../src/scorecard.mjs'
import { main } from '../src/cli.mjs'

const committed = JSON.parse(readFileSync(new URL('../scorecard.json', import.meta.url), 'utf8'))

function fixture() {
  const judgment = (verdict, extra = {}) => ({
    layer: 'product',
    verdict,
    evidence: '`a/SPEC.md:1` 依据',
    ...extra,
  })
  return {
    schema: 1,
    measured: { date: '2026-12-02', commit: 'abcdef1' },
    themes: [
      { id: 'run', name: '长期运行', prefix: 'RT' },
      { id: 'eval', name: '评测', prefix: 'EV' },
    ],
    sources: [{ id: 's1', title: '一篇文章', url: 'https://example.com/a', published: '2026-01' }],
    practices: [
      {
        id: 'RT-01',
        theme: 'run',
        practice: '甲',
        sources: ['s1'],
        standing: 'current',
        judgments: [judgment('has', { level: 'spec' })],
      },
      {
        id: 'RT-02',
        theme: 'run',
        practice: '乙',
        sources: ['s1'],
        standing: 'current',
        judgments: [judgment('partial', { level: 'code', gap: '缺一半' })],
      },
      {
        id: 'RT-03',
        theme: 'run',
        practice: '丙',
        sources: ['s1'],
        standing: 'scenario',
        standingNote: '只在编码场景',
        judgments: [judgment('missing', { gap: '整条做法都没有。' })],
      },
      {
        id: 'RT-04',
        theme: 'run',
        practice: '丁',
        sources: ['s1'],
        standing: 'current',
        judgments: [judgment('na')],
      },
      {
        id: 'EV-01',
        theme: 'eval',
        practice: '戊',
        sources: ['s1'],
        standing: 'current',
        judgments: [
          judgment('partial', { level: 'spec', gap: '没有评测面' }),
          { ...judgment('has', { level: 'release' }), layer: 'dev' },
        ],
      },
    ],
  }
}

test('仓库里的量表合格', () => {
  assert.deepEqual(validate(committed), [])
})

test('计分：有记 1，部分记 0.5，缺记 0，不适用不计入；有研发层的主题分两行', () => {
  const result = score(fixture())
  const byLabel = new Map(result.rows.map(row => [row.label, row]))
  assert.deepEqual([...byLabel.keys()], ['长期运行', '评测（产品）', '评测（研发）'])
  const run = byLabel.get('长期运行')
  assert.equal(run.counted, 3)
  assert.equal(run.points, 1.5)
  assert.equal(run.ratio, 0.5)
  assert.equal(run.na, 1)
  assert.equal(byLabel.get('评测（产品）').ratio, 0.5)
  assert.equal(byLabel.get('评测（研发）').ratio, 1)
  assert.equal(result.total.counted, 5)
  assert.equal(result.total.points, 3)
  assert.deepEqual(result.levels, { spec: 2, code: 1, release: 1 })
})

test('差距只列部分与缺，可按主题过滤', () => {
  assert.deepEqual(
    gaps(fixture()).map(item => `${item.id}/${item.layer}`),
    ['RT-02/product', 'RT-03/product', 'EV-01/product'],
  )
  assert.deepEqual(
    gaps(fixture(), 'eval').map(item => item.id),
    ['EV-01'],
  )
})

test('核对拒绝不合格的判定与引用', () => {
  const cases = [
    ['有没写层级', doc => delete doc.practices[0].judgments[0].level, 'has 与 partial 要写 level'],
    [
      '缺写了层级',
      doc => (doc.practices[2].judgments[0].level = 'spec'),
      'missing 与 na 不写 level',
    ],
    [
      '部分没写差距',
      doc => delete doc.practices[1].judgments[0].gap,
      'partial 与 missing 要写差距',
    ],
    ['没有依据', doc => (doc.practices[0].judgments[0].evidence = ' '), '缺依据'],
    ['来源不存在', doc => doc.practices[0].sources.push('nope'), '来源 nope 不在 sources 里'],
    ['编号前缀不对', doc => (doc.practices[0].id = 'EV-09'), '编号要以 RT- 开头'],
    ['编号重复', doc => (doc.practices[1].id = 'RT-01'), 'id RT-01 重复'],
    ['非现行没写理由', doc => delete doc.practices[2].standingNote, 'standingNote'],
    [
      '同一层判两次',
      doc => doc.practices[0].judgments.push({ ...doc.practices[0].judgments[0] }),
      '层 product 判了两次',
    ],
    [
      '来源没人引',
      doc =>
        doc.sources.push({
          id: 's2',
          title: '另一篇',
          url: 'https://example.com/b',
          published: '2026-02',
        }),
      '没有做法引它',
    ],
    ['基准不是提交号', doc => (doc.measured.commit = 'HEAD'), 'measured.commit'],
  ]
  for (const [name, mutate, expected] of cases) {
    const doc = fixture()
    mutate(doc)
    const errors = validate(doc)
    assert.ok(
      errors.some(error => error.includes(expected)),
      `${name}：期望含「${expected}」，实际 ${JSON.stringify(errors)}`,
    )
  }
})

test('和基准比：列出结论变了的、新增的与删去的判定', () => {
  const base = fixture()
  const current = fixture()
  current.practices[2].judgments[0] = {
    layer: 'product',
    verdict: 'partial',
    evidence: '`a/src/x.ts:3` 实现',
    level: 'code',
    gap: '还差一半',
  }
  current.practices.pop()
  const result = compare(base, current)
  assert.deepEqual(result.changes, [
    { id: 'RT-03', layer: 'product', from: 'missing', to: 'partial' },
  ])
  assert.deepEqual(result.removed, ['EV-01/product', 'EV-01/dev'])
  assert.deepEqual(result.added, [])
  assert.equal(result.base.total.points, 3)
})

test('命令行：合格退出 0，不合格退出 1，认不出的命令退出 2', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'practice-scorecard-')))
  const write = process.stdout.write.bind(process.stdout)
  const writeError = process.stderr.write.bind(process.stderr)
  process.stdout.write = () => true
  process.stderr.write = () => true
  try {
    const good = join(dir, 'good.json')
    await writeFile(good, JSON.stringify(fixture()))
    const bad = join(dir, 'bad.json')
    const broken = fixture()
    delete broken.practices[0].judgments[0].level
    await writeFile(bad, JSON.stringify(broken))
    assert.equal(main(['check', '--file', good]), 0)
    assert.equal(main(['score', '--file', good]), 0)
    assert.equal(main(['gaps', '--file', good, '--theme', 'eval']), 0)
    assert.equal(main(['check', '--file', bad]), 1)
    assert.equal(main(['gaps', '--file', good, '--theme', 'nope']), 2)
    assert.equal(main(['rescore']), 2)
  } finally {
    process.stdout.write = write
    process.stderr.write = writeError
    await rm(dir, { recursive: true, force: true })
  }
})
