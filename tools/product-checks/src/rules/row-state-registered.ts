import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'
import ts from '@typescript/typescript6'
import type { Rule, SourceFile, Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'

export type RegisteredStateItem = Readonly<{
  name: string
  kind: string
  scope: string
  scenario: string
}>

export type RowLocalityEntry = Readonly<{
  row: string
  states: readonly RegisteredStateItem[]
}>

type AaRowsSnapshot = Readonly<{
  rows: readonly string[]
  locality?: readonly RowLocalityEntry[] | null
}>

const ROW_SOURCE = /^apps\/harness-server\/src\/rows\/([^/]+)\/.+\.ts$/u
const LOCAL_IMPL_SOURCE =
  /^packages\/[^/]+\/[^/]+-(?:local|host-local|access|sql|sqlite|provider|node|program|tiktoken)\/src\/.+\.ts$/u
const COLLECTION_CTORS = new Set(['Map', 'Set'])
const VALID_KINDS = new Set(['视图', '活体', '作业', '信号', '上限', '进程自己的', '固定的'])

function isFunctionLike(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  )
}

function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
  let cur: ts.Node | undefined = node.parent
  while (cur !== undefined) {
    if (isFunctionLike(cur)) return cur
    cur = cur.parent
  }
  return undefined
}

function isNewCollection(expr: ts.Expression | undefined): boolean {
  if (expr === undefined) return false
  const unwrapped =
    ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) ? expr.expression : expr
  if (!ts.isNewExpression(unwrapped)) return false
  return ts.isIdentifier(unwrapped.expression) && COLLECTION_CTORS.has(unwrapped.expression.text)
}

function isCapturedOrRowTopScope(
  decl: ts.VariableDeclaration,
  fn: ts.FunctionLikeDeclaration,
): boolean {
  if (!ts.isIdentifier(decl.name)) return false
  const targetName = decl.name.text
  if (
    (ts.isMethodDeclaration(fn) || ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) &&
    fn.name !== undefined &&
    ts.isIdentifier(fn.name) &&
    (fn.name.text === 'body' || fn.name.text === 'apply')
  ) {
    return true
  }
  if (
    ts.isPropertyAssignment(fn.parent) &&
    ts.isIdentifier(fn.parent.name) &&
    (fn.parent.name.text === 'body' || fn.parent.name.text === 'apply')
  ) {
    return true
  }
  let captured = false
  visitSyntax(fn, inner => {
    if (captured) return
    if (inner === decl.name || !ts.isIdentifier(inner) || inner.text !== targetName) return
    if (ts.isPropertyAccessExpression(inner.parent) && inner.parent.name === inner) return
    if (ts.isPropertyAssignment(inner.parent) && inner.parent.name === inner) return
    const innerFn = enclosingFunction(inner)
    if (innerFn !== undefined && innerFn !== fn) {
      captured = true
    }
  })
  return captured
}

export type CollectionSite = Readonly<{
  name: string
  index: number
}>

export function scanPersistentCollections(file: SourceFile): CollectionSite[] {
  const syntax = syntaxOf(file)
  const found: CollectionSite[] = []
  visitSyntax(syntax, node => {
    if (ts.isPropertyDeclaration(node) && isNewCollection(node.initializer)) {
      const rawName = node.name.getText(syntax).replace(/^#/, '')
      found.push({ name: rawName, index: node.getStart(syntax) })
      return
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      isNewCollection(node.initializer)
    ) {
      const fn = enclosingFunction(node)
      if (fn === undefined || isCapturedOrRowTopScope(node, fn)) {
        found.push({ name: node.name.text, index: node.getStart(syntax) })
      }
    }
  })
  return found
}

function buildWorkspacePackageMap(byPath: ReadonlyMap<string, SourceFile>): Map<string, string> {
  const pkgMap = new Map<string, string>()
  for (const path of byPath.keys()) {
    const m = /^packages\/[^/]+\/([^/]+)\/src\/(index|cordis|cordis\/index)\.ts$/u.exec(path)
    if (m === null) continue
    const pkg = `@omne-harness/${m[1]!}`
    const sub = m[2]!
    pkgMap.set(sub === 'index' ? pkg : `${pkg}/cordis`, path)
  }
  return pkgMap
}

function resolveImportTarget(
  fromPath: string,
  specifier: string,
  pkgMap: ReadonlyMap<string, string>,
  byPath: ReadonlyMap<string, SourceFile>,
): string | undefined {
  const ws = pkgMap.get(specifier)
  if (ws !== undefined) return ws
  if (specifier.startsWith('.')) {
    const base = normalize(join(dirname(fromPath), specifier)).replace(/\.js$/u, '.ts')
    if (byPath.has(base)) return base
    if (!base.endsWith('.ts') && byPath.has(`${base}.ts`)) return `${base}.ts`
    if (!base.endsWith('.ts') && byPath.has(`${base}/index.ts`)) return `${base}/index.ts`
  }
  return undefined
}

export function checkRowStateRegistered(
  files: readonly SourceFile[],
  snapshot: AaRowsSnapshot | null,
): Violation[] {
  if (snapshot?.locality === undefined || snapshot.locality === null) return []
  const out: Violation[] = []
  const byPath = new Map(files.map(f => [f.path, f]))
  const pkgMap = buildWorkspacePackageMap(byPath)

  const rowIdToDir = new Map<string, string>([['tool-runtime', 'tool-hitl']])
  const dirToRowIds = new Map<string, Set<string>>([
    ['tool-hitl', new Set(['tool-runtime'])],
    ['browser', new Set(['execution-host'])],
    ['computer', new Set(['execution-host'])],
  ])
  for (const file of files) {
    const m = ROW_SOURCE.exec(file.path)
    if (m === null) continue
    const dir = m[1]!
    for (const hit of file.text.matchAll(/\brow:\s*['"]([a-z0-9-]+)['"]/gu)) {
      const rid = hit[1]!
      rowIdToDir.set(rid, dir)
      const set = dirToRowIds.get(dir) ?? new Set<string>()
      set.add(rid)
      dirToRowIds.set(dir, set)
    }
  }

  const rowAllowedNames = new Map<string, Set<string>>()
  for (const entry of snapshot.locality) {
    for (const s of entry.states) {
      if (!VALID_KINDS.has(s.kind)) {
        out.push({
          rule: 'row-state-registered',
          path: 'apps/harness-server/src/s0/aa-rows.json',
          line: 1,
          message: `行 ${entry.row} 的状态 ${s.name} 种类「${s.kind}」不在许可集合内`,
        })
      }
    }
    const bucket = rowAllowedNames.get(entry.row) ?? new Set<string>()
    for (const s of entry.states) bucket.add(s.name)
    rowAllowedNames.set(entry.row, bucket)
  }

  const dirAllowedNames = new Map<string, Set<string>>()
  for (const [dir, rids] of dirToRowIds) {
    const bucket = dirAllowedNames.get(dir) ?? new Set<string>()
    for (const rid of rids) {
      for (const name of rowAllowedNames.get(rid) ?? []) bucket.add(name)
    }
    dirAllowedNames.set(dir, bucket)
  }
  for (const [rid, names] of rowAllowedNames) {
    if (!dirAllowedNames.has(rid)) dirAllowedNames.set(rid, new Set(names))
  }

  const fileOwners = new Map<string, Set<string>>()
  const queue: Array<{ path: string; dir: string; depth: number }> = []

  for (const file of files) {
    const m = ROW_SOURCE.exec(file.path)
    if (m === null) continue
    const dir = m[1]!
    if (dir === 'work-unit') continue
    const owners = fileOwners.get(file.path) ?? new Set<string>()
    owners.add(dir)
    fileOwners.set(file.path, owners)
    queue.push({ path: file.path, dir, depth: 0 })
  }

  while (queue.length > 0) {
    const { path, dir, depth } = queue.shift()!
    if (depth >= 3) continue
    const file = byPath.get(path)
    if (file === undefined) continue
    const syntax = syntaxOf(file)
    for (const stmt of syntax.statements) {
      if (
        (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
        stmt.moduleSpecifier !== undefined &&
        ts.isStringLiteralLike(stmt.moduleSpecifier)
      ) {
        const target = resolveImportTarget(file.path, stmt.moduleSpecifier.text, pkgMap, byPath)
        if (target === undefined) continue
        const inSameRow = ROW_SOURCE.exec(target)?.[1] === dir
        if (!inSameRow && !LOCAL_IMPL_SOURCE.test(target)) continue
        const targetFile = byPath.get(target)
        if (targetFile === undefined) continue
        const owners = fileOwners.get(target) ?? new Set<string>()
        if (!owners.has(dir)) {
          owners.add(dir)
          fileOwners.set(target, owners)
          queue.push({ path: target, dir, depth: depth + 1 })
        }
      }
    }
  }

  for (const [path, dirs] of fileOwners) {
    const file = byPath.get(path)
    if (file === undefined) continue
    const sites = scanPersistentCollections(file)
    for (const site of sites) {
      const covered = [...dirs].some(dir => dirAllowedNames.get(dir)?.has(site.name) === true)
      if (!covered) {
        out.push({
          rule: 'row-state-registered',
          path: file.path,
          line: lineAt(file.text, site.index),
          message: `未登记的内存状态集合 \`${site.name}\`（关联行目录：${[...dirs].sort().join(', ')}）；请在 application-assembly.md「内存状态登记」登记种类、范围与场景并重新生成 aa-rows.json`,
        })
      }
    }
  }

  return out
}

export const rowStateRegistered: Rule = {
  id: 'row-state-registered',
  source: 'docs/architecture/deployment/single-machine.md#多工作进程的协调（W3-4）',
  description:
    '行与它导入的本机实现里模块级与闭包级的可变集合（Map、Set）都登记在行表的内存状态登记中',
  check(files) {
    const first = files[0]
    if (first === undefined) return []
    const inMem = files.find(f => f.path === 'apps/harness-server/src/s0/aa-rows.json')
    if (inMem !== undefined) {
      return checkRowStateRegistered(files, JSON.parse(inMem.text) as AaRowsSnapshot)
    }
    let root = process.env['OMNE_SUBJECT_ROOT'] ?? resolve('.')
    while (!existsSync(join(root, 'apps/harness-server/src/s0/aa-rows.json'))) {
      const parent = dirname(root)
      if (parent === root) return []
      root = parent
    }
    const rowsJsonPath = join(root, 'apps/harness-server/src/s0/aa-rows.json')
    const snapshot = JSON.parse(readFileSync(rowsJsonPath, 'utf8')) as AaRowsSnapshot
    return checkRowStateRegistered(files, snapshot)
  },
}
