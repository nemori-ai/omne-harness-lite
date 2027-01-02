// Required into every process of a server: the sandbox check of its worker takes a minute, and says where it is.
const { ChildProcess } = require('node:child_process')
const { writeFileSync } = require('node:fs')

const start = ChildProcess.prototype.spawn
ChildProcess.prototype.spawn = function (options) {
  const { args: given = [] } = options
  if (!given.some(arg => arg.endsWith('/omne-confine-probe'))) return start.call(this, options)
  const root = given.map(arg => /^\/private\/tmp\/omne-check-[^/]+/u.exec(arg)?.[0]).find(Boolean)
  const [, ...args] = options.args
  const slowed = ['perl', '-e', 'sleep 60; exec @ARGV', options.file, ...args]
  const answer = start.call(this, { ...options, file: '/usr/bin/perl', args: slowed })
  writeFileSync(process.env.SLOW_CHECK_TOLD, JSON.stringify({ pid: this.pid, root }))
  return answer
}
