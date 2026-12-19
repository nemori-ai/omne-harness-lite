// The fence of a blind run: a shell for the Shell tool that cannot read the install root, any source tree, the
// state of the server, or another run. macOS only: the rules are for sandbox-exec.
// usage: node fence.mjs <run dir> <install root>  -> prints the shell path; or import { fence } from it.
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const q = text => JSON.stringify(text)
const ancestors = path => {
  const out = []
  for (let at = dirname(path); at !== '/' && at !== dirname(at); at = dirname(at)) out.push(at)
  return out
}

/** Writes the rules and the shell of one run, and answers the shell and what the agent may read. */
export function fence(runArg, installArg) {
  mkdirSync(join(resolve(runArg), 'workspace'), { recursive: true })
  mkdirSync(join(resolve(runArg), 'os-home'), { recursive: true })
  const run = realpathSync(resolve(runArg))
  const install = realpathSync(resolve(installArg))
  const home = realpathSync(homedir())
  const workspace = join(run, 'workspace')
  const agentHome = join(run, 'agent-home')
  // Where the Shell tool keeps its temporary files: TMPDIR of every command.
  const hostFiles = join(run, 'os-home', 'server', 'state', 'host-files')
  const literals = paths => paths.map(path => `(literal ${q(path)})`).join(' ')
  // The last rule that matches decides. Deny `run` as well as `home` and `install` so a run placed outside `$HOME`
  // (for example on `/data`) still cannot read its own server state, credential or sibling run files.
  const profile = [
    '(version 1)',
    '(allow default)',
    `(deny file-read* file-write* (subpath ${q(home)}))`,
    `(deny file-read* file-write* (subpath ${q(install)}))`,
    `(deny file-read* file-write* (subpath ${q(run)}))`,
    `(allow file-read-metadata ${literals(ancestors(workspace))})`,
    `(allow file-read* file-write* (subpath ${q(workspace)}))`,
    `(allow file-read* file-write* (subpath ${q(agentHome)}))`,
    `(allow file-read-metadata ${literals(ancestors(hostFiles).filter(path => path.startsWith(run)))})`,
    `(allow file-read* file-write* (subpath ${q(hostFiles)}))`,
    '',
  ].join('\n')
  const dir = join(run, 'fence')
  mkdirSync(agentHome, { recursive: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'agent.sb'), profile)
  const shell = join(dir, 'agent-shell')
  writeFileSync(
    shell,
    `#!/bin/sh\nHOME=${q(agentHome)}\nexport HOME\nexec /usr/bin/sandbox-exec -f ${q(join(dir, 'agent.sb'))} /bin/bash "$@"\n`,
  )
  chmodSync(shell, 0o755)
  return {
    shell,
    workspace,
    allow: [workspace, agentHome, hostFiles, shell],
    forbid: [install, run, home],
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [runArg, installArg] = process.argv.slice(2)
  if (runArg === undefined || installArg === undefined) {
    console.error('usage: node fence.mjs <run dir> <install root>')
    process.exit(2)
  }
  console.log(fence(runArg, installArg).shell)
}
