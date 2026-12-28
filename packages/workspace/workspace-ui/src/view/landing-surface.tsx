import {
  Disclosure,
  EmptyState,
  FileIcon,
  InlineNotice,
  LoadingState,
  Prose,
  RetryIcon,
} from '@omne-harness/ui-kit'
import type { WorkspaceLandingReadBody } from '@omne-harness/workspace-protocol'
import { useEffect, useState } from 'react'
import type { WorkspaceAt } from '../model/copies-book.ts'
import type { Reading } from '../model/reading.ts'
import { landingSaid } from '../model/landing-words.ts'
import { shortNames } from '../model/copy-words.ts'
import type { LandedFile, TwoSides } from '../model/landed-files.ts'
import { workspaceLandingChanges } from '../parts.ts'
import type { ComparesFiles } from '../ports.ts'
import { useCompares } from './use-compares.ts'

export type LandingSeen = Readonly<{ at: WorkspaceAt; landing: string }>
export type LandingReads = Readonly<{
  read: (of: LandingSeen) => Promise<Reading<WorkspaceLandingReadBody>>
  sides: (of: LandingSeen, file: LandedFile) => Promise<TwoSides>
  compares: ComparesFiles
}>

const HOW = { added: '新加', changed: '改了', removed: '删掉', renamed: '改名' } as const

function FileChange({
  of,
  file,
  reads,
}: Readonly<{ of: LandingSeen; file: LandedFile; reads: LandingReads }>) {
  const [sides, setSides] = useState<TwoSides | null>(null)
  const [turn, again] = useState(0)
  const compare = useCompares(reads.compares)
  useEffect(() => {
    let isLive = true
    setSides(null)
    void reads.sides(of, file).then(read => (isLive ? setSides(read) : undefined))
    return () => void (isLive = false)
  }, [of, file, reads, turn])
  if (sides === null) return <LoadingState label="正在读前后两版…" />
  if (sides.kind === 'not-read')
    return (
      <InlineNotice
        tone="neutral"
        role="status"
        action={{ label: '再读一次', icon: RetryIcon, onClick: () => again(count => count + 1) }}
      >
        现在看不了它的改动：{sides.reason}。
      </InlineNotice>
    )
  const { before, after } = sides
  return compare === null ? (
    <p role="status">现在没有能比较两版的画法。</p>
  ) : (
    compare({ name: (after ?? before)?.facts().name ?? file.path, before, after })
  )
}

function FileRow({
  name,
  file,
  isFirst,
  ...rest
}: Readonly<{
  name: string
  file: LandedFile
  isFirst: boolean
  of: LandingSeen
  reads: LandingReads
}>) {
  const [isOpen, open] = useState(isFirst)
  const [wasOpen, keep] = useState(isFirst)
  const above = file.path === name ? '' : file.path.slice(0, -name.length)
  return (
    <li>
      <Disclosure
        open={isOpen}
        onOpenChange={next => {
          open(next)
          if (next) keep(true)
        }}
        label={
          <>
            <strong>{name}</strong> <span>{HOW[file.how]}</span>{' '}
            <span className="workspace-landing-path">
              {file.how === 'renamed' ? `原来是 ${file.from}` : above}
            </span>
          </>
        }
      >
        {wasOpen ? <FileChange file={file} {...rest} /> : null}
      </Disclosure>
    </li>
  )
}

function Brought({
  brought,
  ...from
}: Readonly<{ brought: WorkspaceLandingReadBody; of: LandingSeen; reads: LandingReads }>) {
  const { landing, files, count } = brought
  const { checked, command } = landingSaid(landing)
  const names = shortNames(files.map(({ path }) => path))
  return (
    <div className="workspace-landing-changes" {...workspaceLandingChanges.props}>
      <p>
        {`${String(count)} 个文件，${checked}`}
        {command === null ? null : (
          <>
            {' '}
            <code>{command}</code>
          </>
        )}
      </p>
      {landing.kind === 'own' && landing.about !== '' ? (
        <div className="workspace-landing-about">
          <Prose text={landing.about} unlinked />
        </div>
      ) : null}
      {files.length === 0 ? (
        <EmptyState icon={FileIcon} title="这一次带来的文件已经列不出来了。" />
      ) : (
        <ul>
          {files.map((file, index) => (
            <FileRow
              key={file.path}
              name={names[index] ?? file.path}
              file={file}
              isFirst={index === 0}
              {...from}
            />
          ))}
        </ul>
      )}
      {count > files.length ? (
        <p>{`还有 ${String(count - files.length)} 个文件没有列出。`}</p>
      ) : null}
    </div>
  )
}

/** What one landing brought, file by file, and nothing of what others wrote beside it. */
export function LandingSurface({ of, reads }: Readonly<{ of: LandingSeen; reads: LandingReads }>) {
  const [reading, setReading] = useState<Reading<WorkspaceLandingReadBody>>({ kind: 'unread' })
  const [turn, again] = useState(0)
  useEffect(() => {
    let isLive = true
    void reads.read(of).then(read => (isLive ? setReading(read) : undefined))
    return () => void (isLive = false)
  }, [of, reads, turn])
  if (reading.kind === 'unread') return <LoadingState label="正在读这一次的改动…" />
  if (reading.kind === 'unreadable')
    return (
      <InlineNotice
        tone="neutral"
        role="status"
        action={{ label: '再读一次', icon: RetryIcon, onClick: () => again(count => count + 1) }}
      >
        现在读不到这一次的改动：{reading.reason}。
      </InlineNotice>
    )
  return <Brought brought={reading.value} of={of} reads={reads} />
}
