// @module-tag slow
// Starts the release tree: page-bundles/v1 supplies the page bundles signed with a key of the publisher (C401, C402).
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pageBundlesProtocol } from '@omne-harness/page-bundle-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { encodeInstant } from '@omne-harness/utc-instant'
import { describe, expect, it } from 'vitest'
import { originOf, protocolTransport, savedCredentials } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsThenText } from '../../support/release-tree.ts'
import { publisher } from '../../support/version-directory.ts'

const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const RELEASE = {
  note: '侧栏能放到右边',
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dccb1ccb620f235b8e6e38141249be189',
}

function bundle(root: string, name: string, signedBy?: ReturnType<typeof publisher>): string {
  const directory = join(root, name)
  const files: Record<string, string> = {
    'index.html': `<!doctype html><title>${name}</title>`,
    'assets/app.js': 'console.log("omne")\n',
    'release.json': JSON.stringify(RELEASE),
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true })
    writeFileSync(join(directory, path), text)
  }
  const listed = Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, sha256(text)]),
  )
  const manifest = `${JSON.stringify({ format: 1, entry: 'index.html', files: listed }, null, 2)}\n`
  writeFileSync(join(directory, 'manifest.json'), manifest)
  if (signedBy !== undefined)
    writeFileSync(join(directory, 'manifest.sig'), signedBy.signs(manifest))
  return directory
}

describe('the page-bundle-access row on the release tree', () => {
  it(
    'lists the version a key of the publisher signed and not the unsigned one, and gives its files part by part',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const key = publisher()
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'page-bundles-')))
      const good = bundle(root, '0.2.0', key)
      bundle(root, '0.3.0')
      const exitCode = await onReleaseTree(
        {
          script: toolCallsThenText(() => []),
          publisherKeys: [key.publicKey],
          rowConfig: { 'page-bundle-access': { pageBundleDirectories: [root] } },
        },
        async tree => {
          const client = createClient(
            pageBundlesProtocol,
            protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
          )
          const listed = await pollUntil(
            'page-bundles/v1 to be mounted',
            () => client.list({}).catch(() => undefined),
            answer => answer?.outcome === 'succeeded',
          )
          if (listed?.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
          const manifest = readFileSync(join(good, 'manifest.json'))
          expect(
            listed.body.versions.map(({ time, ...rest }) => ({
              ...rest,
              time: encodeInstant(time),
            })),
          ).toEqual([{ version: '0.2.0', digest: sha256(manifest), ...RELEASE }])
          const page = await client['read-file']({
            version: '0.2.0',
            path: 'index.html',
            offset: 0,
            limit: 10,
          })
          expect(page).toMatchObject({
            outcome: 'succeeded',
            body: { next: 10, digest: sha256('<!doctype html><title>0.2.0</title>') },
          })
          if (page.outcome !== 'succeeded') throw new Error('unreachable')
          expect(new TextDecoder().decode(page.body.part)).toBe('<!doctype ')
          const signature = await client['read-file']({
            version: '0.2.0',
            path: 'manifest.sig',
            offset: 0,
            limit: 4096,
          })
          expect(signature.outcome).toBe('succeeded')
          expect(
            await client['read-file']({
              version: '0.3.0',
              path: 'index.html',
              offset: 0,
              limit: 10,
            }),
          ).toEqual({
            outcome: 'not-found',
            body: { reason: 'version' },
          })
          const said = tree.records
            .filter(record => record['kind'] === 'telemetry')
            .map(record => JSON.stringify(record))
            .join('\n')
          expect(said).toContain('page bundle 0.3.0')
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
