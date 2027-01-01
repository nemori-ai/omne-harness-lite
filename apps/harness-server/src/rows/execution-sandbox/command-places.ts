import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'
import type { ToolFailure } from '@omne-harness/tool-contract'
import type { EnvironmentPermission } from '../../entry/tool-layers.ts'
import type { TenantIndependentSettingsService } from '../governance/independent-settings-service.ts'
import type { SandboxStanding } from './standing.ts'

const ITEM = 'level'
const LEVELS: readonly EnvironmentPermission[] = ['computed', 'never-host', 'host']
const DEFAULT: EnvironmentPermission = 'computed'

const WHY_NONE = {
  'not-listed': '这次部署没有装沙箱',
  'no-way-here': '这个操作系统上还没有沙箱',
  'does-not-hold': '沙箱启动时自检没有通过',
  'called-off': '沙箱还没自检完，服务端就停了',
} as const

const standingText = (standing: SandboxStanding): string =>
  standing.kind === 'holds'
    ? '这台电脑有沙箱：命令关在里面跑，只写得了工作区，读不到私钥和登录，连陌生的地方要先问你。'
    : `这台电脑现在没有沙箱：${WHY_NONE[standing.why]}。命令直接在电脑上跑，每次先问你。`

/** Where commands may run, for a person to set. The text tells whether this machine has a sandbox, which a restart may change. */
export const commandPlacesSettings = (standing: SandboxStanding): SettingDefinitions =>
  SettingDefinitionsSchema.parse({
    providerId: 'execution',
    definitionId: 'command-places',
    version: '1',
    groups: [
      {
        id: 'command-places',
        parentId: null,
        title: '命令在哪里跑',
        description: standingText(standing),
        order: 0,
      },
    ],
    items: [
      {
        id: ITEM,
        groupId: 'command-places',
        category: 'placement-identity',
        presentation: {
          title: '命令在哪里跑',
          description: `管 agent 起命令的工具：Shell，和你或 agent 自己做的脚本工具。${standingText(standing)}`,
          impact: '对之后的每一次调用生效，已经在跑的不受影响。换了之后，原先开着的终端接不上。',
          clear: '回到默认：由系统决定。',
          adoption: 'next-read',
          byPerson: true,
          enumLabels: [
            {
              value: 'computed',
              title: '由系统决定',
              description: '有沙箱就在沙箱里跑；要碰电脑本身的，先问你。',
            },
            {
              value: 'never-host',
              title: '绝不直接在电脑上跑',
              description: '只在沙箱里跑。没有沙箱时，一条命令都不跑。',
            },
            {
              value: 'host',
              title: '直接在电脑上跑',
              description: '不用沙箱，每次照「在宿主机上执行」那道权限判。',
            },
          ],
        },
        valueSchema: { type: 'string', enum: LEVELS },
        default: { kind: 'value', value: DEFAULT },
        merge: 'override',
        sensitivity: 'ordinary',
      },
    ],
  })

const KEYED = commandPlacesSettings({ kind: 'holds' })
const unavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: 'settings', diagnostic })

/** What the tenant set, read at every ask. What cannot be read is no value: nothing runs on a guess of it. */
export const commandPlacesReader =
  (settings: () => Pick<TenantIndependentSettingsService, 'valuesOf'> | undefined) =>
  async (tenant: TenantId): Promise<Outcome<EnvironmentPermission, ToolFailure>> => {
    const service = settings()
    const text = tenantCodec.encode(tenant)
    if (service === undefined || !text.ok) return unavailable('where commands may run is not there')
    const set = await service.valuesOf(text.value, KEYED).catch(() => 'unknown' as const)
    if (set === 'unknown') return unavailable('where commands may run cannot be read now')
    const found = LEVELS.find(level => level === (set[ITEM] ?? DEFAULT))
    return found === undefined
      ? unavailable('where commands may run is no known value')
      : succeed(found)
  }
