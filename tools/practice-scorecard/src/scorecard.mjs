export const SCORECARD_PATH = 'tools/practice-scorecard/scorecard.json'

const POINTS = new Map([
  ['has', 1],
  ['partial', 0.5],
  ['missing', 0],
  ['na', null],
])
const LEVELS = new Set(['spec', 'code', 'release'])
const STANDINGS = new Set(['current', 'superseded', 'scenario', 'uncertain'])
const LAYER_NAMES = new Map([
  ['product', '产品'],
  ['dev', '研发'],
])
const VERDICT_NAMES = new Map([
  ['has', '有'],
  ['partial', '部分'],
  ['missing', '缺'],
  ['na', '不适用'],
])
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MONTH_OR_DAY = /^\d{4}-\d{2}(-\d{2})?$/

function text(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function list(value, where, fail) {
  if (Array.isArray(value)) return value
  fail(where, '要一个数组')
  return []
}

function uniqueIds(items, where, fail) {
  const ids = new Map()
  items.forEach((item, index) => {
    const at = `${where}[${index}]`
    if (!text(item?.id)) return fail(at, '缺 id')
    if (ids.has(item.id)) return fail(at, `id ${item.id} 重复`)
    ids.set(item.id, item)
  })
  return ids
}

function validateJudgment(judgment, at, fail) {
  if (!LAYER_NAMES.has(judgment?.layer)) fail(at, 'layer 只认 product 或 dev')
  if (!POINTS.has(judgment?.verdict)) fail(at, 'verdict 只认 has、partial、missing、na')
  if (!text(judgment?.evidence)) fail(at, '缺依据 evidence')
  const scored = judgment?.verdict === 'has' || judgment?.verdict === 'partial'
  if (scored && !LEVELS.has(judgment.level))
    fail(at, 'has 与 partial 要写 level：spec、code 或 release')
  if (!scored && judgment?.level !== undefined) fail(at, 'missing 与 na 不写 level')
  if ((judgment?.verdict === 'partial' || judgment?.verdict === 'missing') && !text(judgment.gap)) {
    fail(at, 'partial 与 missing 要写差距 gap')
  }
}

function validatePractice(practice, at, themes, sources, fail) {
  const theme = themes.get(practice.theme)
  if (!theme) fail(at, `主题 ${practice.theme} 不在 themes 里`)
  else if (!new RegExp(`^${theme.prefix}-\\d{2,}$`).test(practice.id))
    fail(at, `编号要以 ${theme.prefix}- 开头`)
  if (!text(practice.practice)) fail(at, '缺做法 practice')
  const cited = list(practice.sources, `${at}.sources`, fail)
  if (cited.length === 0) fail(at, '至少引一个来源')
  for (const id of cited) if (!sources.has(id)) fail(at, `来源 ${id} 不在 sources 里`)
  if (!STANDINGS.has(practice.standing))
    fail(at, 'standing 只认 current、superseded、scenario、uncertain')
  if (practice.standing !== 'current' && !text(practice.standingNote)) {
    fail(at, '不是 current 的要在 standingNote 写理由，superseded 写被什么取代')
  }
  const judgments = list(practice.judgments, `${at}.judgments`, fail)
  if (judgments.length === 0) fail(at, '至少一条判定')
  const layers = new Set()
  judgments.forEach((judgment, index) => {
    validateJudgment(judgment, `${at}.judgments[${index}]`, fail)
    if (layers.has(judgment?.layer)) fail(at, `层 ${judgment.layer} 判了两次`)
    layers.add(judgment?.layer)
  })
}

export function validate(doc) {
  const errors = []
  const fail = (where, what) => errors.push(`${where}：${what}`)
  if (doc?.schema !== 1) fail('schema', '只认 1')
  if (!DAY.test(doc?.measured?.date ?? '')) fail('measured.date', '要 YYYY-MM-DD')
  if (!/^[0-9a-f]{7,40}$/.test(doc?.measured?.commit ?? '')) fail('measured.commit', '要一个提交号')
  const themes = uniqueIds(list(doc?.themes, 'themes', fail), 'themes', fail)
  const prefixes = new Set()
  for (const [id, theme] of themes) {
    if (!text(theme.name)) fail(`themes.${id}`, '缺名字 name')
    if (!/^[A-Z]+$/.test(theme.prefix ?? '')) fail(`themes.${id}`, 'prefix 要大写字母')
    if (prefixes.has(theme.prefix)) fail(`themes.${id}`, `prefix ${theme.prefix} 重复`)
    prefixes.add(theme.prefix)
  }
  const sources = uniqueIds(list(doc?.sources, 'sources', fail), 'sources', fail)
  for (const [id, source] of sources) {
    if (!text(source.title)) fail(`sources.${id}`, '缺题名 title')
    if (!(source.url ?? '').startsWith('https://')) fail(`sources.${id}`, 'url 要 https')
    if (!MONTH_OR_DAY.test(source.published ?? ''))
      fail(`sources.${id}`, 'published 要 YYYY-MM 或 YYYY-MM-DD')
  }
  const practices = list(doc?.practices, 'practices', fail)
  uniqueIds(practices, 'practices', fail)
  practices.forEach((practice, index) => {
    validatePractice(
      practice,
      `practices[${index}]（${practice?.id ?? '无编号'}）`,
      themes,
      sources,
      fail,
    )
  })
  const cited = new Set(practices.flatMap(practice => practice.sources ?? []))
  for (const id of sources.keys()) if (!cited.has(id)) fail(`sources.${id}`, '没有做法引它')
  return errors
}

function emptyGroup(theme, layer) {
  return { theme: theme.id, name: theme.name, layer, has: 0, partial: 0, missing: 0, na: 0 }
}

function finish(group) {
  const counted = group.has + group.partial + group.missing
  const points = group.has + 0.5 * group.partial
  return { ...group, counted, points, ratio: counted === 0 ? null : points / counted }
}

export function score(doc) {
  const groups = new Map()
  const levels = { spec: 0, code: 0, release: 0 }
  for (const theme of doc.themes) {
    for (const layer of LAYER_NAMES.keys()) {
      const used = doc.practices.some(
        practice =>
          practice.theme === theme.id &&
          practice.judgments.some(judgment => judgment.layer === layer),
      )
      if (used) groups.set(`${theme.id}/${layer}`, emptyGroup(theme, layer))
    }
  }
  for (const practice of doc.practices) {
    for (const judgment of practice.judgments) {
      groups.get(`${practice.theme}/${judgment.layer}`)[judgment.verdict] += 1
      if (judgment.level) levels[judgment.level] += 1
    }
  }
  const layered = new Set(
    [...groups.values()].filter(group => group.layer === 'dev').map(group => group.theme),
  )
  const rows = [...groups.values()].map(group => {
    const label = layered.has(group.theme)
      ? `${group.name}（${LAYER_NAMES.get(group.layer)}）`
      : group.name
    return finish({ ...group, label })
  })
  const total = finish(
    rows.reduce(
      (sum, row) => ({
        ...sum,
        has: sum.has + row.has,
        partial: sum.partial + row.partial,
        missing: sum.missing + row.missing,
        na: sum.na + row.na,
      }),
      {
        theme: 'total',
        name: '合计',
        label: '合计',
        layer: 'all',
        has: 0,
        partial: 0,
        missing: 0,
        na: 0,
      },
    ),
  )
  return { measured: doc.measured, rows, total, levels }
}

function judgmentIndex(doc) {
  const index = new Map()
  for (const practice of doc.practices) {
    for (const judgment of practice.judgments)
      index.set(`${practice.id}/${judgment.layer}`, judgment.verdict)
  }
  return index
}

export function compare(base, current) {
  const before = judgmentIndex(base)
  const after = judgmentIndex(current)
  const changes = []
  for (const [key, verdict] of after) {
    if (before.has(key) && before.get(key) !== verdict) {
      const [id, layer] = key.split('/')
      changes.push({ id, layer, from: before.get(key), to: verdict })
    }
  }
  return {
    base: score(base),
    changes,
    added: [...after.keys()].filter(key => !before.has(key)),
    removed: [...before.keys()].filter(key => !after.has(key)),
  }
}

export function gaps(doc, theme) {
  return doc.practices
    .filter(practice => theme === undefined || practice.theme === theme)
    .flatMap(practice =>
      practice.judgments
        .filter(judgment => judgment.verdict === 'partial' || judgment.verdict === 'missing')
        .map(judgment => ({
          id: practice.id,
          theme: practice.theme,
          layer: judgment.layer,
          verdict: judgment.verdict,
          practice: practice.practice,
          gap: judgment.gap,
        })),
    )
}

function percent(ratio) {
  return ratio === null ? '—' : `${Math.round(ratio * 100)}%`
}

function delta(now, then) {
  if (now === null || then === null || then === undefined) return '新'
  const points = Math.round((now - then) * 100)
  return points === 0 ? '0' : `${points > 0 ? '+' : ''}${points}`
}

export function renderScore(result, comparison) {
  const baseRows = new Map(
    (comparison?.base.rows ?? []).map(row => [`${row.theme}/${row.layer}`, row]),
  )
  const head = comparison
    ? [
        '| 主题 | 有 | 部分 | 缺 | 不适用 | 达成度 | 比基准 |',
        '| --- | --- | --- | --- | --- | --- | --- |',
      ]
    : ['| 主题 | 有 | 部分 | 缺 | 不适用 | 达成度 |', '| --- | --- | --- | --- | --- | --- |']
  const line = (row, base) => {
    const cells = [row.label, row.has, row.partial, row.missing, row.na, percent(row.ratio)]
    if (comparison) cells.push(delta(row.ratio, base?.ratio ?? null))
    return `| ${cells.join(' | ')} |`
  }
  const lines = [
    `量于 ${result.measured.date}，提交 ${result.measured.commit}。有记 1 分，部分记 0.5 分，缺记 0 分，不适用不计入。`,
    '',
    ...head,
    ...result.rows.map(row => line(row, baseRows.get(`${row.theme}/${row.layer}`))),
    line(result.total, comparison?.base.total),
    '',
    `判为有或部分的依据层级：规格 ${result.levels.spec}，代码 ${result.levels.code}，发行实测 ${result.levels.release}。`,
  ]
  if (comparison) {
    lines.push(
      '',
      `比基准（量于 ${comparison.base.measured.date}，提交 ${comparison.base.measured.commit}）：`,
    )
    lines.push(`- 结论变了的判定：${comparison.changes.length} 条`)
    for (const change of comparison.changes) {
      const from = VERDICT_NAMES.get(change.from)
      const to = VERDICT_NAMES.get(change.to)
      lines.push(`  - ${change.id}（${LAYER_NAMES.get(change.layer)}）：${from} → ${to}`)
    }
    lines.push(
      `- 新增的判定：${comparison.added.length} 条；删去的判定：${comparison.removed.length} 条`,
    )
  }
  return lines.join('\n')
}

export function renderGaps(items) {
  const lines = ['| 编号 | 层 | 结论 | 做法 | 差距 |', '| --- | --- | --- | --- | --- |']
  for (const item of items) {
    const cells = [
      item.id,
      LAYER_NAMES.get(item.layer),
      VERDICT_NAMES.get(item.verdict),
      item.practice,
      item.gap,
    ].map(cell => String(cell).replaceAll('|', '\\|'))
    lines.push(`| ${cells.join(' | ')} |`)
  }
  return lines.join('\n')
}
