import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { commandBridge } from './outside.mjs'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'authoring-bridge-')))
const [workspace, temporary] = ['workspace', 'author-tmp'].map(name => join(root, name))
for (const dir of [workspace, join(temporary, 'made')]) mkdirSync(dir, { recursive: true })
const bin = join(root, 'says.mjs')
writeFileSync(
  bin,
  `let given = ''
for await (const chunk of process.stdin) given += chunk
console.log(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), given }))
process.exitCode = 3`,
)

/** What a program in the container gets back, or undefined when it is not answered. */
const asking = (port, asked) =>
  new Promise((done, fail) => {
    const socket = connect({ host: '127.0.0.1', port })
    let back = ''
    socket.setEncoding('utf8')
    socket.on('data', chunk => (back += chunk))
    socket.on('end', () => done(back === '' ? undefined : JSON.parse(back)))
    socket.on('error', fail)
    socket.write(`${JSON.stringify(asked)}\n`)
  })

test('a call of the author runs here, its /tmp is found, and the answer names no place of this machine', async t => {
  const calls = []
  const given = { bin, workspace, temporary, env: {}, told: call => calls.push(call) }
  const { port, word, close } = await commandBridge(given)
  t.after(close)
  const argv = [
    'ext',
    'impact',
    '--dir',
    '/tmp/made',
    '--data',
    '@/tmp/a.json',
    '--home',
    '/else',
    '/tmpx',
  ]
  const got = await asking(port, { word, argv, cwd: '/tmp/made', stdin: '多字节 ✓' })
  assert.equal(got.status, 3)
  assert.equal(got.stdout.includes(root), false)
  assert.deepEqual(JSON.parse(got.stdout), {
    argv: ['ext', 'impact', '--dir', '/tmp/made', '--data', '@/tmp/a.json', '/tmpx'],
    cwd: '/tmp/made',
    given: '多字节 ✓',
  })
  const ran = JSON.parse(calls[0].stdout)
  assert.equal(ran.cwd, join(temporary, 'made'))
  assert.equal(ran.argv[3], join(temporary, 'made'))
  assert.equal(ran.argv[5], `@${join(temporary, 'a.json')}`)
})

test('a program that does not say the word of the run is not answered', async t => {
  const calls = []
  const given = { bin, workspace, temporary, env: {}, told: call => calls.push(call) }
  const { port, close } = await commandBridge(given)
  t.after(close)
  assert.equal(await asking(port, { word: 'guess', argv: [], cwd: '/', stdin: '' }), undefined)
  assert.deepEqual(calls, [])
})
