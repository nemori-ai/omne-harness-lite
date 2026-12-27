// In the guest, as root: hands every connection to a port of this machine on to the meter. macOS 15 lets no program of a
// person reach another machine nearby before they have said yes to it, and root may.   node relay.mjs <port> <host> <port>
import { connect, createServer } from 'node:net'

const [port, host, there] = process.argv.slice(2)
createServer(near => {
  const far = connect(Number(there), host)
  for (const [one, other] of [
    [near, far],
    [far, near],
  ]) {
    one.pipe(other)
    one.on('error', () => other.destroy())
  }
}).listen(Number(port), '127.0.0.1')
