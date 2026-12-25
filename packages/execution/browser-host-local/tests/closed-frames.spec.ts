// @module-tag slow
// Slow: each case drives the packaged host over pages whose frames come from other origins.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DriverPage, TreeNode } from '@omne-harness/browser'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { realWorld, type RealWorld } from './support/real.ts'

const darwin = process.platform === 'darwin'
beforeEach(({ skip }) => skip(!darwin, 'the host is made and checked on macOS only'))

type Served = { readonly origin: string; close(): void }
async function serve(host: string, page: (path: string) => string): Promise<Served> {
  const server = createServer((request, response) =>
    response
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(`<!doctype html>${page(request.url ?? '/')}`),
  )
  await new Promise<void>(resolve => server.listen(0, host, resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://${host === '::' ? 'localhost' : host}:${String(port)}`,
    close: () => server.close(),
  }
}

const form = (name: string) =>
  `<title>${name}</title><body style="margin:0"><button onclick="document.getElementById('o').textContent='${name} clicked '+event.isTrusted">${name} go</button><input aria-label="${name} field" oninput="document.getElementById('o').textContent='${name} typed '+this.value"><select aria-label="${name} plan" onchange="document.getElementById('o').textContent='${name} chose '+this.value"><option>Free</option><option>Pro</option></select><p id="o">${name} text</p>`
const frame = (src: string, style = '') =>
  `<iframe src="${src}" style="width:420px;height:160px;${style}"></iframe>`

let cross: Served
let near: Served
let site: Served
let world: RealWorld
beforeAll(async () => {
  if (!darwin) return
  cross = await serve('::', path =>
    path === '/nest' ? `<p>middle</p>${frame(`${near.origin}/`)}` : form('cross'),
  )
  near = await serve('127.0.0.1', () => form('near'))
  site = await serve('127.0.0.1', path =>
    path === '/deep'
      ? `<title>deep</title><div style="height:3000px">top</div>${frame(`${cross.origin}/nest`, 'height:260px')}`
      : path === '/covered'
        ? `<title>covered</title>${frame(`${cross.origin}/`)}<div role="dialog" aria-label="Notice" style="position:fixed;inset:0;background:#fff"><button onclick="this.parentElement.remove()">Accept</button></div>`
        : `<title>main</title><button>main go</button>${frame(`${near.origin}/`)}${frame(`${cross.origin}/`)}${frame(`${cross.origin}/`, 'width:1px;height:1px')}<script>heard=[];addEventListener('message',e=>heard.push(e.data));setInterval(()=>{document.title='main '+heard.length},50)</script>`,
  )
  world = await realWorld('run-frames')
}, 60_000)
afterAll(async () => {
  await world?.dispose()
  for (const each of [cross, near, site]) each?.close()
})

async function at(path: string): Promise<DriverPage> {
  const signal = new AbortController().signal
  const started = await world.backend.start({ tripped: () => {}, signal })
  if ('unavailable' in started) throw new Error(started.unavailable)
  const page = await started.open('frames', () => true)
  expect(await page.go({ url: `${site.origin}${path}` })).toBe('arrived')
  await expect.poll(async () => (await page.tree()).length, { timeout: 10_000 }).toBeGreaterThan(8)
  return page
}
const named = (tree: readonly TreeNode[], name: string): TreeNode => {
  const found = tree.find(node => node.name === name && node.role !== 'StaticText')
  if (found === undefined) throw new Error(`no ${name} in ${tree.map(node => node.name).join('|')}`)
  return found
}

describe('frames of other origins', () => {
  it.each(['near', 'cross'])('are read and used as the page around them: %s', async name => {
    const page = await at('/')
    const node = async (what: string) => {
      await expect.poll(async () => (await page.tree()).some(each => each.name === what)).toBe(true)
      return named(await page.tree(), what)
    }
    const said = (text: string) => page.appears(text, 5_000)
    expect(await said(`${name} text`)).toBe(true)
    expect(await page.text(null)).toContain(`${name} text`)

    const go = await node(`${name} go`)
    expect(await page.perform({ do: 'click', node: go.node })).toEqual({ kind: 'done' })
    expect(await said(`${name} clicked true`)).toBe(true)
    const field = await node(`${name} field`)
    const fill = { do: 'fill', node: field.node, text: 'Ada 你好', secret: false } as const
    expect(await page.perform(fill)).toEqual({ kind: 'done' })
    expect(await said(`${name} typed Ada 你好`)).toBe(true)
    const plan = await node(`${name} plan`)
    await page.perform({ do: 'select', node: plan.node, option: 'Pro' })
    expect(await said(`${name} chose Pro`)).toBe(true)

    expect(await page.alive(field.node)).toBe(true)
    // What decides where a remembered secret may be typed is the site of the frame, not of the page around it.
    expect(await page.frameOriginOf(field.node)).toBe(name === 'near' ? near.origin : cross.origin)
    expect((await page.picture(field.node, 1568)).width).toBeGreaterThan(50)
    const buttons = (await page.tree()).filter(each => each.role === 'button')
    expect(buttons.filter(each => each.name === `${name} go`)).toHaveLength(1)
  })

  it('keep the numbers of their nodes apart, and hang under the frame that shows them', async () => {
    const page = await at('/')
    await page.appears('cross text', 5_000)
    const tree = await page.tree()
    const numbers = tree.map(each => each.node)
    expect(new Set(numbers).size).toBe(numbers.length)
    const known = new Set(numbers)
    expect(tree.filter(each => each.parent !== null && !known.has(each.parent))).toEqual([])
    expect(tree.filter(each => each.parent === null)).toHaveLength(1)
  })

  it('are not betrayed to the page by how its scripts find each other', async () => {
    const page = await at('/')
    await page.appears('cross text', 5_000)
    expect((await page.facts()).title).toBe('main 0')
  })

  it('are reached through frames in frames, far down the page', async () => {
    const page = await at('/deep')
    await expect.poll(() => page.appears('near text', 1_000), { timeout: 10_000 }).toBe(true)
    const go = named(await page.tree(), 'near go')
    expect(await page.perform({ do: 'click', node: go.node })).toEqual({ kind: 'done' })
    expect(await page.appears('near clicked true', 5_000)).toBe(true)
  })

  it('answer a point of a picture, and say what covers them', async () => {
    const plain = await at('/')
    await plain.appears('near text', 5_000)
    const go = named(await plain.tree(), 'near go')
    const hits = new Set<number | null>()
    for (let x = 10; x < 1000; x += 30)
      for (let y = 10; y < 60; y += 5) hits.add(await plain.hit({ fx: x / 1280, fy: y / 800 }))
    expect(hits).toContain(go.node)

    const covered = await at('/covered')
    await covered.appears('cross text', 5_000)
    const under = named(await covered.tree(), 'cross go')
    const outcome = await covered.perform({ do: 'click', node: under.node })
    expect(outcome).toMatchObject({ kind: 'obscured', by: { name: 'Notice' } })
    await covered.perform({ do: 'click', node: named(await covered.tree(), 'Accept').node })
    expect(await covered.perform({ do: 'click', node: under.node })).toEqual({ kind: 'done' })
  })

  it('leave nothing usable behind once the page has gone elsewhere', async () => {
    const page = await at('/')
    await page.appears('cross text', 5_000)
    const go = named(await page.tree(), 'cross go')
    await page.go({ url: `${near.origin}/` })
    expect(await page.alive(go.node)).toBe(false)
    expect((await page.perform({ do: 'click', node: go.node })).kind).not.toBe('done')
  })
})
