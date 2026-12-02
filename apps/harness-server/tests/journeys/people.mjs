// What the journeys with a page of a plugin share: a second person, scoped as one login reads it.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TREE } from './lib.mjs'
import { expect } from './desk.mjs'

export const NOTES_PAGE = join(
  TREE,
  'packages/plugin/plugin-host-local/skills/extending-the-app/examples/notes-page',
)

/** A second person of the run with a tenant of their own: their own CLI home and credential. */
export function otherPerson(d) {
  const home = join(d.dir, 'omne-home-2')
  const credential = d.file('person-2.credential')
  if (!existsSync(credential))
    writeFileSync(credential, `other-${String(Date.now())}\n`, { mode: 0o600 })
  for (const verb of ['register', 'login']) {
    const done = spawnSync(process.execPath, [d.cliBin(), verb, '--login-identifier', 'journey2'], {
      env: { ...d.env(), OMNE_HOME: home },
      cwd: d.dir,
      input: readFileSync(credential),
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
    })
    if (done.status !== 0 && !(verb === 'register' && /exists|taken|already/iu.test(done.stderr)))
      throw new Error(`${verb} of journey2: ${done.stderr}`)
  }
  return { home, credential: readFileSync(credential, 'utf8').trim() }
}

/** What `scoped` answers a login whose CLI home is `home`. */
export async function scopedOf(d, home) {
  const state = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8'))
  const tenant =
    typeof state.tenantId === 'string' ? state.tenantId : JSON.stringify(state.tenantId)
  const reply = await fetch(`${d.origin()}/api/access/v1/scoped`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${state.loginProof}`,
      'omne-acting-tenant': tenant,
      'omne-message-id': crypto.randomUUID(),
      'omne-contract-revision': '3',
      'content-type': 'application/json',
    },
    body: '{}',
  })
  return JSON.stringify(await reply.json())
}

export async function signInAs(page, identifier, credential) {
  const form = page.locator('input[name=loginIdentifier]')
  await expect(form).toBeVisible({ timeout: 30_000 })
  await form.fill(identifier)
  await page.locator('input[name=credential]').fill(credential)
  await page.getByRole('button', { name: '登录', exact: true }).last().click()
  await expect(page.getByRole('button', { name: '新建会话' })).toBeEnabled({ timeout: 30_000 })
}

export const notesEntry = page => page.locator('a[data-page="notes"]')
