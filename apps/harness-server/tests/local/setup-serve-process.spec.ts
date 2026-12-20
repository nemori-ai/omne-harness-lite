// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cliBin, distributionPath, freePort, killTree, serverBin } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'
import { vaultHolds } from '../support/vault-probe.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'setup-serve-')))
// The processes run with this directory as their home, so on macOS it gets a keychain of its own.
prepareKeychain(root)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const PROTECTED = process.platform === 'darwin'

type Outcome = { code: number | null; stdout: string; stderr: string }

function envFor(serverHome: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: root,
    USERPROFILE: root,
    OMNE_SERVER_HOME: serverHome,
    NO_COLOR: '1',
  }
  for (const name of ['SystemRoot', 'SystemDrive', 'TEMP', 'TMP', 'LOCALAPPDATA'])
    if (process.env[name] !== undefined) env[name] = process.env[name]
  return env
}

function run(
  bin: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  input = '',
): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: root, env })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

const sentinel = () => ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')

function serveWithoutArguments(
  env: NodeJS.ProcessEnv,
  during: () => Promise<void>,
): Promise<Outcome & { duringError?: unknown }> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [serverBin, 'serve', '--stop-on-stdin-close'], {
      cwd: root,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let started = false
    let duringError: unknown
    const timer = setTimeout(() => killTree(child), 90_000)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      if (!started && stdout.includes('"kind":"startup-result"')) {
        started = true
        void during()
          .catch((error: unknown) => {
            duringError = error
          })
          .finally(() => child.stdin.end())
      }
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, ...(duringError === undefined ? {} : { duringError }) })
    })
  })
}

describe('setup, then serve without arguments', () => {
  it('reaches ready, serves the CLI on the configured port, stops with exit 0, and leaks no key', async () => {
    const home = join(root, 'omne-a')
    const env = envFor(home)
    const port = await freePort()
    const key = sentinel()

    const envKey = sentinel()
    const setup = await run(
      serverBin,
      ['setup', '--port', String(port)],
      { ...env, OPENROUTER_API_KEY: envKey },
      `${key}\n`,
    )
    expect(setup.code, setup.stderr).toBe(0)
    expect(setup.stdout).toContain(`address      http://127.0.0.1:${String(port)}`)

    const cliHome = join(root, 'cli-home')
    mkdirSync(cliHome)
    let register: Outcome | undefined
    const served = await serveWithoutArguments(env, async () => {
      register = await run(
        cliBin,
        ['register', '--login-identifier', 'setup-flow'],
        { ...env, OMNE_HOME: cliHome },
        'a-test-password\n',
      )
    })
    expect(served.duringError).toBeUndefined()
    expect(served.code, served.stderr).toBe(0)
    const startup = served.stdout
      .split('\n')
      .filter(line => line.startsWith('{'))
      .map(line => JSON.parse(line) as Record<string, unknown>)
      .find(record => record['kind'] === 'startup-result')
    expect(startup).toMatchObject({ profile: 'daemon', accepting: true })
    expect(served.stderr).toContain(`serve: accepting on http://127.0.0.1:${String(port)}`)
    expect(register?.code, register?.stderr).toBe(0)
    expect(JSON.parse(register?.stdout ?? '{}')).toMatchObject({ outcome: 'succeeded' })

    const settings = readFileSync(join(home, 'config', 'server.json'), 'utf8')
    for (const text of [
      settings,
      setup.stdout,
      setup.stderr,
      served.stdout,
      served.stderr,
      register?.stdout ?? '',
      register?.stderr ?? '',
    ]) {
      expect(text).not.toContain(key)
      expect(text).not.toContain(envKey)
    }
    const vault = join(home, 'state', 'model-vault.json')
    expect(vaultHolds(env, vault, key)).toBe(true)
    expect(readFileSync(vault, 'utf8').includes(key)).toBe(!PROTECTED)
    expect(setup.stdout).toContain(
      PROTECTED
        ? 'protection   the credential store of this system keeps the master key of the vault'
        : 'protection   none:',
    )
  })

  it('--replace-credential puts the new key into the vault through the process', async () => {
    const home = join(root, 'omne-b')
    const env = envFor(home)
    const first = sentinel()
    const second = sentinel()
    expect((await run(serverBin, ['setup'], env, `${first}\n`)).code).toBe(0)
    const kept = await run(serverBin, ['setup'], env, `${second}\n`)
    expect(kept.code).toBe(0)
    const vault = join(home, 'state', 'model-vault.json')
    expect(vaultHolds(env, vault, first)).toBe(true)
    expect(vaultHolds(env, vault, second)).toBe(false)
    const replaced = await run(serverBin, ['setup', '--replace-credential'], env, `${second}\n`)
    expect(replaced.code, replaced.stderr).toBe(0)
    expect(vaultHolds(env, vault, second)).toBe(true)
    expect(vaultHolds(env, vault, first)).toBe(false)
    for (const key of [first, second])
      expect(readFileSync(vault, 'utf8').includes(key)).toBe(!PROTECTED && key === second)
    expect(replaced.stdout + replaced.stderr).not.toContain(second)
  })
})

describe('serve without setup', () => {
  it('says that the host is not set up and names the command, exit 2, no record', async () => {
    const home = join(root, 'omne-none')
    const out = await run(serverBin, ['serve'], envFor(home))
    expect(out).toEqual({
      code: 2,
      stdout: '',
      stderr: `serve: not set up: no state directory at ${join(home, 'state')}\nRun \`harness-server setup\` first.\n`,
    })
  })

  it('a state directory without settings is still not set up', async () => {
    const home = join(root, 'omne-state-only')
    mkdirSync(join(home, 'state'), { recursive: true })
    const out = await run(serverBin, ['serve'], envFor(home))
    expect(out.code).toBe(2)
    expect(out.stderr).toBe(
      `serve: not set up: no settings at ${join(home, 'config', 'server.json')}\nRun \`harness-server setup\` first.\n`,
    )
  })
})

describe('a distribution that still names a profile', () => {
  it('is refused before anything starts, exit 2, naming the item: there is one assembly', async () => {
    const home = join(root, 'omne-profile')
    const env = envFor(home)
    const port = String(await freePort())
    expect((await run(serverBin, ['setup', '--port', port], env, `${sentinel()}\n`)).code).toBe(0)
    const release = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
    for (const profile of ['single', 'daemon']) {
      const named = join(home, `${profile}.distribution.json`)
      writeFileSync(named, JSON.stringify({ ...release, profile }))
      const out = await run(serverBin, ['serve', '--distribution', named], env)
      expect([profile, out.code, out.stdout]).toEqual([profile, 2, ''])
      expect(out.stderr).toContain('profile')
    }
  })
})

describe('a vault that cannot be read', () => {
  it('setup exits 1 and serve exits 2 before any row loads; --replace-credential rebuilds it', async () => {
    const home = join(root, 'omne-corrupt')
    const env = envFor(home)
    expect(
      (await run(serverBin, ['setup', '--port', String(await freePort())], env, `${sentinel()}\n`))
        .code,
    ).toBe(0)
    const vault = join(home, 'state', 'model-vault.json')
    writeFileSync(vault, '{not json')

    const setup = await run(serverBin, ['setup'], env)
    expect(setup.code).toBe(1)
    expect(setup.stderr).toContain(`the model credential vault ${vault} cannot be read (corrupt)`)
    expect(setup.stdout).toBe('')

    const serve = await run(serverBin, ['serve'], env)
    expect(serve.code).toBe(2)
    expect(serve.stdout).toBe('')
    expect(serve.stderr).toContain(
      `serve: the model credential vault ${vault} cannot be read (corrupt)`,
    )
    expect(serve.stderr).toContain('harness-server setup --replace-credential')

    const key = sentinel()
    const rebuilt = await run(serverBin, ['setup', '--replace-credential'], env, `${key}\n`)
    expect(rebuilt.code, rebuilt.stderr).toBe(0)
    expect(vaultHolds(env, vault, key)).toBe(true)
    expect(readFileSync(vault, 'utf8').includes(key)).toBe(!PROTECTED)
  })

  it.runIf(PROTECTED)(
    'a process whose home holds no keychain builds no vault, and cannot serve one whose master key it cannot read',
    async () => {
      const bare = realpathSync(mkdtempSync(join(tmpdir(), 'setup-serve-bare-')))
      try {
        const none = join(bare, 'omne')
        const refused = await run(
          serverBin,
          ['setup', '--port', String(await freePort())],
          { ...envFor(none), HOME: bare },
          `${sentinel()}\n`,
        )
        expect(refused.code).toBe(1)
        expect(refused.stderr).toContain('model credential not stored: the credential store')
        expect(existsSync(join(none, 'state', 'model-vault.json'))).toBe(false)

        const home = join(root, 'omne-key')
        const env = envFor(home)
        const key = sentinel()
        expect((await run(serverBin, ['setup'], env, `${key}\n`)).code).toBe(0)
        const vault = join(home, 'state', 'model-vault.json')
        const before = readFileSync(vault, 'utf8')
        const serve = await run(serverBin, ['serve'], { ...env, HOME: bare })
        expect(serve.code).toBe(2)
        expect(serve.stdout).toBe('')
        expect(serve.stderr).toContain(`the model credential vault ${vault} cannot be read (key)`)
        expect(readFileSync(vault, 'utf8')).toBe(before)
        expect(vaultHolds(env, vault, key)).toBe(true)
      } finally {
        rmSync(bare, { recursive: true, force: true })
      }
    },
  )
})
