import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { browserTestPage } from '@omne-harness/execution-environment-contract/testing'

/** The packaged host program of this checkout, the one the browser of the lab runs in. */
export const BROWSER_HOST = fileURLToPath(
  new URL(
    `../../../agent-browser/out/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser`,
    import.meta.url,
  ),
)

export const browsable = process.platform === 'darwin' && existsSync(BROWSER_HOST)

/** The pages of the browser test site, served on this machine only. */
export async function serveTestSite() {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(browserTestPage(new URL(request.url ?? '/', 'http://site').pathname))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}
