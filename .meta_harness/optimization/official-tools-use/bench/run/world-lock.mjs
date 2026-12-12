import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const alive = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
const pidIn = dir => {
  try {
    return Number(readFileSync(join(dir, 'pid'), 'utf8').trim())
  } catch {
    return Number.NaN
  }
}

/** 同一个世界的构建在这台机器上一次只跑一份，返回释放的函数。运维家族的服务端口按种子定，两批并排跑到同一条样本
 *（或它的变体，种子相同）就互相占端口、连到对方的服务（台账 r01 第 5 节）。持有者死了锁就作废。 */
export async function exclusive(key, root = join(tmpdir(), 'otu-world-locks')) {
  const dir = join(root, createHash('sha256').update(key).digest('hex').slice(0, 16))
  mkdirSync(join(dir, '..'), { recursive: true })
  for (let said = false; ; ) {
    try {
      mkdirSync(dir)
      writeFileSync(join(dir, 'pid'), `${process.pid}\n`)
      return () => rmSync(dir, { recursive: true, force: true })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    const holder = pidIn(dir)
    if (Number.isInteger(holder) && holder > 0 && !alive(holder) && pidIn(dir) === holder) {
      rmSync(dir, { recursive: true, force: true })
      continue
    }
    if (!said) console.error(`waiting for ${key}: pid ${holder} is running it`)
    said = true
    await new Promise(r => setTimeout(r, 2000))
  }
}
