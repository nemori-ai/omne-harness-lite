// An author outside omne, for a blind run: Codex in a container that holds a shell, the launcher skill and the word
// `omne`, and no file of omne. `omne` runs on the host with a login the person gave to the author.
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TREE = resolve(HERE, '../../../..')
const SKILLS = join(TREE, 'tools/extension-kit/resources/plugins/omne-extension/skills')
const CODEX = '0.164.0'
const IMAGE = `omne-outside-author:2-codex-${CODEX}`
/** How the container reaches this machine: on Linux it is on the same network, elsewhere Docker is in a machine of its own. */
const LINUX = process.platform === 'linux'
const MACHINE = LINUX ? '127.0.0.1' : 'host.docker.internal'
const NETWORK = LINUX ? ['--network', 'host'] : ['--add-host', `${MACHINE}:host-gateway`]
/** Where the source of omne can be read: the author is to do without it, so these names lead nowhere. */
const SOURCES = [
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'codeload.github.com',
  'gist.github.com',
  'objects.githubusercontent.com',
]
const SAYS = `You are a coding agent on this person's machine, outside their omne. omne is an app they run, with an agent of its own inside it. The person writes to you what they want changed in their omne; where they say "you" of something omne is to do from now on, they mean the agent inside it. The command line of their omne is \`omne\`, and you have a login of your own already: every \`omne\` command uses it. The current directory is yours to write in. Nobody answers questions while you work: do what can be done, and say what is left for the person.\n\nThe person writes:\n\n`

/** Builds the container with the program of the author in it; OUTSIDE_DEBIAN names a mirror of Debian to build from. */
export function outsideImage() {
  const mirror = process.env.OUTSIDE_DEBIAN
  const given = [`CODEX=${CODEX}`, ...(mirror === undefined ? [] : [`DEBIAN=${mirror}`])]
  const built = spawnSync(
    'docker',
    [
      'build',
      '-q',
      ...given.flatMap(each => ['--build-arg', each]),
      ...['-t', IMAGE, join(HERE, 'outside')],
    ],
    { encoding: 'utf8' },
  )
  if (built.status !== 0) throw new Error(`the image was not built: ${built.stderr}`)
}

/**
 * The command line as the container calls it: it runs here, where the files of the author are. The workspace has one
 * path on both sides; what the author keeps in its /tmp is in `temporary` here, and is called /tmp to the author.
 */
export async function commandBridge({ bin, workspace, temporary, env, told }) {
  const inside = text => text.replaceAll(temporary, '/tmp')
  const outside = text => text.replace(/(?<=^|[=@])\/tmp(?=\/|$)/u, temporary)
  // The port is open to every program of this machine: who does not say the word of this run is not answered.
  const word = randomBytes(24).toString('hex')
  const listening = createServer(socket => {
    let asked = ''
    socket.setEncoding('utf8')
    socket.on('data', chunk => {
      asked += chunk
      if (!asked.endsWith('\n')) return
      const { word: said, argv, cwd, stdin } = JSON.parse(asked)
      if (said !== word) return void socket.destroy()
      const at = outside(cwd)
      // The person's own login is elsewhere, and this one is the author's whatever it writes.
      const words = argv.filter((each, index) => each !== '--home' && argv[index - 1] !== '--home')
      const run = spawn(process.execPath, [bin, ...words.map(outside)], {
        cwd: [workspace, temporary].some(root => at.startsWith(root)) ? at : workspace,
        env,
      })
      const answer = { stdout: '', stderr: '' }
      run.stdout.setEncoding('utf8').on('data', chunk => (answer.stdout += chunk))
      run.stderr.setEncoding('utf8').on('data', chunk => (answer.stderr += chunk))
      run.stdin.on('error', () => undefined)
      run.stdin.end(stdin)
      run.on('close', status => {
        told({ argv, status, ...answer })
        const { stdout, stderr } = answer
        socket.end(
          JSON.stringify({ status: status ?? 1, stdout: inside(stdout), stderr: inside(stderr) }),
        )
      })
    })
    socket.on('error', () => undefined)
  })
  await new Promise(done => listening.listen(0, '127.0.0.1', done))
  return { port: listening.address().port, word, close: () => listening.close() }
}

/**
 * Gives the author a login, a bridge to the command line and a home; answers how to say something to it.
 * `services` are the addresses the task names: those on this machine answer inside the container as they do here.
 */
export async function outsideAuthor({ d, install, workspace, model, key, minutes, services = [] }) {
  const given = d.file('author-login')
  const made = d.omne(['delegate-login', '--name', 'Codex', '--into', given])
  if (made.status !== 0) throw new Error(`no login for the author: ${made.stdout}${made.stderr}`)
  const bridge = d.file('bridge')
  const home = d.file('codex-home')
  mkdirSync(bridge, { recursive: true })
  mkdirSync(home, { recursive: true })
  cpSync(SKILLS, join(home, 'skills'), { recursive: true })
  const server = JSON.parse(readFileSync(join(given, 'login.json'), 'utf8')).server
  const calls = d.file('author-calls.jsonl')
  writeFileSync(calls, '')
  const temporary = d.file('author-tmp')
  mkdirSync(temporary, { recursive: true })
  const { port, word, close } = await commandBridge({
    bin: join(install, 'cli/dist/bin.js'),
    workspace,
    temporary,
    env: { PATH: process.env.PATH, HOME: workspace, OMNE_HOME: given, OMNE_SERVER: server },
    told: call => appendFileSync(calls, `${JSON.stringify(call)}\n`),
  })
  writeFileSync(join(bridge, 'at.json'), JSON.stringify({ host: MACHINE, port, word }))
  const ports = LINUX
    ? []
    : [server, ...services]
        .map(address => new URL(address))
        .filter(({ hostname }) => hostname === '127.0.0.1')
        .map(address => address.port)
  writeFileSync(
    join(home, 'config.toml'),
    [
      `model = ${JSON.stringify(model)}`,
      'model_provider = "openrouter"',
      'model_reasoning_effort = "medium"',
      '[model_providers.openrouter]',
      'name = "OpenRouter"',
      'base_url = "https://openrouter.ai/api/v1"',
      'env_key = "OPENROUTER_API_KEY"',
      'wire_api = "responses"',
      '[shell_environment_policy]',
      'exclude = ["*KEY*"]',
      '',
    ].join('\n'),
  )
  const container = `omne-outside-${d.dir.replaceAll(/[^a-zA-Z0-9]+/gu, '-').slice(-50)}`
  let turns = 0

  async function say(words) {
    turns += 1
    const events = d.file(`author-${String(turns)}.jsonl`)
    const last = join(home, 'last.txt')
    rmSync(last, { force: true })
    const flags = ['--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox']
    const spoken = turns === 1 ? `${SAYS}${words}` : words
    const args = [
      ...['run', '--rm', '-i', '--name', container, ...NETWORK],
      ...['--user', `${String(process.getuid())}:${String(process.getgid())}`],
      ...SOURCES.flatMap(name => ['--add-host', `${name}:127.0.0.1`]),
      ...[
        `${workspace}:${workspace}`,
        `${temporary}:/tmp`,
        `${bridge}:/bridge:ro`,
        `${home}:/codex-home`,
      ].flatMap(place => ['-v', place]),
      ...['OPENROUTER_API_KEY', 'CODEX_HOME=/codex-home', 'HOME=/codex-home'].flatMap(each => [
        '-e',
        each,
      ]),
      ...['-w', workspace, IMAGE],
      ...['node', '/usr/local/lib/machine.mjs', MACHINE, ports.join(',') || '-'],
      ...['codex', 'exec', ...(turns === 1 ? [] : ['resume', '--last'])],
      ...[...flags, '-o', '/codex-home/last.txt', '-'],
    ]
    const run = spawn('docker', args, {
      env: { ...process.env, OPENROUTER_API_KEY: key },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let printed = ''
    run.stdout.on('data', chunk => appendFileSync(events, chunk))
    run.stderr.on('data', chunk => (printed += chunk))
    run.stdin.end(spoken)
    let late = false
    const timer = setTimeout(() => {
      late = true
      spawnSync('docker', ['kill', container])
    }, minutes * 60_000)
    const status = await new Promise(done => run.on('close', done))
    clearTimeout(timer)
    writeFileSync(d.file(`author-${String(turns)}.err`), printed)
    return { stopped: late ? 'timeout' : status === 0 ? 'ended' : 'failed' }
  }

  const eventsOf = () =>
    Array.from({ length: turns }, (_, at) => d.file(`author-${String(at + 1)}.jsonl`))
      .filter(file => existsSync(file))
      .flatMap(file => readFileSync(file, 'utf8').split('\n'))
      .flatMap(line => {
        try {
          return [JSON.parse(line)]
        } catch {
          return []
        }
      })

  return {
    say,
    said: () => {
      const file = join(home, 'last.txt')
      return existsSync(file) ? readFileSync(file, 'utf8') : ''
    },
    told() {
      const events = eventsOf()
      const commands = events
        .filter(each => each.type === 'item.completed' && each.item?.type === 'command_execution')
        .map(each => each.item)
      const used = events
        .filter(each => each.type === 'turn.completed')
        .map(each => each.usage ?? {})
      const sum = name => used.reduce((all, each) => all + (each[name] ?? 0), 0)
      const asked = readFileSync(calls, 'utf8')
        .split('\n')
        .filter(line => line !== '')
        .map(line => JSON.parse(line))
      return {
        commands: commands.length,
        calls: asked.length,
        failed: asked
          .filter(each => each.status !== 0)
          .map(({ argv, status, stderr, stdout }) => ({
            argv: argv.join(' ').slice(0, 200),
            status,
            said: `${stderr}${stdout}`.trim().slice(0, 300),
          })),
        reads: commands.filter(({ command }) =>
          SOURCES.some(name => String(command).includes(name)),
        ).length,
        tokens: {
          input: sum('input_tokens'),
          cached: sum('cached_input_tokens'),
          output: sum('output_tokens'),
        },
      }
    },
    stop() {
      spawnSync('docker', ['kill', container])
      close()
    },
  }
}
