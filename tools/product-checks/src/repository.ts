import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, dirname, resolve } from 'node:path'
import { isLegacyDirectory } from '@omne-harness/repo-toolchain/core/check-scope'
import ts from '@typescript/typescript6'
import type { SourceFile } from '@omne-harness/repo-toolchain/core/rule'
import { sessionSeedBoundary, sessionMappingImmutable } from './rules/session-seed.ts'
import { sessionCatalogBoundary } from './rules/session-catalog.ts'
import { registryInputBoundary } from './rules/registry-input-boundary.ts'
import { evaluationPublicationBoundary } from './rules/evaluation-publication-boundary.ts'
import { manifestImmutable } from './rules/manifest-immutable.ts'
import { registryHistoryBoundary } from './rules/registry-history-boundary.ts'
import { syntaxImports, syntaxOf } from '@omne-harness/repo-toolchain/core/syntax'
import { modelCredentialBoundary } from './rules/model-credential-boundary.ts'
import { testTempPhysicalPath } from './rules/test-temp-physical-path.ts'
import { assetCategoryNames } from './rules/asset-category-names.ts'
import { officialPluginNamedOnce } from './rules/official-plugin-named-once.ts'
import { onePlatformTable } from './rules/one-platform-table.ts'
import { evaluationNotProductSource } from './rules/evaluation-not-product-source.ts'
import { oneHandover } from './rules/one-handover.ts'
import { outputLimitOwner } from './rules/output-limit-owner.ts'
import { rowStateRegistered } from './rules/row-state-registered.ts'
import { heldLimitsRegistered } from './rules/held-limits-registered.ts'
import { experimentsReviewed } from './rules/experiments-reviewed.ts'
import { toolTextStandsAlone } from './rules/tool-text-stands-alone.ts'
import { tierKeepsItsFile } from './rules/tier-keeps-its-file.ts'
import { waitNoShortLimit } from './rules/wait-no-short-limit.ts'
import { modelRequestReadOnce } from './rules/model-request-read-once.ts'
import { noHostTimer } from './rules/no-host-timer.ts'

export const REPOSITORY_RULES = [
  sessionSeedBoundary,
  sessionCatalogBoundary,
  sessionMappingImmutable,
  registryInputBoundary,
  evaluationPublicationBoundary,
  manifestImmutable,
  registryHistoryBoundary,
  modelCredentialBoundary,
  testTempPhysicalPath,
  waitNoShortLimit,
  assetCategoryNames,
  onePlatformTable,
  evaluationNotProductSource,
  outputLimitOwner,
  rowStateRegistered,
  heldLimitsRegistered,
  experimentsReviewed,
  modelRequestReadOnce,
  oneHandover,
  toolTextStandsAlone,
  officialPluginNamedOnce,
  tierKeepsItsFile,
  noHostTimer,
] as const
export function collectRepositorySources(root: string): SourceFile[] {
  root = resolve(root)
  const sources: SourceFile[] = []
  const optionsCache = new Map<string, ts.CompilerOptions>()
  function readOptions(config: string): ts.CompilerOptions {
    const cached = optionsCache.get(config)
    if (cached !== undefined) return cached
    const parsed = ts.readConfigFile(config, ts.sys.readFile)
    if (parsed.error !== undefined)
      throw new Error(ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n'))
    const body: { extends?: string; compilerOptions?: Record<string, unknown> } = parsed.config
    let inherited: ts.CompilerOptions = {}
    if (body.extends !== undefined) inherited = readOptions(extendedConfig(config, body.extends))
    const explicit = body.compilerOptions ?? {}
    const converted = ts.convertCompilerOptionsFromJson(
      {
        ...explicit,
        ...(explicit.paths !== undefined && explicit.baseUrl === undefined ? { baseUrl: '.' } : {}),
      },
      dirname(config),
    )
    if (converted.errors.length !== 0)
      throw new Error('repository guard cannot resolve compiler aliases from invalid options')
    const options = { ...inherited, ...converted.options }
    optionsCache.set(config, options)
    return options
  }
  function extendedConfig(config: string, base: string): string {
    if (base.startsWith('.')) {
      const parent = resolve(dirname(config), base)
      return existsSync(parent) ? parent : `${parent}.json`
    }
    try {
      return createRequire(config).resolve(base)
    } catch {
      throw new Error(
        `repository guard cannot resolve the compiler configuration base ${base} from ${relative(root, config)}`,
      )
    }
  }
  function compilerOptions(full: string): ts.CompilerOptions {
    let directory = dirname(full)
    while (directory.startsWith(root)) {
      const config = ['tsconfig.json', 'tsconfig.build.json', 'tsconfig.base.json']
        .map(name => join(directory, name))
        .find(existsSync)
      if (config !== undefined) {
        return readOptions(config)
      }
      const parent = dirname(directory)
      if (parent === directory) break
      directory = parent
    }
    return { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext }
  }
  function walk(dir: string): void {
    for (const name of readdirSync(dir)) {
      if (['node_modules', 'dist', 'tmp', '.git', '.worktrees', '.meta_harness'].includes(name))
        continue
      const full = join(dir, name)
      if (statSync(full).isDirectory()) {
        if (!isLegacyDirectory(relative(root, full))) walk(full)
      } else if (/\.(?:[cm]?[jt]s|[jt]sx)$/u.test(name) || name === 'package.json') {
        const source: SourceFile = {
          path: relative(root, full).replaceAll('\\', '/'),
          text: readFileSync(full, 'utf8'),
        }
        const resolvedModules: Record<string, string> = {}
        const options = compilerOptions(full)
        for (const ref of syntaxImports(syntaxOf(source))) {
          if (ref.specifier === undefined) continue
          const alias = Object.keys(options.paths ?? {}).some(pattern => {
            const [before = '', after = ''] = pattern.split('*')
            return pattern.includes('*')
              ? ref.specifier?.startsWith(before) && ref.specifier.endsWith(after)
              : pattern === ref.specifier
          })
          if (!alias) continue
          const target = ts.resolveModuleName(ref.specifier, full, options, ts.sys).resolvedModule
          if (target !== undefined)
            resolvedModules[ref.specifier] = relative(root, target.resolvedFileName).replaceAll(
              '\\',
              '/',
            )
        }
        sources.push({ ...source, resolvedModules })
      }
    }
  }
  for (const directory of ['packages', 'apps', 'examples', 'tools', 'scripts', 'benchmarks']) {
    const full = join(root, directory)
    try {
      if (statSync(full).isDirectory()) {
        if (!isLegacyDirectory(relative(root, full))) walk(full)
      }
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
  }
  const manifest = join(root, 'package.json')
  if (existsSync(manifest))
    sources.push({ path: 'package.json', text: readFileSync(manifest, 'utf8') })
  const workspace = join(root, 'pnpm-workspace.yaml')
  if (existsSync(workspace))
    sources.push({
      path: 'pnpm-workspace.yaml',
      text: readFileSync(workspace, 'utf8'),
    })
  return sources
}
