import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  cp,
  link,
  lstat,
  mkdtemp,
  readdir,
  readlink,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawn } from 'node:child_process'

/** The Node the repository asks for (`engines`): this major or a later one. */
const nodeMajor = 24
const pnpmVersion = '12.18.0'

/** On Windows pnpm must be a pnpm.exe on PATH: Node cannot start the pnpm.cmd shim without a shell. */
function commandOf(command: string): string {
  if (process.platform !== 'win32' || command !== 'pnpm') return command
  for (const directory of (process.env['PATH'] ?? process.env['Path'] ?? '').split(delimiter)) {
    const exe = join(directory, 'pnpm.exe')
    if (directory !== '' && existsSync(exe)) return exe
  }
  throw new Error('pnpm.exe not found on PATH: install pnpm 12 standalone or with mise')
}
export type Entry =
  | { path: string; kind: 'file'; sha256: string }
  | { path: string; kind: 'link'; target: string }
export interface PackagingRuntime {
  run(command: string, args: readonly string[], cwd: string): Promise<void>
  output(text: string): Promise<void>
}
export async function digest(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
function inside(root: string, path: string): boolean {
  const child = relative(root, path)
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`))
}
export async function inventory(directory: string): Promise<Entry[]> {
  const root = await realpath(directory),
    entries: Entry[] = []
  async function walk(path: string): Promise<void> {
    for (const name of (await readdir(path)).sort()) {
      const file = join(path, name),
        stat = await lstat(file),
        key = relative(root, file).split(sep).join('/')
      if (stat.isSymbolicLink()) {
        const target = await readlink(file)
        if (isAbsolute(target) || !inside(root, await realpath(file)))
          throw new Error('unsafe-artifact-link')
        entries.push({ path: key, kind: 'link', target })
      } else if (stat.isDirectory()) await walk(file)
      else if (stat.isFile()) entries.push({ path: key, kind: 'file', sha256: await digest(file) })
      else throw new Error('unsafe-artifact-file')
    }
  }
  await walk(root)
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
export const runtime: PackagingRuntime = {
  run: (command, args, cwd) =>
    new Promise((yes, no) => {
      const child = spawn(commandOf(command), [...args], {
        cwd,
        stdio: ['ignore', 2, 2],
        env:
          command === 'tar'
            ? { PATH: process.env['PATH'] ?? '/usr/bin:/bin', LC_ALL: 'C', COPYFILE_DISABLE: '1' }
            : process.env,
      })
      child.once('error', no)
      child.once('close', code => (code === 0 ? yes() : no(new Error('packaging-command-failed'))))
    }),
  output: text =>
    new Promise((yes, no) => process.stdout.write(text, error => (error ? no(error) : yes()))),
}
/** A directory built apart from the member: each `build` runs at the root, then `from` is copied to `to` in the app. */
export type Alongside = Readonly<{
  build: readonly (readonly string[])[]
  from: string
  to: string
}>

export interface ArtifactDefinition {
  readonly member: string
  readonly stagingPrefix: string
  readonly format: string
  readonly version: string
  readonly readme: string
  readonly verifyScript?: string
  readonly alongside?: readonly Alongside[]
}
/** Builds the member and deploys it with its production dependencies into `app`, which must not exist yet. */
export async function stageArtifact(
  root: string,
  app: string,
  definition: ArtifactDefinition,
  io: PackagingRuntime = runtime,
): Promise<{ buildId: string }> {
  const inputs = ['pnpm-lock.yaml', 'pnpm-workspace.yaml']
  const before = await Promise.all(inputs.map(p => digest(join(root, p))))
  await io.run('pnpm', ['--filter', definition.member + '...', 'run', 'build'], root)
  await io.run(
    'pnpm',
    [
      '--filter',
      definition.member,
      '--config.inject-workspace-packages=true',
      '--config.minimum-release-age=0',
      'deploy',
      '--prod',
      '--offline',
      app,
    ],
    root,
  )
  for (const each of definition.alongside ?? []) {
    for (const args of each.build) await io.run('pnpm', args, root)
    await cp(join(root, each.from), join(app, each.to), {
      recursive: true,
      verbatimSymlinks: true,
      errorOnExist: true,
      force: false,
    })
  }
  await inventory(app)
  if (definition.verifyScript)
    await io.run('node', ['--input-type=module', '--eval', definition.verifyScript], app)
  await rm(join(app, 'README.md'), { force: true })
  await writeFile(join(app, 'README.md'), definition.readme, { flag: 'wx' })
  for (const name of ['BUILD_ID', 'build-info.json']) {
    try {
      await lstat(join(app, name))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    throw new Error('reserved-artifact-path')
  }
  const files = await inventory(app)
  const buildId = createHash('sha256').update(JSON.stringify(files)).digest('hex')
  await writeFile(join(app, 'BUILD_ID'), `${buildId}\n`, { flag: 'wx' })
  await writeFile(
    join(app, 'build-info.json'),
    `${JSON.stringify({ format: definition.format, version: definition.version, node: process.versions.node, pnpm: pnpmVersion, buildId, files }, null, 2)}\n`,
    { flag: 'wx' },
  )
  const after = await Promise.all(inputs.map(p => digest(join(root, p))))
  if (before.some((hash, i) => hash !== after[i])) throw new Error('build-input-changed')
  return { buildId }
}

export async function packageArtifact(
  root: string,
  target: string,
  definition: ArtifactDefinition,
  io: PackagingRuntime = runtime,
): Promise<{ path: string; sha256: string; buildId: string }> {
  const output = resolve(target)
  if (!output.endsWith('.tar.gz')) throw new Error('expected-tar-gz-output')
  const staging = await mkdtemp(join(dirname(output), definition.stagingPrefix))
  try {
    const { buildId } = await stageArtifact(root, join(staging, 'app'), definition, io)
    const archive = join(staging, 'app.tar.gz')
    await io.run('tar', ['-czf', 'app.tar.gz', 'app'], staging)
    const sha256 = await digest(archive)
    await link(archive, output)
    // After this point the output is valid even if reporting or staging cleanup fails.
    const result = { path: output, sha256, buildId }
    await io.output(`${JSON.stringify(result)}\n`)
    return result
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
export async function runPackaging(
  root: string,
  args: readonly string[],
  definition: ArtifactDefinition,
): Promise<void> {
  if (Number(process.versions.node.split('.')[0]) < nodeMajor || args.length !== 1)
    throw new Error('toolchain-or-arguments-invalid')
  const version = await new Promise<string>((yes, no) => {
    const child = spawn('pnpm', ['--version'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
    let result = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (text: string) => {
      result += text
    })
    child.once('error', no)
    child.once('close', code =>
      code === 0 ? yes(result.trim()) : no(new Error('pnpm-unavailable')),
    )
  })
  if (version !== pnpmVersion) throw new Error('pnpm-version-mismatch')
  await packageArtifact(root, args[0]!, definition)
}

export const versionManifestFile = 'manifest.json'
export const versionSignatureFile = 'manifest.sig'

/** Writes the manifest of a version directory and its Ed25519 signature. The key is the caller's. */
export async function signVersion(
  directory: string,
  options: { readonly entry: string; readonly privateKey: string | KeyObject },
): Promise<{ manifest: string; signature: string }> {
  const listed = (await inventory(directory)).filter(
    entry => entry.path !== versionManifestFile && entry.path !== versionSignatureFile,
  )
  const files: Record<string, string> = {}
  for (const entry of listed) {
    if (entry.kind !== 'file') throw new Error('version-directory-has-link')
    files[entry.path] = entry.sha256
  }
  if (!Object.hasOwn(files, options.entry)) throw new Error('version-entry-not-a-file')
  const manifest = `${JSON.stringify({ format: 1, entry: options.entry, files }, null, 2)}\n`
  const key =
    typeof options.privateKey === 'string'
      ? createPrivateKey(options.privateKey)
      : options.privateKey
  const signature = sign(null, Buffer.from(manifest), key).toString('base64')
  await writeFile(join(directory, versionManifestFile), manifest)
  await writeFile(join(directory, versionSignatureFile), `${signature}\n`)
  return { manifest, signature }
}
