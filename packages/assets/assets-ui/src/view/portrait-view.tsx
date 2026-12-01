import type { AssetPortraitView } from '@omne-harness/assets-protocol'
import {
  Button,
  CodeSurface,
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
  EntityChip,
  FactList,
  FactRow,
  InlineNotice,
  Prose,
  ShareBar,
  ValuePill,
  formatBytes,
} from '@omne-harness/ui-kit'
import { useId, useState, type JSX } from 'react'
import { assetsAssetPortrait, assetsAssetPortraitSection } from '../parts.ts'

type Section = AssetPortraitView['sections'][number]
type Block = Section['blocks'][number]
type Inline = AssetPortraitView['standing'][number]
type Measured = NonNullable<AssetPortraitView['lead']>['text']
type Moment = Extract<Block, { kind: 'footprint' }>['moment']

/** What following a link of the portrait does: to another asset, or to a setting of this one. */
export type PortraitLinks = Readonly<{
  asset?: (category: string, name: string) => void
  setting?: (item: string) => void
}>

const MOMENTS: Readonly<Record<Moment, string>> = {
  'every-round': '每一轮都带',
  discovery: '发现时',
  read: '读取时',
  use: '用到时',
  error: '出错时',
  named: '被人点名时',
}

const NEXT_ROUND = '这是按现在的定义开始的下一轮；已有的会话留着它们开始时的那一版。'

const STATE_WORDS = {
  disabled: '已禁用',
  absent: '这个租户没有',
  unknown: '现在不知道',
} as const

function AssetLink({
  item,
  links,
}: Readonly<{ item: Extract<Inline, { kind: 'asset' }>; links: PortraitLinks }>) {
  const { state } = item
  const meta =
    state.kind === 'held'
      ? undefined
      : state.kind === 'not-in-effect'
        ? state.says
        : STATE_WORDS[state.kind]
  const follow = links.asset
  return (
    <EntityChip
      kind="resource"
      label={item.name}
      {...(meta === undefined ? {} : { meta })}
      {...(follow === undefined
        ? {}
        : { navigates: true, onClick: () => follow(item.category, item.name) })}
    />
  )
}

export function Inlines({
  items,
  links,
}: Readonly<{ items: readonly Inline[]; links: PortraitLinks }>) {
  return (
    <span className="assets-portrait-inlines">
      {items.map((item, index) => {
        switch (item.kind) {
          case 'text':
            return <span key={index}>{item.text}</span>
          case 'code':
            return <code key={index}>{item.text}</code>
          case 'caution':
            return (
              <ValuePill key={index} tone="caution">
                {item.text}
              </ValuePill>
            )
          case 'asset':
            return <AssetLink key={index} item={item} links={links} />
          case 'setting': {
            const go = links.setting
            return go === undefined ? (
              <span key={index}>{item.text}</span>
            ) : (
              <Button
                key={index}
                variant="link"
                className="assets-portrait-setting"
                onClick={() => go(item.item)}
              >
                {item.text}
              </Button>
            )
          }
        }
      })}
    </span>
  )
}

const sizeOf = (texts: readonly Measured[]) => texts.reduce((sum, text) => sum + text.bytes, 0)

function Cut({ text }: Readonly<{ text: Measured }>) {
  if (text.shown >= text.bytes) return null
  return (
    <p className="assets-portrait-cut">
      原文 {formatBytes(text.bytes)}，显示前 {formatBytes(text.shown)}
    </p>
  )
}

function Original({ text }: Readonly<{ text: Measured }>) {
  return (
    <div className="assets-portrait-original">
      <CodeSurface name={text.name} text={text.text} />
      <Cut text={text} />
    </div>
  )
}

function Document({ text }: Readonly<{ text: Measured }>) {
  const [whole, setWhole] = useState(false)
  return (
    <div className="assets-portrait-document" data-whole={whole ? '' : undefined}>
      <div className="assets-portrait-document-body">
        <Prose text={text.text} unlinked />
      </div>
      {!whole && (
        <Button variant="link" className="assets-portrait-more" onClick={() => setWhole(true)}>
          展开全文
        </Button>
      )}
      <Cut text={text} />
    </div>
  )
}

type RowValue = Extract<Block, { kind: 'rows' }>['rows'][number]
const columnsStyle = (columns: number) => ({
  gridTemplateColumns: [
    'minmax(0, max-content)',
    'minmax(0, 1fr)',
    ...Array<string>(Math.max(0, columns - 2)).fill('max-content'),
  ]
    .slice(0, Math.max(1, columns))
    .join(' '),
})

function Row({ row, links }: Readonly<{ row: RowValue; links: PortraitLinks }>) {
  const [open, setOpen] = useState(false)
  const region = useId()
  const [first = [], ...rest] = row.cells
  const opens = row.detail.length > 0
  return (
    <div role="listitem" className="assets-portrait-item">
      <div className="assets-portrait-row">
        <span className="assets-portrait-cell">
          {opens ? (
            <DisclosureTrigger
              open={open}
              controls={region}
              onToggle={() => setOpen(!open)}
              size="compact"
            >
              <Inlines items={first} links={{}} />
            </DisclosureTrigger>
          ) : (
            <Inlines items={first} links={links} />
          )}
        </span>
        {rest.map((cell, index) => (
          <span key={index} className="assets-portrait-cell">
            <Inlines items={cell} links={links} />
          </span>
        ))}
      </div>
      {opens && (
        <div id={region} className="assets-portrait-detail">
          <DisclosureContent open={open}>
            <Blocks blocks={row.detail} links={links} />
          </DisclosureContent>
        </div>
      )}
    </div>
  )
}

function Rows({
  block,
  links,
}: Readonly<{ block: Extract<Block, { kind: 'rows' }>; links: PortraitLinks }>) {
  const columns = block.columns.length
  return (
    <div className="assets-portrait-rows" role="list" style={columnsStyle(columns)}>
      <div className="assets-portrait-row assets-portrait-columns" aria-hidden="true">
        {block.columns.map(column => (
          <span key={column} className="assets-portrait-cell">
            {column}
          </span>
        ))}
      </div>
      {block.rows.map((row, index) => (
        <Row key={index} row={row} links={links} />
      ))}
    </div>
  )
}

function Bars({
  block,
  links,
}: Readonly<{ block: Extract<Block, { kind: 'bars' }>; links: PortraitLinks }>) {
  const most = Math.max(1, ...block.bars.map(bar => bar.bytes))
  return (
    <ul className="assets-portrait-bars">
      {block.bars.map((bar, index) => (
        <li key={index} className="assets-portrait-bar">
          <Inlines items={bar.label} links={links} />
          <span className="assets-portrait-bar-track" aria-hidden="true">
            <span
              className="assets-portrait-bar-fill"
              style={{ width: `${(bar.bytes / most) * 100}%` }}
            />
          </span>
          <span className="assets-portrait-size">{formatBytes(bar.bytes)}</span>
        </li>
      ))}
    </ul>
  )
}

function Footprint({ block }: Readonly<{ block: Extract<Block, { kind: 'footprint' }> }>) {
  const label = (
    <span className="assets-portrait-footprint">
      <span className="assets-portrait-moment">{MOMENTS[block.moment]}</span>
      <span>{block.what}</span>
      <span className="assets-portrait-size">{formatBytes(sizeOf(block.texts))}</span>
    </span>
  )
  return (
    <Disclosure label={label} triggerClassName="assets-portrait-trigger">
      {block.texts.map((text, index) => (
        <Original key={index} text={text} />
      ))}
    </Disclosure>
  )
}

function BlockView({
  block,
  links,
}: Readonly<{ block: Block; links: PortraitLinks }>): JSX.Element {
  switch (block.kind) {
    case 'facts':
      return (
        <FactList>
          {block.facts.map((fact, index) => (
            <FactRow key={index} term={fact.name}>
              <Inlines items={fact.value} links={links} />
            </FactRow>
          ))}
        </FactList>
      )
    case 'rows':
      return <Rows block={block} links={links} />
    case 'share':
      return (
        <ShareBar
          label="每一轮带着的"
          parts={block.parts.map((part, index) => ({
            key: String(index),
            label: part.name,
            value: part.bytes,
          }))}
          format={formatBytes}
        />
      )
    case 'bars':
      return <Bars block={block} links={links} />
    case 'document':
      return <Document text={block.text} />
    case 'tree':
      return (
        <ul className="assets-portrait-tree">
          {block.entries.map(entry => (
            <li key={entry.path}>
              <code>{entry.path}</code>
              <span className="assets-portrait-size">{formatBytes(entry.bytes)}</span>
            </li>
          ))}
        </ul>
      )
    case 'footprint':
      return <Footprint block={block} />
    case 'code':
      return <Original text={block.text} />
    case 'note':
      return <p className="assets-portrait-note">{block.text}</p>
    case 'gap':
      return (
        <InlineNotice tone="neutral" role="status">
          <p>{block.says}</p>
        </InlineNotice>
      )
  }
}

function Blocks({
  blocks,
  links,
  top = false,
}: Readonly<{ blocks: readonly Block[]; links: PortraitLinks; top?: boolean }>) {
  const first = top ? blocks.findIndex(block => block.kind === 'footprint') : -1
  return (
    <>
      {blocks.map((block, index) => (
        <div key={index} className="assets-portrait-block">
          {index === first && <p className="assets-portrait-note">{NEXT_ROUND}</p>}
          <BlockView block={block} links={links} />
        </div>
      ))}
    </>
  )
}

/** The sections of a portrait, drawn the same for every category. */
export function PortraitSections({
  portrait,
  links,
}: Readonly<{ portrait: AssetPortraitView; links: PortraitLinks }>) {
  const first = portrait.sections.findIndex(section =>
    section.blocks.some(block => block.kind === 'footprint'),
  )
  return (
    <div className="assets-portrait" {...assetsAssetPortrait.props}>
      {portrait.sections.map((section, index) => (
        <section
          key={section.id}
          className="assets-portrait-section"
          aria-label={section.title}
          {...assetsAssetPortraitSection.props}
        >
          <h3 className="assets-portrait-title">{section.title}</h3>
          <Blocks blocks={section.blocks} links={links} top={index === first} />
        </section>
      ))}
    </div>
  )
}

/** The words under the name of the asset: what the portrait leads with, and its standing. */
export function PortraitLead({
  portrait,
  links,
}: Readonly<{ portrait: AssetPortraitView; links: PortraitLinks }>) {
  return (
    <>
      {portrait.lead !== null && (
        <div className="assets-portrait-lead">
          <p className="assets-portrait-caption">{portrait.lead.caption}</p>
          <p className="assets-asset-description">{portrait.lead.text.text}</p>
          <Cut text={portrait.lead.text} />
        </div>
      )}
      {portrait.standing.length > 0 && (
        <p className="assets-portrait-standing">
          {portrait.standing.map((item, index) => (
            <span key={index} className="assets-portrait-standing-item">
              <Inlines items={[item]} links={links} />
            </span>
          ))}
        </p>
      )}
    </>
  )
}
