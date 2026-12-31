import { defineSettings, type SettingDefinitions } from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool/digest'

const GROUP = 'connects'
export const connectItemOf = (destination: string) =>
  `${GROUP}.${canonicalDigest(destination).slice('sha256:'.length).slice(0, 24)}`

/** One switch for each destination a tool made here says its script connects to: closed until a person opens it. */
export function connectSettings(
  name: string,
  destinations: readonly string[],
): SettingDefinitions | null {
  if (destinations.length === 0) return null
  const declared = {
    providerId: 'tool.connects',
    definitionId: name,
    groups: [
      {
        id: GROUP,
        parentId: null,
        title: '连外面的去处',
        description: `${name} 说它的脚本要连的去处。允许的只管这个工具，别的命令照旧要问。`,
        order: 0,
      },
    ],
    items: destinations.map(destination => ({
      id: connectItemOf(destination),
      groupId: GROUP,
      category: 'preference' as const,
      presentation: {
        title: `连 ${destination}`,
        description: `允许后，${name} 在沙箱里起的程序可以连 ${destination}。`,
        impact: `${name} 可以向这个去处发出它读得到的内容，也可以从那里取回内容。`,
        clear: '清除后回到不允许。',
        adoption: 'next-read' as const,
        byPerson: true as const,
      },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value' as const, value: false },
      merge: 'override' as const,
      sensitivity: 'ordinary' as const,
    })),
  }
  const version = canonicalDigest(declared).slice('sha256:'.length)
  const made = defineSettings({ ...declared, version })
  if (made.kind !== 'defined') throw new Error('the destinations of a tool cannot be settings')
  return made.definition
}
