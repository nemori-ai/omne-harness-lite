// Writes dist/entries.json: for every name this package hands out, what kind of thing it is and what it takes.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const entry = join(root, 'dist', 'index.d.ts')

const program = ts.createProgram({
  rootNames: [entry],
  options: {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    skipLibCheck: true,
    noEmit: true,
  },
})
const checker = program.getTypeChecker()
const source = program.getSourceFile(entry)
if (source === undefined)
  throw new Error(`ui-kit: ${entry} is not there; build before writing entries`)
const moduleSymbol = checker.getSymbolAtLocation(source)
if (moduleSymbol === undefined) throw new Error('ui-kit: the entry declares no module')

const PART = /=>\s*(React\.)?JSX\.Element|ReactNode|ReactElement/u

/** Exported as a type alone, whatever it is where it was declared: `export { type Name }` hands no value. */
function exportedAsType(symbol) {
  return (symbol.getDeclarations() ?? []).some(
    at => ts.isExportSpecifier(at) && (at.isTypeOnly || at.parent.parent.isTypeOnly),
  )
}

/** What one name is: a part a drawing can use, a function, a plain value, or a type alone. */
function kindOf(symbol, says) {
  if (exportedAsType(symbol)) return 'type'
  const flags = symbol.getFlags()
  if ((flags & ts.SymbolFlags.Alias) !== 0) return kindOf(checker.getAliasedSymbol(symbol), says)
  const onlyType =
    (flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface)) !== 0 &&
    (flags & (ts.SymbolFlags.Value | ts.SymbolFlags.Function)) === 0
  if (onlyType) return 'type'
  if ((flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Method)) === 0 && !says.includes('=>'))
    return 'value'
  const named = symbol.getName()
  return PART.test(says) && /^[A-Z]/u.test(named) ? 'part' : 'function'
}

function saysOf(symbol) {
  const declared = symbol.getDeclarations()?.[0]
  const resolved =
    (symbol.getFlags() & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol)
  const at = resolved.getDeclarations()?.[0] ?? declared
  if (at === undefined) return ''
  const type = checker.getTypeOfSymbolAtLocation(resolved, at)
  const printed = checker.typeToString(type, at, ts.TypeFormatFlags.NoTruncation)
  return printed === 'any' || printed === 'error' ? at.getText() : printed
}

const entries = checker
  .getExportsOfModule(moduleSymbol)
  .map(symbol => {
    const says = saysOf(symbol)
    return { name: symbol.getName(), kind: kindOf(symbol, says), says }
  })
  .sort((left, right) => (left.name < right.name ? -1 : 1))

const under = entries.map(one => ({ ...one, name: `ui.${one.name}` }))
const held = [
  { name: 'ui', kind: 'object', says: 'the parts, icons and helpers this application draws with' },
  ...under,
]
const dist = join(root, 'dist')
writeFileSync(join(dist, 'entries.js'), `export const UI_ENTRIES = ${JSON.stringify(held)}\n`)
writeFileSync(
  join(dist, 'entries.d.ts'),
  [
    "import type { HandedEntry } from './entries-kind.js'",
    'export declare const UI_ENTRIES: readonly HandedEntry[]',
    '',
  ].join('\n'),
)
writeFileSync(
  join(dist, 'entries-kind.d.ts'),
  [
    '/** One name this package hands out: what kind of thing it is, and what it takes or holds. */',
    'export type HandedEntry = Readonly<{',
    '  name: string',
    "  kind: 'part' | 'function' | 'value' | 'type' | 'object'",
    '  says: string',
    '}>',
    '',
  ].join('\n'),
)
writeFileSync(join(dist, 'entries-kind.js'), 'export {}\n')
process.stdout.write(`ui-kit entries: ${String(held.length)} names\n`)
