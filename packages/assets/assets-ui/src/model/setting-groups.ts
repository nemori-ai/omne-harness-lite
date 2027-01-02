import type { Row } from './settings-machine.ts'

export type SettingGroup = Readonly<{
  key: string
  title: string
  description: string
  rows: readonly Row[]
}>

const EXPERIMENTS = {
  key: 'experiments',
  title: '实验功能',
  description: '还在试的功能，缺省都关着。每一项写着打开之后可能怎样；试完之后，它会转正或撤掉。',
}

/** On trial, or given up after its trial: it is read with its like, whichever domain brought it. */
const isExperiment = ({ view }: Row): boolean =>
  view.kind === 'ordinary' && (view.experiment !== undefined || view.retired !== undefined)

/** Of no asset: a provider written `<category>:<name>` is an asset, and what it declared is changed on its page alone. */
const isOfNoAsset = ({ view: { owner } }: Row): boolean =>
  owner.kind === 'independent' && !owner.providerId.includes(':')

/** The groups as they were declared, and last the experiments of all of them. */
export function groupsOf(rows: readonly Row[]): readonly SettingGroup[] {
  const shown = rows.filter(isOfNoAsset)
  const experiments = shown.filter(isExperiment)
  const declared = declaredGroupsOf(shown.filter(row => !isExperiment(row)))
  return experiments.length === 0 ? declared : [...declared, { ...EXPERIMENTS, rows: experiments }]
}

function declaredGroupsOf(rows: readonly Row[]): readonly SettingGroup[] {
  const groups: { key: string; title: string; description: string; rows: Row[] }[] = []
  for (const row of rows) {
    const owner = row.view.owner
    if (owner.kind !== 'independent') continue
    const { id, title, description } = row.view.declaration.group
    const key = JSON.stringify([owner.providerId, owner.definitionId, id])
    const known = groups.find(group => group.key === key)
    if (known === undefined) groups.push({ key, title, description, rows: [row] })
    else known.rows.push(row)
  }
  return groups
}
