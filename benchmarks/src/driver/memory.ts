import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

/** The memory of one process that nothing else shares, on the platforms that say it. */
const UNIT_BYTES: Readonly<Record<string, number>> = {
  B: 1,
  KB: 1024,
  MB: 1024 ** 2,
  GB: 1024 ** 3,
}

/** What `footprint -p` prints on macOS, in bytes: the figure the system itself judges a process by. */
export function footprintBytes(printed: string): number | null {
  const found = /phys_footprint:\s+([\d.]+) ([KMG]?B)\b/u.exec(printed)
  const unit = UNIT_BYTES[found?.[2] ?? '']
  return unit === undefined ? null : Math.round(Number(found?.[1]) * unit)
}

/** What `/proc/<pid>/smaps_rollup` says on Linux, in bytes: shared pages count by the share. */
export function proportionalBytes(rollup: string): number | null {
  const found = /^Pss:\s+(\d+) kB$/mu.exec(rollup)
  return found === null ? null : Number(found[1]) * 1024
}

export type Role = 'daemon' | 'storage' | 'worker' | 'other'

/** Which process of the server a command line is. */
export function roleOf(command: string): Role {
  if (!/\sserve(\s|$)/u.test(command)) return 'other'
  const role = /\s--role (\S+)/u.exec(command)?.[1]
  if (role === undefined) return 'daemon'
  return role === 'storage' || role === 'worker' ? role : 'other'
}

export type Memory = Readonly<Record<Role, number>> & Readonly<{ sum: number }>

type Process = Readonly<{ command: string; bytes: number | null }>

/** The memory of a server by the role of its processes; null when one of them gives no reading. */
export function memoryOf(processes: readonly Process[]): Memory | null {
  const by: Record<Role, number> = { daemon: 0, storage: 0, worker: 0, other: 0 }
  for (const { command, bytes } of processes) {
    if (bytes === null) return null
    by[roleOf(command)] += bytes
  }
  return processes.length === 0
    ? null
    : { ...by, sum: by.daemon + by.storage + by.worker + by.other }
}

const printed = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

/** One process as it is now; null when it is gone. */
export function processNow(pid: number, platform = process.platform): Process | null {
  const id = String(pid)
  try {
    if (platform === 'linux')
      return {
        command: readFileSync(`/proc/${id}/cmdline`, 'utf8').replaceAll('\0', ' '),
        bytes: proportionalBytes(readFileSync(`/proc/${id}/smaps_rollup`, 'utf8')),
      }
    const command = printed('ps', ['-o', 'command=', '-p', id])
    if (platform !== 'darwin') return { command, bytes: null }
    return { command, bytes: footprintBytes(printed('footprint', ['-p', id])) }
  } catch {
    return null
  }
}
