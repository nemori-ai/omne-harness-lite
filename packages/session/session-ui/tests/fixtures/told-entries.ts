import type { WireEntry } from '../../src/model/content.ts'
import type { Plain } from '../../src/model/plain.ts'
import { plainEntry } from './frames.ts'

const AT = { workspace: 'wsp_1', instance: 'wsi_1' }

export const file = (path: string, lines: Plain = [{ start: 9, count: 1 }], more: object = {}) => ({
  path,
  how: 'changed',
  lines,
  ...more,
})
export const change = (id: string, files: readonly object[], more: object = {}) =>
  ({ id, ...AT, by: { kind: 'person' }, name: null, files, ...more }) as unknown as Plain

/** The reminder as it was put into the session, and what a step wrote as it took it. */
export function told(at: number, input: string, changes: readonly Plain[]): readonly WireEntry[] {
  const message = {
    id: `msg_${input}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: 'b',
        visibility: { toHuman: true, toModel: true },
        text: 'The words of the reminder.',
      },
    ],
  }
  const source = { name: 'session.workspace-changes', label: 'x', role: 'system_reminder' }
  return [
    plainEntry(String(at), String(at), 'message.system_reminder', { message }),
    plainEntry(String(at + 1), String(at), 'intake.routed', {
      input,
      source,
      othersChanged: changes as Plain[],
    }),
  ]
}
export const taken = (at: number, input: string): WireEntry =>
  plainEntry(String(at), String(at), 'message.delivered', {
    input,
    message: {
      id: `msg_${input}`,
      role: 'system_reminder',
      blocks: [{ kind: 'text', id: 'b', visibility: { toHuman: true, toModel: true }, text: 'x' }],
    },
  })
