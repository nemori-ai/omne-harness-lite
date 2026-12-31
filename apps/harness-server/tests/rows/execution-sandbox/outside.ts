import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { join } from 'node:path'

const listen = (server: net.Server) =>
  new Promise<number>(settle =>
    server.listen(0, '127.0.0.1', () => settle((server.address() as AddressInfo).port)),
  )
/** Every name leads to one web server, by the proxy this computer is said to go out by. */
export async function openOutside() {
  const web = http.createServer((asked, answer) => answer.end(`hello from ${asked.headers.host}\n`))
  const port = await listen(web)
  const above = net.createServer(client => {
    client.on('error', () => undefined)
    client.once('data', () => {
      const up = net.connect(port, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 OK\r\n\r\n')
        client.pipe(up).pipe(client)
      })
      up.on('error', () => client.destroy())
      client.on('close', () => up.destroy())
    })
  })
  return {
    upstream: { host: '127.0.0.1', port: await listen(above), bypass: [] },
    close: () => void [web, above].forEach(server => server.close()),
  }
}

type Outside = Awaited<ReturnType<typeof openOutside>>

/** The sandbox row of a release tree, with everything it keeps beside the state directory of that tree. */
export const sandboxGoingOutBy = (upstream: Outside['upstream']) => (stateRoot: string) => ({
  'execution-sandbox': {
    own: {
      roots: [stateRoot],
      shown: [join(stateRoot, 'assets')],
      worked: [join(stateRoot, 'workspace')],
    },
    stateDirectory: `${stateRoot}-sandbox/host`,
    cacheDirectory: `${stateRoot}-sandbox/cache`,
    connectionsDirectory: `${stateRoot}-sandbox/connections`,
    upstream,
  },
})
