import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stockedAt, stockOf } from '@omne-harness/plugin-host-local'
import { declare, install } from '@omne-harness/dynamis'
import { stockContract } from '@omne-harness/plugin-host-local'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  packageInStock,
  stockEntryOf,
  stockIn,
  stockItemIn,
} from '../../../src/rows/plugin-host/stock-files.ts'

interface Script {
  stock(given: {
    app: string
    from?: string
    cache?: string
    stockItemIn: typeof stockItemIn
    stockEntryOf: typeof stockEntryOf
  }): Promise<readonly string[]>
}
const { stock } = (await import(
  new URL('../../../scripts/stock.mjs', import.meta.url).href
)) as Script

let base = ''
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'omne-stock-spec-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

function plugin(root: string, directory: string, over: object = {}): string {
  const at = join(base, root, directory)
  mkdirSync(join(at, 'deep'), { recursive: true })
  const manifest = {
    schema: 1,
    name: directory,
    summary: 's',
    client: {
      members: [
        { point: 'file-view.views', key: '.x', id: 'x', module: 'deep/view.js', export: 'view' },
      ],
    },
    ...over,
  }
  writeFileSync(join(at, 'plugin.json'), JSON.stringify(manifest))
  writeFileSync(join(at, 'deep', 'view.js'), 'export const view = () => ({})\n')
  return at
}

describe('the plugins a deployment carries', () => {
  it('each directory is one; what cannot be kept is told of and leaves the others there', async () => {
    plugin('stock', 'good-view')
    plugin('stock', 'misnamed', { name: 'another' })
    plugin('stock', 'sly-source', {
      server: { members: [{ point: 'notification.sources', key: 's', data: {} }] },
    })
    mkdirSync(join(base, 'stock', 'empty'))
    const said: string[] = []
    const entries = await stockIn(join(base, 'stock'), line => said.push(line))
    expect(entries?.map(({ key }) => key)).toEqual(['good-view'])
    expect(said.sort()).toEqual([
      expect.stringContaining('empty is not kept in stock'),
      expect.stringContaining('misnamed is not kept in stock: its manifest names another'),
      expect.stringContaining('sly-source is not kept in stock'),
    ])
  })

  it('no directory is no stock, without a word; one that cannot be read is not that there is none', async () => {
    const said: string[] = []
    expect(await stockIn(join(base, 'nowhere'), line => said.push(line))).toEqual([])
    expect(said).toEqual([])
    writeFileSync(join(base, 'a-file'), '')
    expect(await stockIn(join(base, 'a-file'), line => said.push(line))).toBeNull()
    expect(said).toEqual([expect.stringContaining('cannot be read')])
  })

  it('its files are read as a package, each only while it is what was listed', async () => {
    const at = plugin('stock', 'good-view')
    const empty = { serving: [], retiring: [], placed: [], unread: [] }
    const made = install(empty, { fiber: 'stock', generation: 1 }, [
      declare(stockContract),
      stockEntryOf(await stockItemIn(at)),
    ])
    if (made.kind !== 'installed') throw new Error(made.detail)
    const read = stockOf(made.registry)
    if (read.kind !== 'read') throw new Error(read.reason)
    const [one] = stockedAt(read.plugins, { key: '.x' })
    const reader = packageInStock(one!)
    const manifest = await reader.manifest()
    if (!('ok' in manifest)) throw new Error('manifest')
    const view = manifest.ok.entries.find(({ path }) => path === 'deep/view.js')!
    const opened = await reader.open(view.path, view.digest)
    expect('ok' in opened && new TextDecoder().decode(opened.ok)).toBe(
      'export const view = () => ({})\n',
    )
    expect(await reader.open('../secret', view.digest)).toEqual({ failure: 'entry-not-found' })
    writeFileSync(join(at, 'deep', 'view.js'), 'changed')
    expect(await reader.open(view.path, view.digest)).toEqual({ failure: 'material-unavailable' })
    rmSync(join(at, 'deep', 'view.js'))
    expect(await reader.open(view.path, view.digest)).toEqual({ failure: 'material-unavailable' })
  })
})

describe('making the stock of a release', () => {
  const agreed = (plugins: readonly object[]) => {
    mkdirSync(join(base, 'app', 'config'), { recursive: true })
    writeFileSync(join(base, 'app', 'config', 'stock.json'), JSON.stringify({ plugins }))
  }
  const making = () =>
    stock({ app: join(base, 'app'), from: join(base, 'built'), stockItemIn, stockEntryOf })

  it('takes each at the digest that was agreed on', async () => {
    const at = plugin('built', 'good-view')
    const { version: digest } = await stockItemIn(at)
    agreed([{ name: 'good-view', repository: 'o/r', version: '1.2.0', digest, archive: null }])
    expect(await making()).toEqual(['good-view 1.2.0'])
    expect(
      readFileSync(join(base, 'app', 'stock', 'good-view', 'deep', 'view.js'), 'utf8'),
    ).toContain('export const view')
    if (process.platform !== 'win32')
      expect(statSync(join(base, 'app', 'stock')).mode & 0o777).toBe(0o755)
  })

  it('one that is missing, is another, or cannot be kept stops it, and the stock from before stays', async () => {
    const at = plugin('built', 'good-view')
    const { version: digest } = await stockItemIn(at)
    const good = { name: 'good-view', repository: 'o/r', version: '1', digest, archive: null }
    agreed([good])
    await making()
    agreed([good, { ...good, name: 'gone-view' }])
    await expect(making()).rejects.toThrow()
    agreed([{ ...good, digest: `sha256:${'0'.repeat(64)}` }])
    await expect(making()).rejects.toThrow(/config\/stock\.json names/u)
    const sly = plugin('built', 'sly-source', {
      server: { members: [{ point: 'notification.sources', key: 's', data: {} }] },
    })
    agreed([{ ...good, name: 'sly-source', digest: (await stockItemIn(sly)).version }])
    await expect(making()).rejects.toThrow(/cannot be kept in stock/u)
    expect((await stockIn(join(base, 'app', 'stock'), () => undefined))?.map(e => e.key)).toEqual([
      'good-view',
    ])
  })

  describe.skipIf(process.platform === 'win32')('what a repository released', () => {
    const cache = () => join(base, 'cache')
    const asked = () =>
      existsSync(join(base, 'asked')) ? readFileSync(join(base, 'asked'), 'utf8').split('\n') : []
    const told = { path: process.env['PATH'] }
    afterEach(() => void (process.env['PATH'] = told.path))

    /** A gh that writes down what it is asked, and then does what `does` says. */
    function gh(does: string): void {
      mkdirSync(join(base, 'bin'), { recursive: true })
      writeFileSync(
        join(base, 'bin', 'gh'),
        `#!/bin/sh\necho "$1 $2" >> '${base}/asked'\nfor each; do case "$each" in --dir=*) dir="\${each#--dir=}";; esac; done\n${does}\n`,
        { mode: 0o755 },
      )
      process.env['PATH'] = `${join(base, 'bin')}:${told.path ?? ''}`
    }
    async function released(
      twins: readonly string[] = [],
    ): Promise<Readonly<{ archive: string; hex: string }>> {
      const at = plugin('built', 'good-view')
      const { version: digest } = await stockItemIn(at)
      for (const twin of twins) writeFileSync(join(at, twin), 'com.apple.provenance')
      const file = join(base, 'good-view-1.2.0.tar.gz')
      execFileSync('tar', ['-czf', file, '-C', at, '.'])
      const hex = createHash('sha256').update(readFileSync(file)).digest('hex')
      const archive = `sha256:${hex}`
      agreed([{ name: 'good-view', repository: 'o/r', version: '1.2.0', digest, archive }])
      gh(`cp '${file}' "$dir/"`)
      return { archive, hex }
    }
    const fetching = () =>
      stock({ app: join(base, 'app'), cache: cache(), stockItemIn, stockEntryOf })

    it('is fetched once and kept by its digest; what is kept and is another is thrown away and fetched again', async () => {
      const { hex } = await released()
      expect(await fetching()).toEqual(['good-view 1.2.0'])
      expect(await fetching()).toEqual(['good-view 1.2.0'])
      expect(asked().filter(Boolean)).toEqual(['release download'])
      const kept = join(cache(), `${hex}.tar.gz`)
      writeFileSync(kept, 'something else')
      expect(await fetching()).toEqual(['good-view 1.2.0'])
      expect(asked().filter(Boolean)).toEqual(['release download', 'release download'])
      expect(createHash('sha256').update(readFileSync(kept)).digest('hex')).toBe(hex)
    })

    it('is the one agreed on without the `._` twins that macOS packs beside the files', async () => {
      await released(['._plugin.json', 'deep/._view.js'])
      expect(await fetching()).toEqual(['good-view 1.2.0'])
      expect(existsSync(join(base, 'app', 'stock', 'good-view', '._plugin.json'))).toBe(false)
    })

    it('that is not the one agreed on is neither used nor kept', async () => {
      await released()
      gh('echo other > "$dir/good-view-1.2.0.tar.gz"')
      await expect(fetching()).rejects.toThrow(
        /good-view-1\.2\.0\.tar\.gz is sha256:.*, not sha256:/u,
      )
      expect(existsSync(cache())).toBe(false)
    })

    it.each([
      [
        'nobody is logged in',
        'echo "HTTP 401: Bad credentials (https://api.github.com/x)" >&2; exit 1',
        'gh is not logged in, or its login has no permission',
      ],
      [
        'there is no network',
        'echo \'Post "https://api.github.com/graphql": dial tcp: lookup api.github.com: no such host\' >&2; exit 1',
        'there is no network, or GitHub does not answer',
      ],
      [
        'the version was never released',
        '[ "$1" = repo ] && exit 0; echo "release not found" >&2; exit 1',
        'there is no release v1.2.0 of it',
      ],
      [
        'the repository is not to be seen',
        '[ "$1" = repo ] && { echo "GraphQL: Could not resolve to a Repository" >&2; exit 1; }; echo "release not found" >&2; exit 1',
        'this login has no permission to see that repository, or there is none of that name',
      ],
      [
        'the release has no such file',
        'echo "no assets match the file pattern" >&2; exit 1',
        'the release v1.2.0 carries no good-view-1.2.0.tar.gz',
      ],
    ])('says why it cannot be had and what else does: %s', async (_, does, why) => {
      await released()
      gh(does)
      const failure = await fetching().then(
        () => '',
        (error: Error) => error.message,
      )
      expect(failure).toContain(`good-view-1.2.0.tar.gz of o/r cannot be fetched: ${why}.`)
      expect(failure).toContain('OMNE_STOCK_FROM=')
    })
  })

  it('a plugin no release of its repository was agreed on for cannot be fetched', async () => {
    agreed([{ name: 'x', repository: 'o/r', version: '1', digest: 'd', archive: null }])
    await expect(stock({ app: join(base, 'app'), stockItemIn, stockEntryOf })).rejects.toThrow(
      'no release of o/r is agreed on yet',
    )
  })
})
