// 起一份关法和一个出网代理，报出自己底下的全部进程，然后等着被强杀。
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { createEgressProxy } from '@omne-harness/egress-proxy'
import { createSeatbeltBackend } from '@omne-harness/execution-environment-sandbox'

await createSeatbeltBackend({ doors: 1 })
const proxy = createEgressProxy({
  ports: { from: Number(process.argv[2]), count: 1 },
  limits: { holdMs: 1_000, connections: 4 },
})
await proxy.open({
  holder: { id: 'left', ask: async () => undefined },
  write: async () => undefined,
})
await sleep(500)
const table = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='])
  .toString()
  .trim()
  .split('\n')
  .map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line))
const below = parent =>
  table
    .filter(row => Number(row?.[2]) === parent && !row[3].endsWith('/ps') && row[3] !== 'ps')
    .flatMap(row => [{ pid: Number(row[1]), name: row[3] }, ...below(Number(row[1]))])
process.stdout.write(`${JSON.stringify(below(process.pid))}\n`)
setInterval(() => undefined, 1_000)
