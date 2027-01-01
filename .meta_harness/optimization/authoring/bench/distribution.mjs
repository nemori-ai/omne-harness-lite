// What a benchmark deployment is given that the release does not carry: how many worker processes it serves with, the
// model its sessions run on, and a certificate authority of this one run. A service a task talks to is a peer on this
// machine; the web search of the release sends only to HTTPS, so a peer may serve HTTPS with a certificate this
// authority signed, and the server is started trusting it (NODE_EXTRA_CA_CERTS). The authority's key is deleted once
// the peer's certificate is signed.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** `distribution` with sessions that start without asking: nobody is at a benchmark to answer, and its rounds were measured so. */
export const askingNobody = distribution => ({
  ...distribution,
  rows: distribution.rows.map(row => {
    if (row.id !== 'agent-adoptions') return row
    const { runtime } = row.config
    const modes = { ...runtime.modes, permission: 'bypass-permissions' }
    return { ...row, config: { ...row.config, runtime: { ...runtime, modes } } }
  }),
})

/** `workers` is a number, or undefined to keep what the install says; `model` is what a session starts on whose definition names none, such as one of a definition the agent wrote. */
export function benchDistribution(install, workers, model) {
  const bundled = JSON.parse(
    readFileSync(join(install, 'server/config/serve.distribution.json'), 'utf8'),
  )
  // The fence of a run is a sandbox of this system already, and one is not made inside another: with the sandbox of the
  // release there as well, no command of the agent starts. Without its row commands run on the host, in the fence.
  const kept = bundled.rows.filter(row => row.id !== 'execution-sandbox')
  const rows =
    model === undefined
      ? kept
      : kept.map(row =>
          row.id === 'agent-adoptions'
            ? { ...row, config: { ...row.config, initialModelSelection: { name: model } } }
            : row,
        )
  return askingNobody({ ...bundled, rows, ...(workers === undefined ? {} : { workers }) })
}

/** Opens session `name` of the deployment in the agent a person has who chooses none or in `definition`, on `model` or, without one, on what its definition names. */
export function openSession(d, name, place, model, definition = 'general-purpose') {
  const made = d.omne([
    'create-session',
    '--definition',
    definition,
    '--workspace',
    place.workspace,
    '--instance',
    place.instance,
    ...(model === undefined ? [] : ['--model', model]),
  ])
  if (made.status !== 0) throw new Error(`no session: ${made.stdout}${made.stderr}`)
  const { session } = JSON.parse(made.stdout).body
  writeFileSync(d.file(`${name}.id`), session)
  return session
}

const run = (args, cwd) => {
  const done = spawnSync('openssl', args, { cwd, encoding: 'utf8' })
  if (done.status !== 0) throw new Error(`openssl ${args[0]} failed: ${done.stderr}`)
}

/** The authority of one run and the certificate of its peers: { ca: a path, key, cert }. Made once in a run. */
export function runTls(dir) {
  const at = join(dir, 'tls')
  if (!existsSync(join(at, 'peer.crt'))) {
    mkdirSync(at, { recursive: true })
    writeFileSync(
      join(at, 'ca.cnf'),
      '[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=authoring bench, one run\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n',
    )
    writeFileSync(
      join(at, 'peer.ext'),
      'subjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=CA:FALSE\n',
    )
    run(
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '3',
        '-config',
        'ca.cnf',
        '-keyout',
        'ca.key',
        '-out',
        'ca.crt',
      ],
      at,
    )
    run(
      [
        'req',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-subj',
        '/CN=127.0.0.1',
        '-keyout',
        'peer.key',
        '-out',
        'peer.csr',
      ],
      at,
    )
    run(
      [
        'x509',
        '-req',
        '-in',
        'peer.csr',
        '-CA',
        'ca.crt',
        '-CAkey',
        'ca.key',
        '-CAcreateserial',
        '-days',
        '3',
        '-extfile',
        'peer.ext',
        '-out',
        'peer.crt',
      ],
      at,
    )
    rmSync(join(at, 'ca.key'))
  }
  return {
    ca: join(at, 'ca.crt'),
    key: readFileSync(join(at, 'peer.key'), 'utf8'),
    cert: readFileSync(join(at, 'peer.crt'), 'utf8'),
  }
}
