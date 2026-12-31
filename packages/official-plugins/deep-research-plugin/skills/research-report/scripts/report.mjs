// Makes one HTML page from a Markdown report: node report.mjs <report.md> <report.html> [<design folder>]
// The page needs no network and cannot use one: pictures are put into it. It prints what it could not place, one line each.
// The design folder may hold style.css, opening.html, script.js and sources.json. The text always comes from the report.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const PICTURES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
}
const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/
const FENCE = /^(\s*)(`{3,}|~{3,})\s*(\S*)/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

const escaped = text =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const indentOf = line => /^\s*/.exec(line.replace(/\t/g, '    '))[0].length
const isTable = (lines, at) =>
  lines[at].includes('|') &&
  at + 1 < lines.length &&
  lines[at + 1].includes('-') &&
  DIVIDER.test(lines[at + 1]) &&
  lines[at + 1].includes('|')

function cellsOf(line) {
  const cells = ['']
  let code = false
  const text = line.trim().replace(/^\|/, '')
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]
    if (char === '\\' && text[at + 1] === '|') {
      cells[cells.length - 1] += '|'
      at += 1
    } else if (char === '|' && !code) cells.push('')
    else {
      if (char === '`') code = !code
      cells[cells.length - 1] += char
    }
  }
  if (cells.at(-1).trim() === '') cells.pop()
  return cells.map(cell => cell.trim())
}

/** The page of a report, and what in the report could not be placed. `load` reads a file beside the report. */
export function pageOf(markdown, load, design) {
  const problems = []
  const headings = []
  const anchors = []
  const taken = new Map()

  const slugOf = text => {
    const base =
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .replace(/\s+/g, '-') || 'section'
    const seen = taken.get(base) ?? 0
    taken.set(base, seen + 1)
    return seen === 0 ? base : `${base}-${seen}`
  }

  /** A file beside the report or in the design folder, as an address that the page carries itself. */
  function carried(target) {
    const type = PICTURES[extname(target.split(/[?#]/)[0]).toLowerCase()]
    const bytes = type === undefined ? undefined : load(decodeURI(target))
    return bytes === undefined ? undefined : `data:${type};base64,${bytes.toString('base64')}`
  }

  /** Markup or style that a designer wrote, with the files that it names put into it. */
  function whole(written) {
    const put = target => {
      if (/^(data:|#)/i.test(target)) return target
      const found = carried(target)
      if (found === undefined) problems.push(`picture of the design not in the page: ${target}`)
      return found ?? target
    }
    return written
      .replace(
        /(<(?:img|source|image)\b[^>]*?\s(?:src|href)=)(["'])(.*?)\2/gi,
        (_, lead, quote, target) => `${lead}${quote}${put(target)}${quote}`,
      )
      .replace(/(\ssrcset=)(["'])(.*?)\2/gi, (_, lead, quote, set) => {
        const each = /^data:/i.test(set.trim()) ? [set] : set.split(',')
        const placed = each.map(one => one.trim().replace(/^\S+/, put))
        return `${lead}${quote}${placed.join(', ')}${quote}`
      })
      .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_, _quote, target) => `url("${put(target)}")`)
  }

  function picture(alt, target) {
    if (/^data:image\//i.test(target)) return `<img alt="${escaped(alt)}" src="${escaped(target)}">`
    const kind = extname(target.split(/[?#]/)[0]).toLowerCase()
    const drawn = kind === '.html' ? load(decodeURI(target)) : undefined
    if (drawn !== undefined)
      return `<div class="drawn" role="group" aria-label="${escaped(alt)}">${drawn.toString('utf8')}</div>`
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
      problems.push(`picture not in the page, it is on the network: ${target}`)
      return `<a href="${escaped(target)}">${escaped(alt || target)}</a>`
    }
    const address = carried(target)
    if (address === undefined) {
      problems.push(`picture not found or not a picture: ${target}`)
      return `<em>${escaped(alt || target)}</em>`
    }
    const image = `<img alt="${escaped(alt)}" src="${address}">`
    const narrow = carried(target.replace(/(\.\w+)$/, '-phone$1'))
    return narrow === undefined
      ? image
      : `<picture><source media="(max-width: 700px)" srcset="${narrow}">${image}</picture>`
  }

  function link(label, target) {
    if (/^(https?:|mailto:)/i.test(target)) {
      if (!URL.canParse(target)) problems.push(`link is not an address: ${target}`)
      return `<a href="${escaped(target)}">${label}</a>`
    }
    if (target.startsWith('#')) {
      anchors.push(target)
      return `<a href="${escaped(target)}">${label}</a>`
    }
    problems.push(`link leads outside the page: ${target}`)
    return label
  }

  function inline(source) {
    const kept = []
    const keep = html => `\uE000${kept.push(html) - 1}\uE000`
    const TARGET = String.raw`\(\s*<?((?:[^\s()<>]|\([^\s()]*\))+)>?(?:\s+["'][^"']*["'])?\s*\)`
    let text = source
      .replace(/(`+)(.+?)\1(?!`)/g, (_, _ticks, code) =>
        keep(`<code>${escaped(code.trim())}</code>`),
      )
      .replace(/\\([\\`*_{}[\]()#+\-.!|<>~$])/g, (_, char) => keep(escaped(char)))
      .replace(new RegExp(String.raw`!\[([^\]]*)\]${TARGET}`, 'g'), (_, alt, target) =>
        keep(picture(alt, target)),
      )
    text = text.replace(
      new RegExp(String.raw`\[((?:[^[\]]|\[[^[\]]*\])+)\]${TARGET}`, 'g'),
      (_, label, target) => keep(link(marked(escaped(label)), target)),
    )
    text = text.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, (_, target) =>
      keep(link(escaped(target), target)),
    )
    text = text.replace(/https?:\/\/[^\s<>"'`\uE000（），。；、」』】]+/g, found => {
      const target = found.replace(/[.,;:!?*_]+$|\)+$/g, tail =>
        tail.startsWith(')') && found.includes('(') ? tail : '',
      )
      return keep(link(escaped(target), target)) + found.slice(target.length)
    })
    text = text
      .replace(/<br\s*\/?>/gi, () => keep('<br>'))
      .replace(/<(\/?)(sub|sup)>/gi, (_, end, tag) => keep(`<${end}${tag.toLowerCase()}>`))
    let html = marked(escaped(text))
    while (/\uE000\d+\uE000/.test(html))
      html = html.replace(/\uE000(\d+)\uE000/g, (_, at) => kept[Number(at)])
    return html
  }

  const marked = text =>
    text
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(?<![\w\p{L}])__(?=\S)(.+?)(?<=\S)__(?![\w\p{L}])/gu, '<strong>$1</strong>')
      .replace(/\*(?=\S)([^*]+?)(?<=\S)\*/g, '<em>$1</em>')
      .replace(/(?<![\w\p{L}])_(?=\S)([^_]+?)(?<=\S)_(?![\w\p{L}])/gu, '<em>$1</em>')
      .replace(/~~(.+?)~~/g, '<del>$1</del>')

  function table(lines, start) {
    const header = cellsOf(lines[start])
    const sides = cellsOf(lines[start + 1]).map(cell =>
      cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : '',
    )
    let at = start + 2
    const rows = []
    while (at < lines.length && lines[at].trim() !== '' && lines[at].includes('|'))
      rows.push(cellsOf(lines[at++]))
    const row = (cells, tag) =>
      `<tr>${header.map((_, column) => `<${tag}${sides[column] ? ` class="${sides[column]}"` : ''}>${inline(cells[column] ?? '')}</${tag}>`).join('')}</tr>`
    const long = rows.filter(cells => cells.length > header.length).length
    if (long > 0)
      problems.push(`table "${header.join(' | ')}": ${long} rows have more cells than the header`)
    const html = `<div class="table"><table><thead>${row(header, 'th')}</thead><tbody>${rows.map(cells => row(cells, 'td')).join('\n')}</tbody></table></div>`
    return { html, at }
  }

  function list(lines, start) {
    const [, lead, marker] = ITEM.exec(lines[start])
    const base = indentOf(lead)
    const ordered = /\d/.test(marker)
    const items = []
    let loose = false
    let at = start
    while (at < lines.length) {
      const found = ITEM.exec(lines[at])
      if (found === null || indentOf(found[1]) !== base || /\d/.test(found[2]) !== ordered) break
      const inner = base + found[2].length + 1
      const body = [found[3]]
      at += 1
      while (at < lines.length) {
        const line = lines[at]
        if (line.trim() === '') {
          const next = lines.slice(at).find(after => after.trim() !== '')
          if (next === undefined || indentOf(next) <= base) break
          if (!ITEM.test(next)) loose = true
          body.push('')
        } else if (indentOf(line) > base)
          body.push(line.replace(/\t/g, '    ').slice(Math.min(inner, indentOf(line))))
        else if (ITEM.test(line) || HEADING.test(line) || FENCE.test(line) || body.at(-1) === '')
          break
        else body.push(line)
        at += 1
      }
      while (
        at < lines.length &&
        lines[at].trim() === '' &&
        ITEM.test(lines[at + 1] ?? '') &&
        indentOf(lines[at + 1]) === base
      )
        at += 1
      items.push(body)
    }
    const tag = ordered ? 'ol' : 'ul'
    const first = ordered ? Number.parseInt(marker, 10) : 1
    const html = items.map(body => `<li>${blocks(body, !loose)}</li>`).join('\n')
    return { html: `<${tag}${first === 1 ? '' : ` start="${first}"`}>\n${html}\n</${tag}>`, at }
  }

  function blocks(lines, tight = false) {
    const out = []
    let at = 0
    while (at < lines.length) {
      const line = lines[at]
      if (line.trim() === '') {
        at += 1
        continue
      }
      const fence = FENCE.exec(line)
      if (fence !== null) {
        const body = []
        at += 1
        while (at < lines.length && !lines[at].trim().startsWith(fence[2])) body.push(lines[at++])
        at += 1
        out.push(
          `<pre><code>${escaped(body.map(text => text.slice(Math.min(fence[1].length, indentOf(text)))).join('\n'))}</code></pre>`,
        )
        continue
      }
      const heading = HEADING.exec(line)
      if (heading !== null) {
        const level = heading[1].length
        const html = inline(heading[2])
        const plain = html
          .replace(/<[^>]+>/g, '')
          .replace(
            /&(amp|lt|gt|quot);/g,
            (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[name],
          )
        const id = slugOf(plain)
        headings.push({ level, id, html: html.replace(/<\/?a\b[^>]*>/g, ''), plain })
        out.push(`<h${level} id="${escaped(id)}">${html}</h${level}>`)
        at += 1
        continue
      }
      if (RULE.test(line)) {
        out.push('<hr>')
        at += 1
        continue
      }
      if (/^\s*>/.test(line)) {
        const body = []
        while (at < lines.length && lines[at].trim() !== '')
          body.push(lines[at++].replace(/^\s*>\s?/, ''))
        out.push(`<blockquote>${blocks(body)}</blockquote>`)
        continue
      }
      if (isTable(lines, at) || ITEM.test(line)) {
        const made = isTable(lines, at) ? table(lines, at) : list(lines, at)
        out.push(made.html)
        at = made.at
        continue
      }
      const body = []
      while (
        at < lines.length &&
        lines[at].trim() !== '' &&
        (body.length === 0 ||
          !(
            HEADING.test(lines[at]) ||
            FENCE.test(lines[at]) ||
            ITEM.test(lines[at]) ||
            /^\s*>/.test(lines[at]) ||
            isTable(lines, at)
          ))
      )
        body.push(lines[at++])
      const html = body
        .map(text => inline(text.trim()) + (/ {2,}$/.test(text) ? '<br>' : ''))
        .join('\n')
      const alone =
        /^(<picture><source [^>]*>)?<img [^>]*>(<\/picture>)?$|^<div class="drawn"/.test(html)
      out.push(alone ? `<figure>${html}</figure>` : tight ? html : `<p>${html}</p>`)
    }
    return out.join('\n')
  }

  const body = blocks(
    markdown
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .replace(/\uE000/g, '')
      .split('\n'),
  )
  const ids = new Set(headings.map(({ id }) => id))
  for (const anchor of anchors)
    if (!ids.has(decodeURIComponent(anchor.slice(1))))
      problems.push(`link to a heading that is not there: ${anchor}`)
  const title = headings.find(({ level }) => level === 1)?.plain ?? headings[0]?.plain ?? 'Report'
  const listed = headings.filter(({ level }) => level === 2 || level === 3)
  const contents =
    listed.length < 3
      ? ''
      : `<nav aria-label="${/\p{Script=Han}/u.test(title) ? '目录' : 'Contents'}"><ul>${listed.map(({ level, id, html }) => `<li class="l${level}"><a href="#${escaped(id)}">${html}</a></li>`).join('')}</ul></nav>`
  const lang = /\p{Script=Han}/u.test(title) ? 'zh' : 'en'
  if (design === undefined)
    return { html: page({ lang, title: escaped(title), contents, body }), problems }
  const carrying = {
    ...design,
    ...(design.opening !== undefined && { opening: whole(design.opening) }),
    ...(design.style !== undefined && { style: whole(design.style) }),
  }
  return {
    html: designed({ lang, title: escaped(title), contents, body, design: carrying }),
    problems,
  }
}

/** The page with a design of its own: the text in sections that the style can name, and nothing about its look but resets. */
function designed({ lang, title, contents, body, design }) {
  const [lead, ...rest] = body.split(/(?=<h2 id=)/)
  const heading = /<h1[\s\S]*?<\/h1>/.exec(lead)?.[0] ?? ''
  const opening = design.opening ?? `<header class="opening">${heading}</header>`
  const start = lead.replace(heading, '').trim()
  const sections = [
    ...(start === '' ? [] : [`<section class="section lead">${start}</section>`]),
    ...rest.map((html, at) => `<section class="section" data-n="${at + 1}">${html}</section>`),
  ].join('\n')
  const sources = JSON.stringify(design.sources ?? {}).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>${title}</title>
<style>
*, ::before, ::after { box-sizing: border-box } body { margin: 0; overflow-wrap: break-word } img, svg { max-width: 100% } img { height: auto } picture { display: contents } .table { overflow-x: auto } table { border-collapse: collapse; font-variant-numeric: tabular-nums } h1, h2, h3 { text-wrap: balance; scroll-margin-top: 1rem }
.right { text-align: right } .center { text-align: center } nav ul { list-style: none; margin: 0; padding: 0 } figure { margin: 0 }
.source-card { position: absolute; z-index: 9; max-width: 22rem; padding: .8rem 1rem; font-size: .875rem; line-height: 1.5; background: var(--card, #fff); color: var(--card-ink, #16181b); border: 1px solid var(--card-line, #d5d8dc); box-shadow: 0 6px 24px rgb(0 0 0 / .14) } .source-card q { display: block; margin-top: .4rem }
@media print { nav, .source-card { display: none } figure, tr { break-inside: avoid } h2, h3 { break-after: avoid } }
</style>
<style>
${(design.style ?? '').replace(/<\/style/gi, '<\\/style')}
</style>
</head>
<body>
${opening}
${contents}
<main>
${sections}
</main>
<script type="application/json" id="sources">${sources}</script>
<script>
{
  const known = JSON.parse(document.getElementById('sources').textContent)
  let card
  const close = () => { card?.remove(); card = undefined }
  const show = link => {
    const source = known[link.href] ?? known[link.getAttribute('href')]
    close()
    if (source === undefined) return
    card = document.createElement('div'); card.className = 'source-card'; card.role = 'tooltip'
    const name = document.createElement('strong'); name.textContent = source.title ?? link.hostname
    const from = document.createElement('div'); from.textContent = [source.publisher, source.date].filter(Boolean).join(' · ')
    card.append(name, from)
    if (source.quote) { const quote = document.createElement('q'); quote.textContent = source.quote; card.append(quote) }
    document.body.append(card)
    const at = link.getBoundingClientRect()
    card.style.left = Math.max(12, Math.min(at.left, innerWidth - card.offsetWidth - 12)) + scrollX + 'px'
    card.style.top = (at.bottom + card.offsetHeight + 12 < innerHeight ? at.bottom + 6 : at.top - card.offsetHeight - 6) + scrollY + 'px'
  }
  for (const link of document.querySelectorAll('main a[href^="http"]')) {
    link.addEventListener('mouseenter', () => show(link)); link.addEventListener('mouseleave', close)
    link.addEventListener('focus', () => show(link)); link.addEventListener('blur', close)
  }
}
</script>
${design.script === undefined ? '' : `<script>\n${design.script.replace(/<\/script/gi, '<\\/script')}\n</script>`}
</body>
</html>
`
}

const page = ({ lang, title, contents, body }) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${title}</title>
<style>
:root { color-scheme: light dark; --ground: #fff; --ink: #16181b; --soft: #5a6068; --line: #dfe2e6; --wash: #f5f6f8; --link: #1a56b0 }
@media (prefers-color-scheme: dark) { :root { --ground: #15171a; --ink: #e6e8eb; --soft: #a0a7b0; --line: #30343a; --wash: #1e2126; --link: #8ab4f0 } }
* { box-sizing: border-box }
body { margin: 0; background: var(--ground); color: var(--ink); font: 1.0625rem/1.7 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; overflow-wrap: break-word }
.page { max-width: 76rem; margin: 0 auto; padding: 2.5rem 1rem 5rem; display: grid; grid-template-columns: minmax(0, 46rem); justify-content: center; gap: 3rem }
@media (min-width: 70rem) { .with-contents { grid-template-columns: 15rem minmax(0, 46rem) } nav { position: sticky; top: 2rem; align-self: start; max-height: calc(100vh - 4rem); overflow: auto } }
nav { font-size: .875rem; line-height: 1.45 }
nav ul { list-style: none; margin: 0; padding: 0 } nav li { margin: .45rem 0 } nav .l3 { padding-left: 1rem } nav a { color: var(--soft); text-decoration: none } nav a:hover { color: var(--ink); text-decoration: underline }
main > :first-child { margin-top: 0 }
h1 { font-size: 2rem; line-height: 1.25; letter-spacing: -.01em; margin: 0 0 1.5rem }
h2 { font-size: 1.4rem; line-height: 1.35; margin: 2.75rem 0 .9rem } h3 { font-size: 1.125rem; margin: 2rem 0 .6rem } h4, h5, h6 { font-size: 1rem; margin: 1.5rem 0 .5rem }
h1, h2, h3, h4 { text-wrap: balance; scroll-margin-top: 1rem }
p, ul, ol, blockquote, figure, pre, .table { margin: 0 0 1.1rem } li { margin: .3rem 0 } li > ul, li > ol { margin: .3rem 0 }
a { color: var(--link); text-underline-offset: .15em; text-decoration-thickness: .06em }
blockquote { padding-left: 1rem; border-left: 2px solid var(--line); color: var(--soft) }
.table { overflow-x: auto } table { border-collapse: collapse; width: 100%; font-size: .9375rem; line-height: 1.5; font-variant-numeric: tabular-nums }
th, td { padding: .5rem .8rem .5rem 0; text-align: left; vertical-align: top; border-bottom: 1px solid var(--line); min-width: 5rem } th { font-weight: 600; border-bottom-color: var(--soft) } .right { text-align: right } .center { text-align: center }
img { max-width: 100%; height: auto; display: block; margin: 0 auto; background: #fff } figure { margin: 1.75rem 0 .75rem } figure + p > em:only-child { color: var(--soft); font-size: .9rem }
code { font: .9em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--wash); padding: .1em .3em; border-radius: 3px } pre { background: var(--wash); padding: 1rem; overflow-x: auto; line-height: 1.5 } pre code { padding: 0; background: none }
hr { border: 0; border-top: 1px solid var(--line); margin: 2.5rem 0 }
@media print { nav { display: none } .page { display: block; padding: 0 } body { font-size: 10.5pt } h2, h3 { break-after: avoid } figure, tr { break-inside: avoid } }
</style>
</head>
<body>
<div class="page${contents === '' ? '' : ' with-contents'}">
${contents}
<main>
${body}
</main>
</div>
</body>
</html>
`

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [source, target, folder] = process.argv.slice(2)
  if (source === undefined || target === undefined) {
    console.error('usage: node report.mjs <report.md> <report.html> [<design folder>]')
    process.exit(2)
  }
  const beside = dirname(resolve(source))
  const read = path => {
    try {
      return readFileSync(path)
    } catch {
      return undefined
    }
  }
  const part = name => read(resolve(folder, name))?.toString('utf8')
  const design =
    folder === undefined
      ? undefined
      : {
          style: part('style.css'),
          opening: part('opening.html'),
          script: part('script.js'),
          sources: JSON.parse(part('sources.json') ?? '{}'),
        }
  if (design !== undefined && design.style === undefined) {
    console.error(`no style.css in ${folder}`)
    process.exit(2)
  }
  const { html, problems } = pageOf(
    readFileSync(source, 'utf8'),
    path => read(resolve(beside, path)) ?? (folder && read(resolve(folder, path))) ?? undefined,
    design,
  )
  writeFileSync(target, html)
  console.log(
    `wrote ${target}, ${Math.ceil(html.length / 1024)} KiB, ${problems.length === 0 ? 'nothing left out' : `${problems.length} to look at:`}`,
  )
  for (const problem of problems) console.log(`- ${problem}`)
}
