import {
  capabilityId,
  createCategoryPoint,
  digestBytes,
  packageDigest,
  type CapabilityId,
  type CategoryContribution,
  type PackageReader,
} from '@omne-harness/assets'

export const encoder = new TextEncoder()

export const display = { title: 'Test', summary: 'A category that exists only in these tests.' }

export const bundle: CategoryContribution = {
  display,
  contract: {
    category: 'bundle',
    schema: { kind: 'null' },
    judge: () => ({ ok: true }),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    layout: {
      namespace: 'bundles',
      limits: { files: 3, fileBytes: 16, totalBytes: 32 },
      async inspect(pkg) {
        const manifest = await pkg.manifest()
        if (!('ok' in manifest))
          return { failure: { kind: 'source-failed', failure: manifest.failure } }
        if (manifest.ok.entries.some(entry => entry.path === 'BAD'))
          return { failure: { kind: 'invalid-package', reason: 'bad-file' } }
        return {
          ok: {
            kind: 'object',
            entries: [
              {
                key: 'files',
                value: { kind: 'number', lexeme: String(manifest.ok.entries.length) },
              },
            ],
          },
        }
      },
    },
  },
  point: 'bundle.items',
}

export function bundles() {
  const categories = createCategoryPoint()
  const withdrawBundle = categories.contribute(bundle)
  categories.contribute({
    display,
    contract: {
      category: 'plain',
      schema: { kind: 'null' },
      judge: () => ({ ok: true }),
      deriveDeclarations: () => ({ entries: [] }),
      references: () => [],
    },
    point: 'plain.items',
  })
  return { categories, withdrawBundle, restoreBundle: () => categories.contribute(bundle) }
}

export function memory(files: Readonly<Record<string, string>>): PackageReader {
  const bytes = new Map(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)]))
  return {
    async manifest() {
      return {
        ok: {
          entries: [...bytes].map(([path, content]) => ({
            path,
            bytes: content.length,
            digest: digestBytes(content),
          })),
        },
      }
    },
    async open(path, expected) {
      const content = bytes.get(path)
      if (content === undefined || digestBytes(content) !== expected)
        return { failure: 'entry-not-found' }
      return { ok: content }
    },
  }
}

export function versionOf(files: Readonly<Record<string, string>>): string {
  return packageDigest(
    Object.entries(files).map(([path, text]) => ({
      path,
      digest: digestBytes(encoder.encode(text)),
    })),
  )
}

export function id(category: string, name: string): CapabilityId {
  const made = capabilityId(category, name)
  if (!made.ok) throw new Error('invalid identity')
  return made.id
}
