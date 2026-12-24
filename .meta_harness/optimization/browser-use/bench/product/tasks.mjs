// The tasks of a benchmark in one shape, and the key its judge is asked with.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { currentDates } from './score.mjs'

export function readTasks(bench, file, today = new Date()) {
  const text = readFileSync(file, 'utf8')
  const rows = file.endsWith('.jsonl')
    ? text
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(line => JSON.parse(line))
    : JSON.parse(text)
  const tasks = (Array.isArray(rows) ? rows : rows.tasks).map(task => ({
    ...task,
    id: String(task.id).replaceAll(/[^\w.-]/gu, '_'),
  }))
  if (new Set(tasks.map(({ id }) => id)).size !== tasks.length)
    throw new Error(`${file}: a task is there twice`)
  if (bench !== 'webvoyager') return tasks
  return tasks.map(task => {
    const ques = currentDates(task, today)
    return ques === task.ques ? task : { ...task, ques, published: task.ques }
  })
}

export function gatewayKey() {
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  }).stdout.trim()
  for (const file of [join(resolve(dirname(common)), '.env')]) {
    const found =
      existsSync(file) && /^OPENROUTER_API_KEY\s*=\s*(.+)$/mu.exec(readFileSync(file, 'utf8'))
    if (found) return found[1].trim().replaceAll(/^["']|["']$/gu, '')
  }
  return readFileSync(join(homedir(), '.omne-e2e-key'), 'utf8').trim()
}
