import { mcpEndpointBodyContract } from '@omne-harness/mcp-contract'
import { dataBody } from '@omne-harness/plugin-host-local'
import { settingsIdentity, type SettingDefinitions } from '@omne-harness/settings'
import { expect, it } from 'vitest'
import { memberSettings } from '../../../src/rows/plugin-server/member-settings.ts'

const contract = mcpEndpointBodyContract()
const endpoint = (name: string) => ({ name, transport: 'streamable-http', auth: 'none' })
const declared = async (key: string) => {
  const [alongside] = await memberSettings(contract, 'plugin:local-life', key, endpoint(key))
  return alongside?.item as SettingDefinitions
}

it('every item of a member says which member it is of: they are read in one list with those of the others', async () => {
  const titles = [await declared('amap'), await declared('didi')].map(({ items }) =>
    items.map(item => item.presentation.title),
  )
  expect(titles).toEqual([
    ['amap：连接目标', 'amap：连接超时', 'amap：程序调用'],
    ['didi：连接目标', 'didi：连接超时', 'didi：程序调用'],
  ])
})

it('another wording is another version of the declaration and the same settings, so what was set goes on', async () => {
  const body = dataBody(endpoint('amap'))
  if (body.kind !== 'ok') throw new Error(body.kind)
  const own = (await contract.settings?.(body.value, { capabilityName: 'amap' }))!
  const member = await declared('amap')
  expect(member.version).not.toBe(own.version)
  const bare = {
    ...member,
    items: member.items.map(item => ({
      ...item,
      presentation: { ...item.presentation, title: item.presentation.title.slice('amap：'.length) },
    })),
  }
  expect(settingsIdentity(bare)).toEqual(settingsIdentity(member))
})
