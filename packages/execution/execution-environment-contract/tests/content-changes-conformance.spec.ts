import { expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { originRef, type FileRequest } from '@omne-harness/execution-environment-contract'
import {
  contentChangesConformance,
  createMemoryFileSystem,
  runConformanceCase,
  type ContentChangesSubject,
} from '@omne-harness/execution-environment-contract/testing'

const parsed = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)
if (!parsed.ok) throw new Error('tenant fixture')
const access = { principal: 'test', tenant: parsed.value }

function subject(): ContentChangesSubject {
  const { facility, objectToken, peek } = createMemoryFileSystem({ directories: ['work'] })
  const request = async (path: string, objectAt = path): Promise<FileRequest<unknown>> => ({
    requestId: 'r',
    access,
    origin: originRef('origin'),
    binding: { kind: 'host_machine' },
    path,
    named: objectToken(objectAt) ?? null,
  })
  return {
    facility,
    directory: 'work',
    by: 'exchange',
    request,
    async put(path, text) {
      const bytes = new TextEncoder().encode(text)
      await facility.write({ ...(await request(path, 'work')), mode: 'create', bytes })
    },
    async textAt(path) {
      const bytes = peek(path)
      return bytes && new TextDecoder().decode(bytes)
    },
  }
}

const cases = contentChangesConformance({ subject })
/** The double takes no removal and no batch on a content, and nothing comes in between in it. */
const beside = ['removes a file', 'holds something else', 'between the check']

it.each(cases.map(each => [each.name, each] as const))(
  'the memory double %s',
  async (name, each) => {
    const isBeside = beside.some(part => name.includes(part))
    expect((await runConformanceCase(each)).status).toBe(isBeside ? 'not-applicable' : 'pass')
  },
)

it('tells a facility that writes over what it was not asked to', async () => {
  const careless = (): ContentChangesSubject => {
    const made = subject()
    const write: typeof made.facility.write = request => {
      const asked = { ...request }
      delete asked.expected
      return made.facility.write(asked)
    }
    return { ...made, facility: { ...made.facility, write } }
  }
  const [conflicts] = contentChangesConformance({ subject: careless }).filter(({ name }) =>
    name.startsWith('answers a conflict'),
  )
  await expect(runConformanceCase(conflicts!)).rejects.toThrow()
})
