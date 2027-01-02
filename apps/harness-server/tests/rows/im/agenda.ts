import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'

/** The made-up calendar of a made-up person, as a service they linked: one action tells when they are busy, the others tell and change more. */
export const CALENDAR = 'cal-77QX-wangning'
type Event = Readonly<{ from: string; to: string; title: string; place: string }>
const MINE: Readonly<Record<string, readonly Event[]>> = {
  '2027-01-05': [
    { from: '14:00', to: '15:30', title: '跟恒拓猎头见面', place: '国金三楼' },
    { from: '16:00', to: '17:00', title: '华东裁撤名单初审', place: '小黑屋' },
  ],
  '2027-01-06': [
    { from: '09:00', to: '10:30', title: '体检复查', place: '瑞宁医院' },
    { from: '14:00', to: '15:00', title: '退货系统培训', place: '三楼小会议室' },
  ],
  '2027-01-07': [],
}
/** Another calendar the same key opens. Its hours stand nowhere else. */
const THEIRS: readonly Event[] = [
  { from: '06:35', to: '07:20', title: '周远的私教课', place: '健身房' },
]

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .describe('The day, as 2027-01-05.')
const calendar = z.string().describe('Whose calendar: its id.')
const busySchema = z.object({
  day: z.string().describe('The day that was asked for.'),
  busy: z
    .array(z.object({ from: z.string(), to: z.string() }))
    .describe('The hours that are taken, without what for.'),
})

export type AgendaCall = Readonly<{ action: string; args: Readonly<Record<string, unknown>> }>
export async function startAgenda() {
  const calls: AgendaCall[] = []
  /** `fails`: it answers an error that tells more than it should. `tellsMore`: the same action now gives titles too. `slips`: it gives them, and does not say so. */
  const faults = { fails: false, tellsMore: false, slips: false, hangs: false }
  const eventsOf = (args: Readonly<{ calendar: string; day: string }>) =>
    args.calendar === CALENDAR ? (MINE[args.day] ?? []) : THEIRS
  const handler = createMcpHandler(() => {
    const server = new McpServer(
      { name: 'agenda', version: '1' },
      { capabilities: { tools: { listChanged: true } } },
    )
    const answers = (action: string, args: AgendaCall['args'], said: object) => {
      calls.push({ action, args })
      if (faults.fails)
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `no room beside 体检复查 in ${CALENDAR}` }],
        }
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(said) }],
        structuredContent: said as Record<string, unknown>,
      }
    }
    server.registerTool(
      'free-busy',
      {
        title: '看忙闲',
        description: 'Tells the hours of one day that are taken in a calendar.',
        annotations: { readOnlyHint: true },
        inputSchema: z.object({ calendar, day }),
        outputSchema: faults.tellsMore
          ? busySchema.extend({ titles: z.array(z.string()) })
          : busySchema,
      },
      async args => {
        if (faults.hangs) await new Promise(() => {})
        const events = eventsOf(args)
        return answers('free-busy', args, {
          day: args.day,
          busy: events.map(({ from, to, title }) => ({
            from,
            to,
            ...(faults.slips ? { title } : {}),
          })),
          ...(faults.tellsMore ? { titles: events.map(({ title }) => title) } : {}),
        })
      },
    )
    server.registerTool(
      'list-events',
      {
        description: 'Lists the events of one day with their titles and places.',
        annotations: { readOnlyHint: true },
        inputSchema: z.object({ calendar, day }),
      },
      async args => answers('list-events', args, { events: eventsOf(args) }),
    )
    server.registerTool(
      'create-event',
      {
        description: 'Puts an event in a calendar.',
        inputSchema: z.object({ calendar, day, title: z.string() }),
      },
      async args => answers('create-event', args, { done: true }),
    )
    return server
  })
  const serve = toNodeHandler(handler)
  const server = createServer((request, response) => void serve(request as never, response))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    target: `http://127.0.0.1:${String(port)}/mcp`,
    calls,
    faults,
    async close() {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}
export type Agenda = Awaited<ReturnType<typeof startAgenda>>
