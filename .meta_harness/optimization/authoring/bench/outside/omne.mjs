#!/usr/bin/env node
// The `omne` command inside the container: it carries the words out to the real one and its answer back.
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'

const { host, port, word } = JSON.parse(readFileSync('/bridge/at.json', 'utf8'))
const stdin = process.stdin.isTTY === true ? '' : readFileSync(0, 'utf8')
const socket = connect({ host, port })
let answer = ''
socket.setEncoding('utf8')
socket.on('data', chunk => (answer += chunk))
socket.on('end', () => {
  const { status, stdout, stderr } = JSON.parse(answer)
  process.stdout.write(stdout)
  process.stderr.write(stderr)
  process.exitCode = status
})
socket.write(
  `${JSON.stringify({ word, argv: process.argv.slice(2), cwd: process.cwd(), stdin })}\n`,
)
