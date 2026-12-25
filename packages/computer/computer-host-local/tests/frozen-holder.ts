// Holds the desktop of the testbed in a process of its own, for a test to stop dead: types a long text, then keeps trying.
import { APP, realDesktop } from './real-desktop.ts'

const say = (line: object) => void process.stdout.write(`${JSON.stringify(line)}\n`)
const { helper, desktop, refOf } = realDesktop(process.argv[2])
const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
if (opened.kind === 'refused') throw new Error(opened.refusal.why)
const { window } = opened.value.window
const on = await refOf('s', window, 'text field')
const text = 'abcdefghij'.repeat(80)
const fill = { do: 'fill', on, text, where: 'all', finish: 'leave' } as const
const act = () => desktop.act('mine', 's', { allowed: APP, window, steps: [fill], look: false })
say({ kind: 'typing' })
const waiting = [act(), act()]
for (const each of waiting) say({ kind: 'acted', answer: await each })
for (let more = 0; more < 10; more += 1) say({ kind: 'more', answer: await act() })
desktop.end()
await helper.close()
process.exit(0)
