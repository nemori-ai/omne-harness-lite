import { request } from 'node:http'
import { dirname, join } from 'node:path'
import { expect } from 'vitest'
import { bodyOf, runOmne } from '../../r9/support.ts'
import { originOf } from '../../support/protocol-clients.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'

export type Reply = Readonly<{ status: number; text: string }>
export type As = Readonly<{ proof?: string; tenant?: string }>

/** One protocol call over HTTP, with the login and the tenant it acts for, or neither. */
export function post(tree: ReleaseTree, path: string, as: As, body: unknown = {}): Promise<Reply> {
  const text = JSON.stringify(body)
  const headers: Record<string, string> = {
    host: `127.0.0.1:${tree.port}`,
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'omne-message-id': `m-${Math.random()}`,
  }
  if (as.proof !== undefined) headers['authorization'] = `Bearer ${as.proof}`
  if (as.tenant !== undefined) headers['omne-acting-tenant'] = as.tenant
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: tree.port, method: 'POST', path, headers },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (reply += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: reply }))
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

/** The omne command against the tree, as the person whose client state is in `home`; it must succeed. */
export async function omne(
  tree: ReleaseTree,
  home: string,
  args: readonly string[],
  credential?: string,
) {
  const done = await runOmne({
    args,
    home,
    server: originOf(tree.port),
    cwd: dirname(tree.home),
    ...(credential === undefined ? {} : { credential }),
  })
  expect(done.status, done.stderr).toBe(0)
  return done
}

/** Another person, registered and logged in on the same tree: their client state and their account. */
export async function person(tree: ReleaseTree, name: string) {
  const home = join(dirname(tree.home), name)
  const credential = `${name}-pw-3b7e90d1`
  const registered = await omne(tree, home, ['register', '--login-identifier', name], credential)
  await omne(tree, home, ['login', '--login-identifier', name], credential)
  return { home, account: String(bodyOf(registered)['accountId']) }
}
