import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** A version directory an operator would name, made under `parent`: a manifest of format 1 and its files, unsigned. */
export function externalRowDirectory(
  parent: string,
  files: Readonly<Record<string, string>>,
  entry = 'row.mjs',
): string {
  const root = realpathSync(mkdtempSync(join(parent, 'external-row-')))
  const listed: Record<string, string> = {}
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
    listed[path] = createHash('sha256').update(text).digest('hex')
  }
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ format: 1, entry, files: listed }))
  return root
}

/** The entry of an external row: its declaration, and a plugin that injects what it requires and runs `apply`. */
export function externalRowSource(options: {
  row: string
  requires: Readonly<Record<string, string>>
  provides?: readonly string[]
  apply?: string
}): string {
  const declaration = {
    row: options.row,
    provides: options.provides ?? [],
    requires: options.requires,
  }
  return `export function row() {
  return {
    declaration: ${JSON.stringify(declaration)},
    plugin: {
      name: ${JSON.stringify(options.row)},
      inject: ${JSON.stringify(Object.keys(options.requires))},
      apply(ctx, config) { ${options.apply ?? ''} },
    },
  }
}
`
}
