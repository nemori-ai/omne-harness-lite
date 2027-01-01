#!/usr/bin/env node
// Runs the author as a program of the person's machine: what that machine has on 127.0.0.1 is there for it too.
// usage: machine.mjs <name of the machine from here> <port,port,… or -> <command> [argument]...
import { spawn } from 'node:child_process'
import { connect, createServer } from 'node:net'

const [machine, ports, command, ...args] = process.argv.slice(2)
for (const port of ports === '-' ? [] : ports.split(',').map(Number))
  await new Promise((done, fail) => {
    const here = createServer({ allowHalfOpen: true }, socket => {
      const there = connect({ host: machine, port, allowHalfOpen: true })
      socket.pipe(there).pipe(socket)
      socket.on('error', () => there.destroy())
      there.on('error', () => socket.destroy())
    })
    here.once('error', fail)
    here.listen(port, '127.0.0.1', done)
  })
spawn(command, args, { stdio: 'inherit' }).on('exit', status => process.exit(status ?? 1))
