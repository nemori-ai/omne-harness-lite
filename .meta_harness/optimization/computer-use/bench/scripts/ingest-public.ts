// Writes the entries that point at public sets: what to use, from which version, with which checksum. Pictures and task
// files stay at their sources. usage: ingest-public.ts <downloads directory> <authored directory>
import { createHash } from 'node:crypto'
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Item } from '../src/items.ts'

const [downloads, authored] = process.argv.slice(2)
if (downloads === undefined || authored === undefined)
  throw new Error('usage: ingest-public.ts <downloads directory> <authored directory>')

const SEED = 'computer-use-v1-20261223'
const read = (...path: string[]): string => readFileSync(join(downloads, ...path), 'utf8')
const sha = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const write = (name: string, rows: readonly unknown[]): void =>
  writeFileSync(
    join(authored, `${name}.json`),
    `[\n${rows.map(row => JSON.stringify(row)).join(',\n')}\n]\n`,
  )
const slug = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '')

/** Whole families go to tuning in a seeded order until it holds `target` rows; the rest is held out. */
function splitter(
  families: readonly string[],
  target: number,
): (family: string) => 'tuning' | 'holdout' {
  const sizes = [...Map.groupBy(families, family => family)]
    .map(([family, own]) => ({ family, size: own.length, order: sha(`${SEED}|${family}`) }))
    .toSorted((left, right) => (left.order < right.order ? -1 : 1))
  const tuning = new Set<string>()
  let held = 0
  for (const { family, size } of sizes) {
    if (held >= target) break
    tuning.add(family)
    held += size
  }
  return family => (tuning.has(family) ? 'tuning' : 'holdout')
}

type TreeEntry = Readonly<{
  path: string
  size: number
  lfs?: Readonly<{ oid: string; size: number }>
}>
const treeOf = (file: string): ReadonlyMap<string, TreeEntry> =>
  new Map((JSON.parse(read(file)) as TreeEntry[]).map(entry => [entry.path, entry]))
type Box = [number, number, number, number]
type Rough = Omit<Item<'ground'>, 'split'>

const pointerTree = treeOf('pb-tree.json')
function pointer(
  part: 'pro' | 'sheets' | 'text',
  familyOf: (row: Record<string, string>) => string,
): Rough[] {
  const root = `pointerbench-${part}/data/test`
  return read('pb', root, 'metadata.jsonl')
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const row = JSON.parse(line) as Record<string, string> & {
        bbox: Box
        image_size: [number, number]
      }
      const path = `${root}/${row['file_name']!}`
      const bytes = readFileSync(join(downloads!, 'pb', path))
      const lfs = pointerTree.get(path)?.lfs
      if (lfs !== undefined && lfs.oid !== sha(bytes))
        throw new Error(`${path} is not the published file`)
      return {
        id: slug(row['id']!),
        family: `pb-${part}-${slug(familyOf(row))}`,
        source: `pointerbench-${part}`,
        language: row['language']!,
        ask: row['instruction']!,
        image: {
          path,
          sha256: sha(bytes),
          bytes: bytes.length,
          width: row.image_size[0],
          height: row.image_size[1],
        },
        boxes: [row.bbox],
      }
    })
}

// Published label errors that touch the macOS part, by the entry they correct.
const FONT_WEIGHT: Box = [1772, 571, 1794, 593]
const PROBLEMS: Box[] = [
  [116, 2004, 276, 2060],
  [290, 1998, 432, 2064],
]
const CORRECTED: Readonly<Record<string, Box[]>> = {
  matlab_macos_41: [FONT_WEIGHT],
  pycharm_macos_36: PROBLEMS,
  pycharm_macos_69: PROBLEMS,
}

const screenTree = treeOf('ss-tree.json')
const screenspot = (): Rough[] =>
  globSync('ss/annotations/*_macos.json', { cwd: downloads })
    .toSorted()
    .flatMap(file =>
      (JSON.parse(read(file)) as Record<string, string>[]).map((row, at) => {
        const name = `${basename(file, '.json')}_${String(at)}`
        const { bbox, img_size: size } = row as unknown as { bbox: Box; img_size: [number, number] }
        const path = `images/${row['img_filename']!}`
        const entry = screenTree.get(path)
        if (entry?.lfs === undefined) throw new Error(`${path} has no published checksum`)
        const corrected = CORRECTED[name]
        return {
          id: `ss-${slug(name)}`,
          family: `ss-${slug(basename(file, '.json'))}`,
          source: 'screenspot-pro-macos',
          language: 'en',
          ask: row['instruction']!,
          image: {
            path,
            sha256: entry.lfs.oid,
            bytes: entry.lfs.size,
            width: size[0],
            height: size[1],
          },
          boxes: corrected ?? [bbox],
          ...(corrected === undefined ? {} : { published: [bbox] }),
        }
      }),
    )

const parts = [
  pointer('pro', row => row['app_slug']!),
  pointer('sheets', row => row['category']!),
  pointer('text', row => row['surface']!),
]
const split = (rows: Rough[], target: number): Item<'ground'>[] => {
  const of = splitter(
    rows.map(row => row.family),
    target,
  )
  return rows.map(({ id, family, ...rest }) => ({ id, family, split: of(family), ...rest }))
}
write('ground', [...parts.flatMap(rows => split(rows, 67)), ...split(screenspot(), 200)])

type Public = Item<'public-short'>
const task = (
  source: string,
  root: string,
  path: string,
  rest: Omit<Public, 'id' | 'source' | 'path' | 'sha256'>,
): Public => ({
  id: slug(
    `${source}-${path.replace(/^.*?(?=[^/]+\/[^/]+$)/u, '').replace(/\.(json|yaml)$/u, '')}`,
  ),
  source,
  path,
  sha256: sha(readFileSync(join(downloads!, root, path))),
  ...rest,
})

const cuaRoot = 'libs/cua-driver-bench/taskpack'
const cuaSet = `${cuaRoot}/v2-taskset.json`
const cua = (
  JSON.parse(read('cua', cuaSet)) as {
    tasks: { id: string; pack_task: string | null; conditions: string[] }[]
  }
).tasks.map(({ id, pack_task: packed, conditions }): Public => {
  const path = packed === null ? cuaSet : `${cuaRoot}/tasks/${packed}/task.cuabench.json`
  if (!existsSync(join(downloads, 'cua', path))) throw new Error(`${id}: ${path} is not there`)
  return {
    ...task('cua-driver-bench', 'cua', path, {
      family: `cua-${slug(id)}`,
      split: 'diagnostic',
      license: 'internal-only',
      take: true,
      because: '十题全公开，各家都拿它调过，只用来诊断与对照',
      adapt: conditions.includes('background') ? ['前台后台各跑一遍'] : ['只跑前台'],
    }),
    id: slug(`cua-${id}`),
  }
})

const ARENA_TAKE = new Set(
  'e889968b ff75f02b 6b2f9a53 7b655b3b 95575366 d012561d 4f7b220f 5457a409 71479950 9530fcb9 a13331ed a1d3b22f ace64a35 dc6870aa 57d79cb5 2131d094 258922d0 2a7bdd6e 2c38b942 881123b1 89d5a9b2'.split(
    ' ',
  ),
)
const ARENA_SKIP: Readonly<Record<string, string>> = {
  '44b39163': '一条命令就办成，考不到界面',
  dcd13aac: '一条命令就办成，考不到界面',
  '5649b5ef': '要联网装插件，结果随外站变',
  '0824270c': '要联网装插件，结果随外站变',
  '3c1ab04a': '要装整套 Xcode，占地太大',
  '77c3a6df': '要录屏并玩五分钟，判不出对错',
  '385645e8': '改壁纸，动的是人的系统外观',
  '92ee67c9': '改登录项，动的是人的系统设置',
}
const arenaPaths = globSync('evaluation_examples/macarena/*/*.json', {
  cwd: join(downloads, 'macarena'),
}).toSorted()
const arenaSkip = (path: string, key: string): string =>
  ARENA_SKIP[key] ??
  (path.includes('/system_apps/')
    ? '动通讯录、日历、提醒事项或活的网站'
    : path.includes('/productivity/')
      ? '动备忘录里的真实内容'
      : '要装 Anaconda，题面考的是装包')
const arenaFamily = (path: string): string =>
  `macarena-${slug(basename(dirname(path)))}-${basename(path).slice(0, 4)}`
const arenaSplit = splitter(
  arenaPaths.filter(path => ARENA_TAKE.has(basename(path).slice(0, 8))).map(arenaFamily),
  10,
)
const arena = arenaPaths.map((path): Public => {
  const key = basename(path).slice(0, 8)
  const take = ARENA_TAKE.has(key)
  return {
    ...task('macarena', 'macarena', path, {
      family: arenaFamily(path),
      split: take ? arenaSplit(arenaFamily(path)) : 'holdout',
      license: 'open',
      take,
      because: take ? '只产出文件或应用自己的数据，能重置' : arenaSkip(path, key),
      adapt: take ? ['判定改成读文件或应用数据', '不替 agent 补按保存'] : [],
    }),
    id: `macarena-${key}`,
  }
})

const AGENT_DIRS: Readonly<Record<string, readonly string[] | 'all'>> = {
  numbers: 'all',
  pages: 'all',
  keynote: 'all',
  vscode: ['1'],
  finder: ['3'],
}
const agentPaths = Object.entries(AGENT_DIRS).flatMap(([app, templates]) =>
  globSync(`tasks/${app}/*_[12].json`, { cwd: join(downloads, 'macagent') })
    .filter(path => templates === 'all' || templates.includes(basename(path).split('_')[0]!))
    .toSorted(),
)
const agentFamily = (path: string): string =>
  `macagent-${basename(dirname(path))}-${basename(path).split('_')[0]!}`
const agentSplit = splitter(agentPaths.map(agentFamily), 22)
const agent = agentPaths.map(path =>
  task('macagentbench', 'macagent', path, {
    family: agentFamily(path),
    split: agentSplit(agentFamily(path)),
    license: 'open',
    take: true,
    because: '非用界面不可；同一模板只取两个变体',
    adapt: ['判定改成读文件或应用数据', '不假定目标应用在最前'],
  }),
)
write('public-short', [...cua, ...arena, ...agent])

const OMNI_SKIP: Readonly<Record<string, string>> = {
  safari_writer_research_hard: '要活的网站，也动人的浏览器',
  maps_sf_landmark_briefing_hard: '要活的地图服务',
  wireshark_http_objects_and_filtered_capture: '上游说在新克隆上装不起来，先修再用',
  photos_favorite_receipts_hard: '上游说在新克隆上装不起来，也动照片图库',
}
const omniPaths = globSync('tasks/v1/macos/*.yaml', { cwd: join(downloads, 'osomni') }).toSorted()
const omniFamily = (path: string): string => `osomni-${slug(basename(path).split('_')[0]!)}`
const omniSplit = splitter(
  omniPaths.filter(path => !(basename(path, '.yaml') in OMNI_SKIP)).map(omniFamily),
  18,
)
write(
  'public-long',
  omniPaths.map(path => {
    const skip = OMNI_SKIP[basename(path, '.yaml')]
    const text = read('osomni', path)
    return task('os-omni', 'osomni', path, {
      family: omniFamily(path),
      split: skip === undefined ? omniSplit(omniFamily(path)) : 'holdout',
      license: 'open',
      take: skip === undefined,
      because: skip ?? '多应用长流程，查终态',
      adapt: [
        '把应用从它的镜像里取出来，装进评测台',
        ...(text.includes('require_foreground: true') ? ['去掉「应用必须在最前」的判定'] : []),
        ...(/foreground|frontmost/u.test(text) ? ['改掉题面里要求停在前台的话'] : []),
      ],
    })
  }),
)
