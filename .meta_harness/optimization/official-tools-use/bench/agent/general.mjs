// 课题用的通用 agent：general.json 里的定义，写成一份 AGENT.md，交给部署里的租户持有。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { definition } = JSON.parse(readFileSync(new URL('general.json', import.meta.url), 'utf8'))

/** 这份定义的 AGENT.md：换上名字与起步的型号，另外常驻这几个 MCP 接入点。 */
export function generalAgent({ name, model, residentMcp = [] }) {
  const fields = {
    name,
    type: definition.type,
    summary: definition.summary,
    attributes: definition.attributes.map(each => each.item),
    defaultModel: { name: model },
    references: [
      ...definition.references.map(({ capability, resident }) => ({ ...capability, resident })),
      ...residentMcp.map(endpoint => ({ category: 'mcp', name: endpoint, resident: true })),
    ],
  }
  const text = definition.instructions.map(section => section.text.trim()).join('\n\n')
  return `---\n${JSON.stringify(fields, null, 2)}\n---\n\n${text}\n`
}

/** 把它发布给部署 `d` 里登录着的人。 */
export function publishGeneral(d, given) {
  const dir = d.file(`agents/${given.name}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENT.md'), generalAgent(given))
  const made = d.omne(['asset', 'create', `AgentDefinition:${given.name}`, '--dir', dir])
  if (made.status !== 0)
    throw new Error(`definition ${given.name}: ${made.stdout.slice(-400)}${made.stderr}`)
}
