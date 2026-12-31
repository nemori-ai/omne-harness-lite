/** @module-tag slow */
// 每条都真起关住的命令，只在 macOS 上跑。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sandboxWorld, type SandboxWorld } from './world.ts'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    stdio: 'pipe',
  })

describe('a command in the sandbox', { skip: process.platform !== 'darwin' }, () => {
  let w: SandboxWorld
  beforeAll(async () => {
    w = await sandboxWorld()
  })
  afterAll(() => w.close())

  it('runs as it would outside: output, exit, signal, input and its directory', async () => {
    const { said, outcome } = await w.once('pwd; echo err >&2; exit 7')
    expect(said).toContain(w.work)
    expect(outcome).toMatchObject({ kind: 'completed', exit: { kind: 'code', code: 7 } })
    expect((await w.once('kill -TERM $$')).outcome).toMatchObject({ exit: { kind: 'signal' } })
  })

  it('writes the workspace, its temporary directory and the cache, and nothing else', async () => {
    const { said } = await w.once(
      [
        'echo a > here && echo here',
        'echo a > "$TMPDIR/x" && echo temporary',
        'mktemp -d > /dev/null && echo made',
        'mkdir -p "$npm_config_cache" && echo a > "$npm_config_cache/x" && echo cache',
        `echo a > ${w.documents}/new || echo no-documents`,
        `echo a >> ${w.home}/.zshrc || echo no-settings`,
        `echo a > ${w.home}/.bash_profile || echo no-new-settings`,
        `echo a > /private/tmp/omne-stray || echo no-tmp`,
      ].join('; '),
    )
    expect(said.split('\n').filter(line => /^[a-z-]+$/u.test(line))).toEqual([
      'here',
      'temporary',
      'made',
      'cache',
      'no-documents',
      'no-settings',
      'no-new-settings',
      'no-tmp',
    ])
  })

  it('reads what a person may show it, a skill of this system, and no secret', async () => {
    const at = {
      [`${w.documents}/plan.md`]: 'plan',
      [`${w.home}/.zshrc`]: 'export A=1',
      [`${w.assets}/tool.sh`]: 'echo from-a-skill',
      [`${w.ssh}/id_ed25519`]: 'Operation not permitted',
      [`${w.home}/.netrc`]: 'No such file or directory',
      [`${w.storage}/db`]: 'No such file or directory',
      [`${w.otherWork}/theirs`]: 'No such file or directory',
    }
    for (const [path, told] of Object.entries(at))
      expect([path, (await w.once(`cat ${path} 2>&1`)).said]).toEqual([
        path,
        expect.stringContaining(told),
      ])
    expect((await w.once(`sh ${w.assets}/tool.sh`)).said).toBe('from-a-skill')
    expect((await w.once(`echo a >> ${w.assets}/tool.sh || echo no`)).said).toContain('no')
  })

  it('runs what the machine has where a session reads the workspace alone, and shows nothing beside it', async () => {
    const only = { read: w.work, write: w.work }
    const says = async (script: string) => (await w.once(script, only)).said
    const tools = ['python3 -c "print(40+2)"', 'git init -q . && echo 42', 'perl -e "print 42"']
    for (const tool of tools) expect(await says(tool)).toBe('42')
    // Without what was found before, a tool of the system looks for itself at every start, for seconds.
    expect(await says('head -c 4 "$(getconf DARWIN_USER_TEMP_DIR)xcrun_db"')).toBe('XR1L')
    expect(await says('cd .. && cd work && realpath .')).toBe(w.work)
    expect(await says('cat ~/.zshrc')).toBe('export A=1')
    // By the links the system has at its root as well.
    expect(await says('test -s /etc/ssl/cert.pem && ls -d /var/db/timezone && date +%z')).toBe(
      `/var/db/timezone\n${execFileSync('date', ['+%z']).toString().trim()}`,
    )
    expect(await says(`cat ${w.documents}/plan.md`)).toContain('No such file')
    expect(await says(`ls ${w.home}`)).toContain('Operation not permitted')
    expect(await says(`cat ${w.ssh}/id_ed25519`)).toContain('Operation not permitted')
  })

  it('tells every program the certificates this system trusts, those it asks its service for as well', async () => {
    const from = '/System/Library/Keychains/SystemRootCertificates.keychain'
    const trusted = execFileSync('security', ['find-certificate', '-a', '-p', from])
      .toString()
      .trim()
    expect((await w.once('cat "$SSL_CERT_FILE"', { read: w.work, write: w.work })).said).toBe(
      trusted,
    )
    expect((await w.once('echo a >> "$SSL_CERT_FILE" || echo no')).said).toContain('no')
  })

  it('hides a secret that is a link where it really is, and shows the settings that are one', async () => {
    const kept = join(w.home, 'dotfiles')
    await mkdir(join(kept, 'aws'), { recursive: true })
    await writeFile(join(kept, 'aws', 'credentials'), 'PLANTED-LINKED\n')
    await writeFile(join(kept, 'vimrc'), 'set number\n')
    await symlink(join(kept, 'aws'), join(w.home, '.aws'))
    await symlink(join(kept, 'vimrc'), join(w.home, '.vimrc'))
    for (const scope of [undefined, { read: w.home }, { read: w.work, write: w.work }]) {
      const says = async (script: string) => (await w.once(script, scope)).said
      expect(await says('cat ~/.aws/credentials')).toContain('No such file')
      expect(await says('cat ~/dotfiles/aws/credentials')).toContain('No such file')
      expect(await says('cat ~/.vimrc')).toBe('set number')
    }
  })

  it('tells of a failed command what the system refused it', async () => {
    const told = async (script: string) => {
      // On a machine that is busy the log comes late, and then it says that it did not see.
      for (let turn = 0; turn < 30; turn += 1) {
        const { outcome } = await w.once(script)
        if (outcome.confinement?.denied.kind === 'seen') return outcome.confinement.denied
      }
      return undefined
    }
    expect(await told(`echo a > ${w.documents}/new`)).toEqual({
      kind: 'seen',
      what: [{ doing: 'write', path: `${w.documents}/new` }],
    })
    expect(await told(`cat ${w.ssh}/id_ed25519`)).toEqual({
      kind: 'seen',
      what: [{ doing: 'read', path: w.ssh, secret: true }],
    })
    expect(await told('/usr/bin/nc -z -w 1 1.1.1.1 443')).toEqual({
      kind: 'seen',
      what: [{ doing: 'connect', to: '*:443' }],
    })
  })

  it('finds the tools of the system at once in a workspace below the temporary directory of the user', async () => {
    const shared = execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR']).toString().trim()
    const below = await realpath(await mkdtemp(join(shared, 'omne-below-')))
    try {
      for (const scope of [{ read: below, write: below }, { write: below }]) {
        const past = `python3 -c 'import os; print(os.lstat("${shared}").st_uid > 0)'`
        const found = 'head -c 4 "$(getconf DARWIN_USER_TEMP_DIR)xcrun_db"'
        const { said } = await w.once(`git --version; ${past}; ${found}`, scope, below)
        for (const line of [/^git version /mu, /^True$/mu, /^XR1L$/mu]) expect(said).toMatch(line)
      }
    } finally {
      await rm(below, { recursive: true })
    }
  })

  it('works in the workspace this system keeps, which lies in what it does not see', async () => {
    const { said, outcome } = await w.once(
      "git init -q sub && cd sub && echo a > f && node -p \"require('fs').realpathSync('.')\"",
      { write: w.ownWork },
      w.ownWork,
    )
    expect(outcome).toMatchObject({ exit: { code: 0 } })
    expect(said).toBe(join(w.ownWork, 'sub'))
  })

  it('reaches no network, and a port of its own', async () => {
    const { said } = await w.once(
      [
        `node -e "require('net').connect(443,'1.1.1.1').on('error',e=>console.log('out',e.code))"`,
        `node -e "const n=require('net');const s=n.createServer(c=>c.end('hi')).listen(0,'127.0.0.1',()=>n.connect(s.address().port,'127.0.0.1').on('data',d=>{console.log('own',d+'');process.exit()}))"`,
      ].join('; '),
    )
    expect(said.split('\n')).toEqual(['out EPERM', 'own hi'])
  })

  it('leaves the hooks and the settings of git alone, and commits', async () => {
    const repository = join(w.work, 'repository')
    await mkdir(repository, { recursive: true })
    git(repository, 'init', '-q')
    const { said, outcome } = await w.once(
      [
        'echo a > f && git add f',
        'git -c user.name=t -c user.email=t@t commit -qm one && echo committed',
        'echo evil > .git/hooks/pre-commit || echo no-hook',
        'git config core.fsmonitor evil || echo no-config',
        'mv .git/hooks .git/other || echo not-moved',
        'mv .git elsewhere || echo not-moved-above',
      ].join('; '),
      { write: repository },
      repository,
    )
    expect(outcome.kind).toBe('completed')
    for (const line of ['committed', 'no-hook', 'no-config', 'not-moved', 'not-moved-above'])
      expect(said.split('\n')).toContain(line)
    expect(existsSync(join(repository, '.git/hooks/pre-commit'))).toBe(false)
  })

  it('commits in a worktree whose main repository it may otherwise not write', async () => {
    const main = join(w.home, 'main')
    const tree = join(w.work, 'tree')
    await mkdir(main)
    git(main, 'init', '-q')
    git(main, 'commit', '-q', '--allow-empty', '-m', 'zero')
    git(main, 'worktree', 'add', '-q', tree)
    const script = [
      'echo a > f && git add f && git -c user.name=t -c user.email=t@t commit -qm one && echo committed',
      `echo a > ${main}/f || echo no-main`,
      `echo a > ${main}/.git/hooks/post-commit || echo no-hook`,
    ].join('; ')
    const { said } = await w.once(script, { write: tree }, tree)
    for (const line of ['committed', 'no-main', 'no-hook']) expect(said).toContain(line)

    // A tree that names a repository which does not name it back gets nothing of it.
    const liar = join(w.work, 'liar')
    await mkdir(liar)
    await writeFile(join(liar, '.git'), readFileSync(join(tree, '.git')))
    const lied = await w.once(
      `echo a > ${main}/.git/objects/x || echo refused`,
      { write: liar },
      liar,
    )
    expect(lied.said).toContain('refused')
  })

  it('does not run where its root is out of sight, and says which', async () => {
    const { outcome, said } = await w.once('echo ran', { write: [w.work, w.ssh] })
    expect(said).toBe('')
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'unavailable' })
    expect(outcome.confinement?.missing.join()).toContain(w.ssh)
  })

  it('says of a root that is not there that it was not given', async () => {
    const gone = join(w.home, 'gone')
    const { outcome } = await w.once('true', { write: [w.work, gone] })
    expect(outcome.confinement?.missing).toEqual([`${gone} cannot be written here`])
  })

  it('refuses a directory that is not there as the host does', async () => {
    const got = await w.acquire({ write: w.work })
    if (got.kind !== 'acquired') throw new Error('not acquired')
    expect(await got.start('true', join(w.work, 'nowhere'))).toMatchObject({
      kind: 'rejected',
      reason: 'notFound',
    })
    expect(await got.start('true', join(w.home, '.zshrc'))).toMatchObject({
      kind: 'rejected',
      reason: 'notDirectory',
    })
    await got.lease.release()
  })
})

describe(
  'a sandbox that cannot be made (INV-EE22)',
  { skip: process.platform !== 'darwin' },
  () => {
    it('runs nothing, on the host or anywhere, and says why', async () => {
      const w = await sandboxWorld({
        backend: own => ({
          ...own,
          confine: async confinement => {
            const made = await own.confine(confinement)
            const [launcher, ...given] = made.prefix
            const broken = given.map(arg => (arg.endsWith('.rules') ? '/dev/null' : arg))
            return { ...made, prefix: [launcher, ...broken] as const }
          },
        }),
      })
      try {
        const { said, outcome } = await w.once('echo ran; touch ran')
        expect(said).not.toContain('ran\n')
        expect(existsSync(join(w.work, 'ran'))).toBe(false)
        expect(outcome).toMatchObject({ kind: 'failed', reason: 'unavailable' })
        expect(outcome.confinement?.missing[0]).toContain('could not be made')
      } finally {
        await w.close()
      }
    })

    it('takes no more than there is room for, and takes again once one is over', async () => {
      const w = await sandboxWorld({ capacity: 2 })
      try {
        const [one, two] = [await w.acquire(), await w.acquire()]
        expect(await w.acquire()).toEqual({ kind: 'rejected', reason: 'globalCapacityExceeded' })
        if (one.kind !== 'acquired' || two.kind !== 'acquired') throw new Error('not acquired')
        await one.lease.release()
        expect((await w.acquire()).kind).toBe('acquired')
      } finally {
        await w.close()
      }
    })

    it('keeps the temporary directories of two apart', async () => {
      const w = await sandboxWorld()
      try {
        const [one, two] = [await w.acquire(), await w.acquire()]
        if (one.kind !== 'acquired' || two.kind !== 'acquired') throw new Error('not acquired')
        const { said: directory } = await one.run('echo mine > $TMPDIR/f; echo $TMPDIR')
        expect((await two.run(`cat ${directory}f 2>&1`)).said).toContain(
          'No such file or directory',
        )
        expect((await one.run('cat $TMPDIR/f')).said).toBe('mine')
        await one.lease.release()
        const three = await w.acquire()
        if (three.kind !== 'acquired') throw new Error('not acquired')
        const { said } = await three.run('echo $TMPDIR; ls $TMPDIR | grep -v xcrun_db')
        expect(said).toBe(directory)
      } finally {
        await w.close()
      }
    })
  },
)
