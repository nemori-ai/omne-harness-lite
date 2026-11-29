import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pageBundleFileAt } from '../src/forwarding/page-bundles.ts'
import { pageFeed } from '../src/main/page-feed.ts'
import type { Offered } from '../src/main/page-update-machine.ts'

const V: Offered = {
  version: '0.2.0',
  digest: 'd',
  note: 'n',
  publisher: 'p',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'c',
}

function feedOf(files: Readonly<Record<string, string | number>>) {
  const asked: { path: string; cookie: string | null }[] = []
  const feed = pageFeed({
    cookies: { cookieHeader: async () => 'omne_login=abc' },
    async upstream(request) {
      const { pathname } = new URL(request.url)
      asked.push({ path: pathname, cookie: request.headers.get('cookie') })
      const found = files[pathname]
      if (found === undefined) return new Response('not found', { status: 404 })
      if (typeof found === 'number') return new Response('', { status: found })
      return new Response(found, { status: 200 })
    },
  })
  return { feed, asked }
}

const manifest = JSON.stringify({
  format: 1,
  entry: 'index.html',
  files: { 'index.html': 'x', 'assets/app.js': 'y' },
})

describe('the page bundles of the connected server, through the forwarding layer', () => {
  it('lists the versions with the login of the cookie jar', async () => {
    const { feed, asked } = feedOf({ '/bridge/page-bundles': JSON.stringify({ versions: [V] }) })
    expect(await feed.list()).toEqual([V])
    expect(asked).toEqual([{ path: '/bridge/page-bundles', cookie: 'omne_login=abc' }])
  })

  it('cannot list when not signed in, the server is away, or the answer has another shape', async () => {
    expect(await feedOf({ '/bridge/page-bundles': 401 }).feed.list()).toBeUndefined()
    expect(await feedOf({ '/bridge/page-bundles': 503 }).feed.list()).toBeUndefined()
    const odd = JSON.stringify({ versions: [{ ...V, time: 3 }] })
    expect(await feedOf({ '/bridge/page-bundles': odd }).feed.list()).toBeUndefined()
  })

  it('downloads the manifest, every file it names, and the signature', async () => {
    const { feed } = feedOf({
      '/bridge/page-bundles/0.2.0/manifest.json': manifest,
      '/bridge/page-bundles/0.2.0/index.html': '<!doctype html>',
      '/bridge/page-bundles/0.2.0/assets/app.js': 'console.log(1)',
      '/bridge/page-bundles/0.2.0/manifest.sig': 'c2ln',
    })
    const into = join(realpathSync(mkdtempSync(join(tmpdir(), 'page-feed-'))), 'v')
    await feed.download(V, into, new AbortController().signal)
    expect(readFileSync(join(into, 'manifest.json'), 'utf8')).toBe(manifest)
    expect(readFileSync(join(into, 'assets', 'app.js'), 'utf8')).toBe('console.log(1)')
    expect(readFileSync(join(into, 'manifest.sig'), 'utf8')).toBe('c2ln')
  })

  it('stops when a file cannot be had, and when the manifest names a path out of the version', async () => {
    const into = () => join(realpathSync(mkdtempSync(join(tmpdir(), 'page-feed-'))), 'v')
    const missing = feedOf({ '/bridge/page-bundles/0.2.0/manifest.json': manifest })
    await expect(missing.feed.download(V, into(), new AbortController().signal)).rejects.toThrow(
      /404/,
    )
    const outside = JSON.stringify({ format: 1, entry: 'a', files: { '../escape.js': 'x' } })
    const escaping = feedOf({ '/bridge/page-bundles/0.2.0/manifest.json': outside })
    await expect(escaping.feed.download(V, into(), new AbortController().signal)).rejects.toThrow(
      /outside/,
    )
  })
})

describe('a file of a page bundle under the bridge', () => {
  it.each([
    ['/bridge/page-bundles/0.2.0/index.html', { version: '0.2.0', path: 'index.html' }],
    ['/bridge/page-bundles/0.2.0/assets/app.js', { version: '0.2.0', path: 'assets/app.js' }],
  ])('%s', (pathname, at) => {
    expect(pageBundleFileAt(pathname)).toEqual(at)
  })

  it.each([
    '/bridge/page-bundles',
    '/bridge/page-bundles/0.2.0',
    '/bridge/page-bundles/0.2.0/../x',
    '/bridge/page-bundles/.hidden/index.html',
    '/bridge/plugins/a/b/c.js',
  ])('%s names none', pathname => {
    expect(pageBundleFileAt(pathname)).toBeUndefined()
  })
})
