import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)

export type NativeProgram =
  | Readonly<{ kind: 'ready'; path: string }>
  | Readonly<{ kind: 'missing'; missing: 'commandLineTools' | 'compile' }>

export type CompileTools = Readonly<{ cacheRoot: string; xcodeSelect: string; cc: string }>

export const COMPILE_FLAGS: readonly string[] = ['-O2', '-Wall']

const isExecutable = (path: string) =>
  access(path, constants.X_OK).then(
    () => true,
    () => false,
  )

/** Where the build of this package puts the programs it carries: only beside the built modules. */
const OWN_PROGRAMS = new URL('../macos-programs/', import.meta.url)

export type NativeProgramSource = (() => Promise<NativeProgram>) &
  Readonly<{
    /** The program found at this path did not start: it is not given again. */
    spoiled(path: string): Promise<void>
  }>

/** Finds a program for every use of it: the one this package carries, or one made here from its source, made again
 *  when the place it was made in has been cleared. */
export function nativeProgram(
  name: string,
  source: string,
  cache: string,
  programs: URL = OWN_PROGRAMS,
): NativeProgramSource {
  const carried = fileURLToPath(new URL(name, programs))
  let making: Promise<NativeProgram> | undefined
  let isCarriedGood = true
  const make = async (): Promise<NativeProgram> => {
    if (isCarriedGood && (await isExecutable(carried))) return { kind: 'ready', path: carried }
    const cacheRoot = join(tmpdir(), cache)
    const tools = { cacheRoot, xcodeSelect: '/usr/bin/xcode-select', cc: '/usr/bin/cc' }
    return compileNativeProgram(tools, name, source).catch(() => ({
      kind: 'missing',
      missing: 'compile',
    }))
  }
  const find = async () => {
    for (let isAgain = false; ; isAgain = true) {
      const current = (making ??= make())
      const found = await current
      if (found.kind === 'ready' && (isAgain || (await isExecutable(found.path)))) return found
      if (making === current) making = undefined
      if (found.kind === 'missing') return found
    }
  }
  const spoiled = async (path: string) => {
    making = undefined
    if (path === carried) isCarriedGood = false
    else await rm(path, { force: true })
  }
  return Object.assign(find, { spoiled })
}

export async function compileNativeProgram(
  tools: CompileTools,
  name: string,
  sourceText: string,
): Promise<NativeProgram> {
  const digest = createHash('sha256').update(sourceText).digest('hex')
  const cache = join(tools.cacheRoot, digest)
  const executable = join(cache, name)
  if (await isExecutable(executable)) return { kind: 'ready', path: executable }
  try {
    await run(tools.xcodeSelect, ['-p'], { timeout: 10_000 })
  } catch {
    return { kind: 'missing', missing: 'commandLineTools' }
  }
  await mkdir(cache, { recursive: true, mode: 0o700 })
  const stage = await mkdtemp(join(cache, 'compile-'))
  try {
    const source = join(stage, `${name}.c`)
    const result = join(stage, name)
    await writeFile(source, sourceText)
    try {
      await run(tools.cc, [...COMPILE_FLAGS, '-o', result, source], {
        timeout: 60_000,
        maxBuffer: 256 * 1024,
      })
    } catch {
      return { kind: 'missing', missing: 'compile' }
    }
    const made = await open(result, 'r')
    try {
      await made.sync()
    } finally {
      await made.close()
    }
    try {
      await rename(result, executable)
    } catch (error) {
      try {
        await access(executable)
      } catch {
        throw error
      }
    }
    return { kind: 'ready', path: executable }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
