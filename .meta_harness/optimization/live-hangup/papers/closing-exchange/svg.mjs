// Small SVG charts for the report: lines, step histograms, intervals and CDFs, all plain SVG with no script.
let clips = 0
const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)']

function frame({ width = 460, height = 300, title, x, y, below = 0 }) {
  const m = { l: 54, r: 16, t: 30, b: 42 + below }
  const W = width - m.l - m.r
  const H = height - m.t - m.b
  const sx = v => m.l + ((x.log ? Math.log10(Math.max(v, x.min)) - Math.log10(x.min) : v - x.min) / (x.log ? Math.log10(x.max) - Math.log10(x.min) : x.max - x.min)) * W
  const sy = v => m.t + H - ((v - y.min) / (y.max - y.min)) * H
  const parts = [`<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" class="chart" role="img"><title>${esc(title)}</title>`]
  parts.push(`<text x="${m.l}" y="18" class="ct">${esc(title)}</text>`)
  const xt = x.ticks ?? []
  const yt = y.ticks ?? []
  for (const t of yt) parts.push(`<line x1="${m.l}" x2="${m.l + W}" y1="${sy(t)}" y2="${sy(t)}" class="grid"/><text x="${m.l - 6}" y="${sy(t) + 4}" class="tk" text-anchor="end">${esc(y.fmt ? y.fmt(t) : t)}</text>`)
  for (const t of xt) parts.push(`<line x1="${sx(t)}" x2="${sx(t)}" y1="${m.t}" y2="${m.t + H}" class="grid"/><text x="${sx(t)}" y="${m.t + H + 16}" class="tk" text-anchor="middle">${esc(x.fmt ? x.fmt(t) : t)}</text>`)
  const clip = `c${++clips}`
  parts.push(`<clipPath id="${clip}"><rect x="${m.l}" y="${m.t}" width="${W}" height="${H}"/></clipPath>`)
  parts.push(`<rect x="${m.l}" y="${m.t}" width="${W}" height="${H}" class="box"/>`)
  parts.push(`<text x="${m.l + W / 2}" y="${height - 6 - below}" class="al" text-anchor="middle">${esc(x.label ?? '')}</text>`)
  parts.push(`<text transform="translate(13 ${m.t + H / 2}) rotate(-90)" class="al" text-anchor="middle">${esc(y.label ?? '')}</text>`)
  return { parts, sx, sy, m, W, H, clip }
}
// The legend sits under the x axis, one row per series, so long names never run past the drawing.
function legend(parts, series, m, H) {
  series.forEach((s, i) => {
    const yy = m.t + H + 46 + i * 16
    parts.push(`<rect x="${m.l}" y="${yy - 9}" width="10" height="10" rx="2" style="fill:${s.color ?? COLORS[i % COLORS.length]}"/><text x="${m.l + 16}" y="${yy}" class="lg">${esc(s.name)}</text>`)
  })
}

/** series: [{ name, points: [[x, y]], dashed?, dots? }]; marks: [{ x, label }] vertical lines. */
export function lines(opts) {
  const shown = opts.series.filter(s => !s.label)
  const below = opts.legend === false ? 0 : shown.length * 16 + 6
  const { parts, sx, sy, m, H, clip } = frame({ ...opts, height: (opts.height ?? 300) + below, below })
  for (const mark of opts.marks ?? []) parts.push(`<line x1="${sx(mark.x)}" x2="${sx(mark.x)}" y1="${m.t}" y2="${sy(opts.y.min)}" class="mark"/><text x="${sx(mark.x) + 3}" y="${m.t + 12}" class="mk">${esc(mark.label)}</text>`)
  opts.series.forEach((s, i) => {
    const c = s.color ?? COLORS[i % COLORS.length]
    const pts = s.points.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
    if (pts.length > 1 && !s.dotsOnly) parts.push(`<polyline clip-path="url(#${clip})" fill="none" style="stroke:${c}" stroke-width="2" ${s.dashed ? 'stroke-dasharray="5 4"' : ''} points="${pts.map(([a, b]) => `${sx(a).toFixed(1)},${sy(b).toFixed(1)}`).join(' ')}"/>`)
    if (s.label) for (const [a, b] of pts) parts.push(`<text x="${(sx(a) + (s.labelLeft ? -7 : 7)).toFixed(1)}" y="${(sy(b) + 4).toFixed(1)}" class="lg" text-anchor="${s.labelLeft ? 'end' : 'start'}">${esc(s.label)}</text>`)
    if (s.dots || s.dotsOnly) for (const [a, b] of pts) parts.push(`<circle clip-path="url(#${clip})" cx="${sx(a).toFixed(1)}" cy="${sy(b).toFixed(1)}" r="${s.r ?? 3}" style="fill:${c}"><title>${esc(`${s.name}: ${a}, ${b}`)}</title></circle>`)
  })
  if (opts.legend !== false) legend(parts, shown, m, H)
  return [...parts, '</svg>'].join('')
}

/** groups: { name: number[] } as step histograms of the share of each group per bin. */
export function histogram(opts) {
  const edges = opts.edges
  const series = Object.entries(opts.groups).map(([name, values]) => {
    const counts = edges.slice(0, -1).map((lo, i) => values.filter(v => v >= lo && (i === edges.length - 2 ? v <= edges[i + 1] : v < edges[i + 1])).length / Math.max(1, values.length))
    const points = []
    counts.forEach((c, i) => points.push([edges[i], c], [edges[i + 1], c]))
    return { name: `${name}（${values.length}）`, points }
  })
  const top = Math.max(...series.flatMap(s => s.points.map(p => p[1])), 0.1)
  return lines({ ...opts, series, y: { min: 0, max: Math.min(1, top * 1.1), ticks: [0, 0.25, 0.5, 0.75, 1].filter(t => t <= top * 1.1), fmt: v => `${Math.round(v * 100)}%`, label: opts.yLabel ?? '占该层的比例' } })
}

/** rows: [{ name, value, lo, hi }] as dots with intervals, one per row. */
export function intervals(opts) {
  const height = 34 + opts.rows.length * 26 + 40
  const { parts, sx, m } = frame({ ...opts, height, y: { min: 0, max: 1 } })
  opts.rows.forEach((r, i) => {
    const yy = m.t + 14 + i * 26
    parts.push(`<text x="${m.l + 4}" y="${yy - 6}" class="lg">${esc(r.name)}</text>`)
    parts.push(`<line x1="${sx(r.lo)}" x2="${sx(r.hi)}" y1="${yy + 2}" y2="${yy + 2}" style="stroke:${r.color ?? COLORS[0]}" stroke-width="3"/>`)
    parts.push(`<circle cx="${sx(r.value)}" cy="${yy + 2}" r="4" style="fill:${r.color ?? COLORS[0]}"><title>${esc(`${r.name}: ${r.value} (${r.lo}–${r.hi})`)}</title></circle>`)
  })
  for (const mark of opts.marks ?? []) parts.push(`<line x1="${sx(mark.x)}" x2="${sx(mark.x)}" y1="${m.t}" y2="${height - m.b}" class="mark"/><text x="${sx(mark.x) + 3}" y="${height - m.b - 4}" class="mk">${esc(mark.label)}</text>`)
  return [...parts, '</svg>'].join('')
}

/** samples: { name: sorted numbers } as empirical CDFs. */
export function cdf(opts) {
  const series = Object.entries(opts.samples).map(([name, xs]) => ({ name: `${name}（${xs.length}）`, points: xs.map((v, i) => [v, (i + 1) / xs.length]) }))
  return lines({ ...opts, series, y: { min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], fmt: v => `${Math.round(v * 100)}%`, label: opts.yLabel ?? '累计比例' } })
}

export const STYLE = `.chart{background:var(--surface);max-width:100%;height:auto;font-family:var(--font-ui);border:1px solid var(--rule-soft);border-radius:6px}
.chart .ct{font-size:13px;font-weight:700;fill:var(--ink)}.chart .tk{font-size:10px;fill:var(--ink-3);font-family:var(--font-data)}.chart .al{font-size:11px;fill:var(--ink-2)}
.chart .lg{font-size:11px;fill:var(--ink-2)}.chart .grid{stroke:var(--rule-soft)}.chart .box{fill:none;stroke:var(--rule)}
.chart .mark{stroke:var(--ink-3);stroke-dasharray:3 3}.chart .mk{font-size:10px;fill:var(--ink-3)}`
