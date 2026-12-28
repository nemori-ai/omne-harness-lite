import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'

const ITEM = 'told'
const TITLE = '让 agent 知道目录是什么'

export const workspaceTellingConventionsSettings: SettingDefinitions =
  SettingDefinitionsSchema.parse({
    providerId: 'workspace',
    definitionId: 'telling-conventions',
    version: '1',
    groups: [
      {
        id: 'telling-conventions',
        parentId: null,
        title: '目录的约定',
        description: '工作区里可以写明某个目录是什么，例如「docs 是一个 Obsidian 库」。',
        order: 0,
      },
    ],
    items: [
      {
        id: ITEM,
        groupId: 'telling-conventions',
        category: 'preference',
        presentation: {
          title: TITLE,
          description:
            '打开之后，agent 每一步开始之前就知道哪个目录是什么，和认得它的 Plugin 写的那一句说明。关着时不读，也不说；你自己照样能按约定看目录，agent 照样能用 Plugin 带来的工具和 Skill。',
          impact: '下一步起生效。只对写明了的目录有用，没写的一句不多说。',
          clear: '回到默认：关。',
          adoption: 'next-read',
          experiment: {
            consequence:
              '提示里多一小段工作区文件和 Plugin 写的字。遇到少见的规矩、你又没提醒它时，差别很大：量过一种，开着 16 次做对 15 次，关着只对 4 次。它本来就懂的，例如 Obsidian，开了没有更对，只更慢更贵。',
            owner: '工作区领域',
            review: '0.2.0',
          },
        },
        valueSchema: { type: 'boolean' },
        default: { kind: 'value', value: false },
        merge: 'override',
        sensitivity: 'ordinary',
      },
    ],
  })

/** Whether agents are told what a directory is, by what a tenant set. */
export const conventionsAreTold = (set: Readonly<Record<string, unknown>>): boolean =>
  set[ITEM] === true
