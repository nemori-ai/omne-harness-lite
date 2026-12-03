// An old state directory with schedules under the new build. Two modes of one script:
//   make: on the OLD build, a person makes two schedules and pauses one; the directory is left as the old state.
//   (default): the new build starts on a copy of it; the schedules read as they were, none says anything of an
//   archive; the pause made on the old build is recalled by the id it was sent with; a new command lands.
// usage: L_TREE=<old tree> node old-state-schedule.mjs <old run dir> make
//        L_TREE=<new tree> node old-state-schedule.mjs <new run dir> <old run dir>
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey } from './lib.mjs'

const [, , to, from] = process.argv
const making = from === 'make'
if (!making && !existsSync(to)) {
  cpSync(from, to, { recursive: true })
  for (const name of ['install-root', 'serve.pid', 'head']) rmSync(join(to, name), { force: true })
}
const short = value => JSON.stringify(value ?? null).slice(0, 400)
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const reminder = label => ({
  label,
  recurrence: { kind: 'cron', expression: '0 9 * * *', begin: '2030-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'reminder',
    content: { title: null, body: label },
    admissionPolicy: 'reminder-window-v1',
    overlap: 'parallel',
  },
})

await journey(
  making ? 'old-state-schedule-make' : 'old-state-schedule',
  making ? '旧构建上留下两份安排与一次暂停' : '旧状态目录里的安排在新构建上',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    const omne = args => json(d.omne(args).stdout)
    const shown = id => omne(['schedule', 'show', '--schedule', id])?.body
    const PAUSE = ['--action-id', 'old-state-pause-1']

    if (making) {
      await d.up()
      const ids = []
      for (const label of ['喝水', '午休']) {
        const file = d.file(`${label}.json`)
        writeFileSync(file, JSON.stringify(reminder(label)))
        const made = omne(['schedule', 'create', '--definition-file', file, '--create-id', label])
        ids.push(made?.body?.schedule)
      }
      const before = shown(ids[0])
      const paused = omne([
        'schedule',
        'pause',
        '--schedule',
        ids[0],
        '--revision',
        String(before?.revision),
        ...PAUSE,
      ])
      writeFileSync(d.file('old.json'), JSON.stringify({ ids, revision: before?.revision }))
      check(
        '旧构建上建了两份安排，暂停了一份',
        ids.every(id => typeof id === 'string') && paused?.body?.control === 'paused',
        short([ids, paused?.outcome, paused?.body?.control]),
      )
      await d.down()
      return { result: checks.every(Boolean) ? '走通' : '走不通' }
    }

    const old = JSON.parse(d.read('old.json'))
    const head = d.install()
    const started = await d.serve({})
    d.step(`新构建 ${head.slice(0, 9)} 在旧状态上：${JSON.stringify(started)}`)
    if (!started.accepting)
      return { result: '走不通', where: `起不来：${d.read('serve.err').slice(-800)}` }
    const listed = omne(['schedule', 'list'])?.body?.items ?? []
    const [water, rest] = old.ids.map(shown)
    check(
      '旧的两份安排读得出，一份暂停、一份生效，都不说归档的事',
      listed.length === 2 &&
        water?.control === 'paused' &&
        rest?.control === 'active' &&
        !('archive' in (water ?? {})) &&
        !('archive' in (rest ?? {})),
      short([listed.map(item => [item.label, item.control]), water?.archive, rest?.archive]),
    )
    const recalled = omne([
      'schedule',
      'pause',
      '--schedule',
      old.ids[0],
      '--revision',
      String(old.revision),
      ...PAUSE,
      '--query',
    ])
    check(
      '旧构建上发的那次暂停，按原来的编号在新构建上认得回',
      recalled?.outcome === 'succeeded' && recalled?.body?.control === 'paused',
      short([recalled?.outcome, recalled?.body?.control, recalled?.body?.code]),
    )
    const resumed = omne([
      'schedule',
      'resume',
      '--schedule',
      old.ids[0],
      '--revision',
      String(water?.revision),
    ])
    const refused = omne([
      'schedule',
      'confirm-archive',
      '--schedule',
      old.ids[1],
      '--revision',
      String(rest?.revision),
    ])
    check(
      '新的命令写得进旧的安排：恢复成了；旧安排上给不了归档的确认',
      resumed?.body?.control === 'active' &&
        refused?.outcome === 'invalid' &&
        refused?.body?.code === 'invalid_transition',
      short([resumed?.outcome, resumed?.body?.control, refused?.outcome, refused?.body?.code]),
    )
    const history = omne(['schedule', 'history', '--schedule', old.ids[0]])?.body?.items ?? []
    check(
      '修订历史连着：建、暂停、恢复',
      JSON.stringify(history.map(item => item.action)) ===
        JSON.stringify(['create', 'pause', 'resume']) ||
        JSON.stringify(history.map(item => item.action)) ===
          JSON.stringify(['resume', 'pause', 'create']),
      short(history.map(item => [item.revision, item.action])),
    )
    await d.down()
    return { result: checks.every(Boolean) ? '走通' : '走不通' }
  },
)
