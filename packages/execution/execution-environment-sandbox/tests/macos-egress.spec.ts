/** @module-tag slow */
// 真的代理、真的规则、真的客户端：谁连得出去只看守卫怎样答。只在 macOS 上跑。
import { existsSync } from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  destinationOf,
  type OpenedDestination,
  type ProviderAcquireInput,
  type ReachAnswer,
} from '@omne-harness/execution-environment-contract'
import { keeping, sandboxWorld, type SandboxWorld } from './world.ts'

const OPEN = { kind: 'open', because: 'told so' } as const
const opened = (text: string): OpenedDestination => ({
  destination: destinationOf(text)!,
  by: OPEN,
})

/** Every name leads to one web server, by the proxy that stands above this machine. */
async function openOutside() {
  const listen = (server: net.Server) =>
    new Promise<number>(settle =>
      server.listen(0, '127.0.0.1', () => settle((server.address() as AddressInfo).port)),
    )
  const web = http.createServer((asked, answer) => answer.end(`hello from ${asked.headers.host}\n`))
  const port = await listen(web)
  const above = net.createServer(client => {
    client.on('error', () => undefined)
    client.once('data', () => {
      const up = net.connect(port, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 OK\r\n\r\n')
        client.pipe(up).pipe(client)
      })
      up.on('error', () => client.destroy())
      client.on('close', () => up.destroy())
    })
  })
  return {
    web: port,
    upstream: { host: '127.0.0.1', port: await listen(above), bypass: [] },
    close: () => void [web, above].forEach(server => server.close()),
  }
}

function guard(answer: (key: string) => ReachAnswer = () => OPEN) {
  const asked: string[] = []
  const reach: NonNullable<ProviderAcquireInput['reach']> = async ({ destination }) => {
    asked.push(destination.key)
    return answer(destination.key)
  }
  return { asked, reach }
}
const get = (host: string) => `curl -s -m 5 http://${host}/ || echo "failed $?"`

describe('the way out of a sandbox', { skip: process.platform !== 'darwin' }, () => {
  let outside: Awaited<ReturnType<typeof openOutside>>
  let w: SandboxWorld
  beforeAll(async () => {
    outside = await openOutside()
    w = await sandboxWorld({ capacity: 16, upstream: outside.upstream })
  })
  afterAll(async () => {
    await w.close()
    outside.close()
  })
  async function acquired(more: Parameters<SandboxWorld['acquire']>[1] = {}) {
    const got = await w.acquire({ write: w.work }, more)
    if (got.kind !== 'acquired') throw new Error(got.kind)
    return got
  }

  it('is asked for once by a command that connects many times, and tells what went', async () => {
    const { asked, reach } = guard()
    const got = await acquired({ reach })
    const { said, outcome } = await got.run(
      `for i in 1 2 3 4 5; do ${get('a.example')} & done; wait`,
    )
    expect(said.split('\n')).toEqual(Array.from({ length: 5 }, () => 'hello from a.example'))
    expect(asked).toEqual(['a.example:80'])
    expect(outcome.confinement?.reached).toMatchObject([{ to: 'a.example:80', times: 5 }])
    await got.lease.release()
  })

  it('is shut without an answer, and the report says what to do', async () => {
    const shut = { kind: 'shut', why: 'a person has to decide', next: 'name it' } as const
    const got = await acquired({ reach: guard(() => shut).reach })
    const { said, outcome } = await got.run(
      `curl -sS -m 5 https://b.example/ 2>&1; ${get('b.example')}`,
    )
    expect(said).toContain('403')
    expect(outcome.confinement?.refused).toEqual([
      { to: 'b.example:443', times: 1, why: shut.why, next: shut.next },
      { to: 'b.example:80', times: 1, why: shut.why, next: shut.next },
    ])
    await got.lease.release()
    const nobody = await acquired()
    expect((await nobody.run(get('a.example'))).said).toContain('could not be told')
    await nobody.lease.release()
  })

  it('goes by its own door whatever proxy the caller or the command names', async () => {
    const { asked, reach } = guard()
    const got = await acquired({ reach })
    const elsewhere = `http://127.0.0.1:${outside.upstream.port}`
    const env = { http_proxy: elsewhere, HTTP_PROXY: elsewhere }
    expect((await got.run(get('c.example'), undefined, env)).said).toBe('hello from c.example')
    expect(asked).toEqual(['c.example:80'])
    const own = `http_proxy=${elsewhere} ${get('c.example')}`
    expect((await got.run(own)).said).toContain('failed')
    await got.lease.release()
  })

  it('is not that of another sandbox, made before it or after', async () => {
    const one = await acquired({ reach: guard(() => ({ kind: 'shut', why: 'no' })).reach })
    const two = await acquired({ reach: guard().reach })
    const door = (await two.run('echo $http_proxy')).said
    const { said } = await one.run(`http_proxy=${door} ${get('a.example')}`)
    expect(said).toContain('failed 7')
    await two.lease.release()
    const three = await acquired({ reach: guard().reach })
    expect((await one.run(`http_proxy=${door} ${get('a.example')}`)).said).toContain('failed 7')
    await Promise.all([one.lease.release(), three.lease.release()])
  })

  it('leads to a port of this machine only when it was named, and to none of this system even then', async () => {
    const own = net.createServer()
    await new Promise<void>(settle => own.listen(0, '127.0.0.1', settle))
    const port = (own.address() as AddressInfo).port
    // Not one of this process: another system on the machine would have started it.
    const got = await acquired({ opened: [opened(`localhost:${port}`)] })
    const { said, outcome } = await got.run(`nc -z -G 2 127.0.0.1 ${port} && echo in || echo out`)
    expect(said).toBe('out')
    expect(outcome.confinement?.local).toEqual([])
    expect(outcome.confinement?.missing.join()).toContain(`port ${port} is one of this system`)
    await got.lease.release()
    own.close()

    const { spawn } = await import('node:child_process')
    const serve = `python3 -c 'import http.server,os; s=http.server.HTTPServer(("127.0.0.1",0),http.server.SimpleHTTPRequestHandler); print(s.server_port,flush=True); s.serve_forever()'`
    // Left by a shell that is gone, it belongs to nobody here.
    const shell = spawn('/bin/sh', ['-c', `${serve} & echo pid $!`], {
      cwd: w.documents,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let told = ''
    shell.stdout.on('data', data => (told += String(data)))
    await expect
      .poll(() => /pid \d+/u.test(told) && /^\d+$/mu.test(told), { timeout: 5_000 })
      .toBe(true)
    const [other, pid] = [/^\d+$/mu.exec(told)![0], /pid (\d+)/u.exec(told)![1]]
    try {
      const reachIt = `curl -s -m 3 http://127.0.0.1:${other}/plan.md || echo "failed $?"`
      expect((await w.once(reachIt)).said).toContain('failed 7')
      const named = await acquired({ opened: [opened(`localhost:${other}`)] })
      const met = await named.run(reachIt)
      expect(met.said).toBe('plan')
      expect(met.outcome.confinement?.local).toEqual([Number(other)])
      await named.lease.release()
    } finally {
      process.kill(Number(pid), 'SIGKILL')
    }
  })

  it('stays with what a terminal goes on running between calls: what was open, and nothing new', async () => {
    const line = keeping('left')
    const { asked, reach } = guard()
    const got = await acquired({ reach, retention: line.retention })
    const terminal = await got.terminalOf()
    const wait = (file: string) => `until [ -e ${file} ]; do sleep 0.05; done`
    await terminal.run(get('a.example'))
    await terminal.run(
      `( ${wait('go')}; { ${get('a.example')}; ${get('new.example')}; } > told 2>&1; mv told done ) >/dev/null 2>&1 &`,
    )
    expect((await got.lease.release()).kind).toBe('released')
    const look = await acquired()
    const { said } = await look.run(`touch go; ${wait('done')}; cat done`)
    expect(said).toContain('hello from a.example')
    expect(said).toContain('the call that started this is over')
    expect(asked).toEqual(['a.example:80'])
    await look.lease.release()
    line.end()
  })

  it('leaves a port opened in a terminal to the next command of the same line of work, and to no other', async () => {
    const [here, there] = [keeping('here'), keeping('there')]
    const got = await acquired({ retention: here.retention })
    const terminal = await got.terminalOf()
    const serve = `python3 -c 'import http.server; s=http.server.HTTPServer(("127.0.0.1",0),http.server.SimpleHTTPRequestHandler); open("port","w").write(str(s.server_port)); s.serve_forever()' >/dev/null 2>&1 &`
    await terminal.run(`echo served > served; ${serve} until [ -s port ]; do sleep 0.05; done`)
    await got.lease.release()
    const reachIt = 'curl -s -m 3 http://127.0.0.1:$(cat port)/served || echo "failed $?"'
    const same = await acquired({ retention: here.retention })
    expect((await same.run(reachIt)).said).toBe('served')
    const other = await acquired({ retention: there.retention })
    expect((await other.run(reachIt)).said).toContain('failed 7')
    await Promise.all([same.lease.release(), other.lease.release()])
    here.end()
    there.end()
  })
})

describe('a sandbox', { skip: process.platform !== 'darwin' }, () => {
  it('keeps its place and its temporary directory while its terminal lives, and gives both back', async () => {
    const w = await sandboxWorld({ capacity: 1 })
    try {
      const line = keeping('one')
      const got = await w.acquire({ write: w.work }, { retention: line.retention })
      if (got.kind !== 'acquired') throw new Error(got.kind)
      const { said } = await (await got.terminalOf()).run('echo kept > $TMPDIR/file; echo $TMPDIR')
      await got.lease.release()
      expect(existsSync(join(said, 'file'))).toBe(true)
      expect((await w.acquire()).kind).toBe('rejected')
      line.end()
      await w.maintain()
      await expect
        .poll(async () => (await w.acquire()).kind, { timeout: 10_000, interval: 100 })
        .toBe('acquired')
      expect(existsSync(join(said, 'file'))).toBe(false)
    } finally {
      await w.close()
    }
  })
})

describe('a terminal in a sandbox', { skip: process.platform !== 'darwin' }, () => {
  let outside: Awaited<ReturnType<typeof openOutside>>
  let w: SandboxWorld
  beforeAll(async () => {
    outside = await openOutside()
    w = await sandboxWorld({ upstream: outside.upstream })
  })
  afterAll(async () => {
    await w.close()
    outside.close()
  })

  it('lives across calls, confined all along, and asks each call anew', async () => {
    const line = keeping('terminal')
    const [one, two] = [guard(), guard(() => ({ kind: 'shut', why: 'not for two' }))]
    const first = await w.acquire(
      { write: w.work },
      { reach: one.reach, retention: line.retention },
    )
    if (first.kind !== 'acquired') throw new Error(first.kind)
    const opened = await first.terminalOf()
    expect(
      (await opened.run('export KEPT=yes; mkdir -p sub; cd sub; tty; stty size')).said,
    ).toMatch(/^\/dev\/ttys\d+\s+24 80$/u)
    const met = await opened.run(get('a.example'))
    expect(met.said).toContain('hello from a.example')
    expect(met.outcome.confinement?.reached).toMatchObject([{ to: 'a.example:80', times: 1 }])
    expect(
      (await opened.run(`cat ${w.ssh}/id_ed25519; echo x > ${w.documents}/made`)).said,
    ).not.toContain('PLANTED')
    expect(existsSync(join(w.documents, 'made'))).toBe(false)
    await first.lease.release()

    const second = await w.acquire(
      { write: w.work },
      { reach: two.reach, retention: line.retention },
    )
    if (second.kind !== 'acquired') throw new Error(second.kind)
    const again = await second.terminalOf(opened.ref)
    const elsewhere = `http://127.0.0.1:${outside.upstream.port}`
    const { said, outcome } = await again.run(`echo $KEPT $(basename $PWD); ${get('a.example')}`, {
      http_proxy: elsewhere,
      TMPDIR: '/private/tmp',
    })
    expect(said).toContain('yes sub')
    expect(said).toContain('not for two')
    expect(two.asked).toEqual(['a.example:80'])
    expect(outcome.confinement?.refused).toMatchObject([{ to: 'a.example:80', why: 'not for two' }])
    const typed = await again.run(
      `python3 -c 'import fcntl,termios; fcntl.ioctl(0, termios.TIOCSTI, b"x")'`,
    )
    expect(typed.said).toContain('PermissionError')
    expect(await again.close()).toMatchObject({ value: { status: 'confirmed' } })
    await second.lease.release()
    line.end()
  })
})
