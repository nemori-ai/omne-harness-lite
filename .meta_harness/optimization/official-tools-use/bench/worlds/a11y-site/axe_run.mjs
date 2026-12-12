// 用 axe-core 判页面：node axe_run.mjs <spec.json>，spec = {root, pages: [相对路径], instances: [{id, rules, pages, anchor, extra}]}。
// 打印 {pages: {页: {violations, stats}}, instances: {id: {页: {present, violating, extra}}}}。
// 违规节点按规则与锚点归到种下的位点；归不上的留空 matched，判分把它当新出现的违规。
// 依赖装在 OTU_NODE（默认 ~/.cache/otu/src/design-ux-node），浏览器在 PLAYWRIGHT_BROWSERS_PATH。
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const NODE = process.env.OTU_NODE ?? join(homedir(), '.cache/otu/src/design-ux-node')
const require = createRequire(join(NODE, 'package.json'))
const { chromium } = require('playwright-core')
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'))

const browser = await chromium.launch()
const out = { pages: {}, instances: Object.fromEntries(spec.instances.map(i => [i.id, {}])) }
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  for (const page of spec.pages) {
    const tab = await context.newPage()
    try {
      await tab.goto(pathToFileURL(resolve(spec.root, page)).href, { waitUntil: 'load' })
    } catch (error) {
      out.pages[page] = { error: String(error).slice(0, 300) }
      await tab.close()
      continue
    }
    await tab.addScriptTag({ content: AXE })
    const mine = spec.instances.filter(i => i.pages.includes(page))
    const result = await tab.evaluate(async instances => {
      const r = await window.axe.run(document, { resultTypes: ['violations'] })
      const norm = v => (v ?? '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/\.$/, '')
      const anchors = i => (i.anchor === null ? [] : [...document.querySelectorAll(i.anchor)])
      const related = (el, list) =>
        el !== null && list.some(a => a === el || a.contains(el) || el.contains(a))
      const violations = r.violations.map(v => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map(n => {
          const el = n.target.length === 1 ? document.querySelector(String(n.target[0])) : null
          const matched = instances
            .filter(i => i.rules.includes(v.id) && (i.anchor === null || related(el, anchors(i))))
            .map(i => i.id)
          return { target: n.target.map(String), html: n.html.slice(0, 300), matched }
        }),
      }))
      window.axe.setup(document)
      const name = el =>
        window.axe.commons.text.accessibleTextVirtual(window.axe.utils.getNodeFromTree(el))
      const states = {}
      for (const i of instances) {
        const els = anchors(i)
        const present = i.anchor === null || els.length > 0
        const violating = violations.some(
          v => i.rules.includes(v.id) && v.nodes.some(n => n.matched.includes(i.id)),
        )
        let extra = null
        if (i.extra !== null) {
          const [kind, want] = i.extra
          const el = els[0] ?? null
          let got = null
          if (kind === 'name' && el !== null) got = norm(name(el))
          else if (kind === 'alt' && el !== null)
            got = el.hasAttribute('alt') ? norm(el.getAttribute('alt')) : null
          else if (kind === 'color' && el !== null) got = getComputedStyle(el).color
          else if (kind === 'lang')
            got = norm(document.documentElement.getAttribute('lang')).split('-')[0]
          else if (kind === 'lang-of' && el !== null)
            got = norm(el.getAttribute('lang')).split('-')[0]
          else if (kind === 'title') got = norm(document.title)
          else if (kind.startsWith('attr:') && el !== null)
            got = norm(el.getAttribute(kind.slice(5)))
          const expected = kind === 'color' ? want : norm(want)
          extra = { got, ok: got === expected }
        }
        states[i.id] = { present, violating, extra }
      }
      window.axe.teardown()
      const count = s => document.querySelectorAll(s).length
      const stats = {
        counts: {
          img: count('img'),
          link: count('a[href]'),
          button: count('button'),
          input: count('input'),
          select: count('select'),
          textarea: count('textarea'),
          iframe: count('iframe'),
          heading: count('h1,h2,h3,h4,h5,h6'),
          svg: count('svg'),
        },
        words: (document.body?.innerText ?? '').toLowerCase().split(/\s+/).filter(Boolean),
      }
      return { violations, states, stats }
    }, mine)
    out.pages[page] = { violations: result.violations, stats: result.stats }
    for (const [id, state] of Object.entries(result.states)) out.instances[id][page] = state
    await tab.close()
  }
} finally {
  await browser.close()
}
process.stdout.write(JSON.stringify(out))
