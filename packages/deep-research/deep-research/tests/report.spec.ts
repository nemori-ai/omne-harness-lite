import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const SCRIPT = fileURLToPath(
  new URL('../skills/research-report/scripts/report.mjs', import.meta.url),
)

/** Runs the script as an agent does, on a report in a folder of its own with one figure beside it. */
function built(markdown: string): Readonly<{ body: string; page: string; said: string }> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'deep-research-report-')))
  mkdirSync(join(dir, 'figures'))
  writeFileSync(join(dir, 'figures', '01-a.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'report.md'), markdown)
  const said = execFileSync(
    process.execPath,
    [SCRIPT, join(dir, 'report.md'), join(dir, 'report.html')],
    { encoding: 'utf8' },
  )
  const page = readFileSync(join(dir, 'report.html'), 'utf8')
  return { body: page.slice(page.indexOf('<main>')), page, said }
}

it('puts pictures into the page and loads nothing from outside', () => {
  const { page, said } = built(
    '# Heat pumps\n\n![Sales doubled](figures/01-a.svg)\n\n[IEA](https://www.iea.org/reports/heat_pumps_(2026))\n',
  )
  expect(page).toContain('<title>Heat pumps</title>')
  expect(page).toMatch(/<figure><img alt="Sales doubled" src="data:image\/svg\+xml;base64,/u)
  expect(page).toContain('<a href="https://www.iea.org/reports/heat_pumps_(2026)">IEA</a>')
  expect(page).toContain("default-src 'none'; img-src data:")
  expect(page).not.toMatch(/(?:src|srcset)="https?:/u)
  expect(said).toContain('nothing left out')
})

it('says what it could not place, and keeps the words of it', () => {
  const { body, said } = built(
    '# T\n\n![gone](figures/none.png) ![far](https://a.example/x.png) [notes](notes.md) [part](#nowhere)\n',
  )
  expect(said).toContain('4 to look at')
  for (const named of ['figures/none.png', 'https://a.example/x.png', 'notes.md', '#nowhere'])
    expect(said).toContain(named)
  for (const word of ['gone', 'far', 'notes', 'part']) expect(body).toContain(word)
  expect(body).not.toContain('<img')
})

it('shows markup of the report as text, and takes no address that runs', () => {
  const { body } = built('# T\n\n<script>alert(1)</script> [x](javascript:alert(1)) `<b>`\n')
  expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  expect(body).toContain('<code>&lt;b&gt;</code>')
  expect(body).not.toMatch(/<script|href="javascript/u)
})

it('keeps tables, nested lists, code and quotes whole', () => {
  const { body, said } = built(
    [
      '# T',
      '',
      '| 国家 | 2025 |',
      '|---|---:|',
      '| 日本 \\| 本州 | 1,200 |',
      '| 德国 | **3** | 多 |',
      '',
      '- one',
      '  - two',
      '- three',
      '',
      '3. third',
      '',
      '> quoted',
      '',
      '```',
      '# not a heading',
      '```',
    ].join('\n'),
  )
  expect(body).toContain('<td>日本 | 本州</td><td class="right">1,200</td>')
  expect(body).toContain('<td class="right"><strong>3</strong></td>')
  expect(said).toContain('1 rows have more cells than the header')
  expect(body.replace(/\n/gu, '')).toContain('<li>one<ul><li>two</li></ul></li><li>three</li>')
  expect(body).toContain('<ol start="3">')
  expect(body).toContain('<blockquote><p>quoted</p></blockquote>')
  expect(body).toContain('<pre><code># not a heading</code></pre>')
})

it('lists the headings of a longer report, each leading to its own place', () => {
  const { page } = built('# 报告\n\n## 现状\n\na\n\n## 现状\n\nb\n\n## 结论\n\nc\n')
  expect(page).toContain('<html lang="zh">')
  for (const id of ['现状', '现状-1', '结论']) {
    expect(page).toContain(`<a href="#${id}">`)
    expect(page).toContain(`id="${id}"`)
  }
})
