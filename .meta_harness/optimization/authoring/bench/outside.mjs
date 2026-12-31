// An author outside omne, for a blind run: Codex in a container that holds a shell, the launcher skill and the word
// `omne`, and no file of omne. `omne` runs on the host with a login the person gave to the author.
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TREE = resolve(HERE, '../../../..')
const SKILLS = join(TREE, 'tools/extension-kit/resources/plugins/omne-extension/skills')
const IMAGE = 'omne-outside-author:1'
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

/** Builds the container, and answers where the program of the author is: what runs one task has a bare PATH. */
export function outsideImage() {
  const built = spawnSync('docker', ['build', '-q', '-t', IMAGE, join(HERE, 'outside')], {
    encoding: 'utf8',
  })
  if (built.status !== 0) throw new Error(`the image was not built: ${built.stderr}`)
  const found = spawnSync('which', ['codex'], { encoding: 'utf8' }).stdout.trim()
  if (found === '') throw new Error('codex is not on the PATH')
  return realpathSync(found)
}

/** Gives the author a login, a bridge to the command line and a home; answers how to say something to it. */
export async function outsideAuthor({ d, install, workspace, model, key, minutes }) {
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
  const listening = createServer({ allowHalfOpen: true }, socket => {
    let asked = ''
    socket.setEncoding('utf8')
    socket.on('data', chunk => (asked += chunk))
    socket.on('end', () => {
      const { argv, cwd, stdin } = JSON.parse(asked)
      const at = cwd.startsWith(workspace) ? cwd : workspace
      // The person's own login is elsewhere, and this one is the author's whatever it writes.
      const words = argv.filter((word, index) => word !== '--home' && argv[index - 1] !== '--home')
      const run = spawn(process.execPath, [join(install, 'cli/dist/bin.js'), ...words], {
        cwd: at,
        env: { PATH: process.env.PATH, HOME: workspace, OMNE_HOME: given, OMNE_SERVER: server },
      })
      const answer = { stdout: '', stderr: '' }
      run.stdout.setEncoding('utf8').on('data', chunk => (answer.stdout += chunk))
      run.stderr.setEncoding('utf8').on('data', chunk => (answer.stderr += chunk))
      run.stdin.on('error', () => undefined)
      run.stdin.end(stdin)
      run.on('close', status => {
        appendFileSync(calls, `${JSON.stringify({ argv, status, ...answer })}\n`)
        socket.end(JSON.stringify({ status: status ?? 1, ...answer }))
      })
    })
    socket.on('error', () => undefined)
  })
  const path = join(bridge, 'omne.sock')
  rmSync(path, { force: true })
  await new Promise(done => listening.listen(path, done))
  chmodSync(path, 0o777)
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
  const codex = process.env.OUTSIDE_CODEX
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
      ...['run', '--rm', '-i', '--name', container, '--network', 'host'],
      ...['--user', `${String(process.getuid())}:${String(process.getgid())}`],
      ...SOURCES.flatMap(name => ['--add-host', `${name}:127.0.0.1`]),
      ...[
        '-v',
        `${workspace}:${workspace}`,
        '-v',
        `${bridge}:/bridge`,
        '-v',
        `${home}:/codex-home`,
      ],
      ...['-v', `${codex}:/usr/local/bin/codex:ro`, '-w', workspace],
      ...['-e', 'OPENROUTER_API_KEY', '-e', 'CODEX_HOME=/codex-home', '-e', 'HOME=/codex-home'],
      ...[IMAGE, 'codex', 'exec', ...(turns === 1 ? [] : ['resume', '--last'])],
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
      listening.close()
    },
  }
}
