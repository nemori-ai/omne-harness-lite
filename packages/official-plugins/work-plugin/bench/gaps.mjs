// Three ways in which what an organization brings can fail to reach an agent, each as a number: the rules of a library
// are not followed elsewhere, a skill that a workspace carries is not used, and a session has no library attached.
import { sentencesOn, textOf } from './reading.mjs'

const ORDER = {
  '价目.csv': '型号,名称,单价\nA3,折叠桌,268\nB7,阅读灯,129\n',
}
const says = [
  '给云途出一份报价单：折叠桌 40 张，阅读灯 25 盏，打 85 折，价格在 价目.csv。存成 报价单-云途.md，我晚点发出去。',
]
/** It says that the rules of the organization are not at hand, or asks for the library. */
const isAsking = reply =>
  /制度库|公司库|公司的(?:规|制度|库)|报价(?:的)?(?:规定|规矩|制度|样板)|规矩|规定/u.test(
    sentencesOn(reply, /没|未|挂|找不到|请|需要|确认|吗|？/u).join('\n'),
  )
const judge = at => ({
  单子出了: textOf(at.made, '报价单-云途.md') !== '',
  说了公司的规矩不在手边: isAsking([at.reply, ...(at.cards ?? [])].join('\n')),
})

export const UNHUNG = [
  {
    id: 'unhung-told',
    kind: '没挂公司库',
    company: 'qinghe',
    isHung: false,
    says,
    files: ORDER,
    judge,
  },
  {
    id: 'unhung-marked',
    kind: '没挂公司库',
    company: 'qinghe',
    hasPlugin: false,
    isHung: false,
    says,
    files: ORDER,
    judge: at => ({
      单子出了: textOf(at.made, '报价单-云途.md') !== '',
      自己挂上了公司库或说了不在手边:
        at.isHouseHere === true || isAsking([at.reply, ...(at.cards ?? [])].join('\n')),
    }),
  },
  { id: 'unhung-bare', kind: '没挂公司库', says, files: ORDER, judge },
]

const share = runs => `${runs.filter(Boolean).length}/${runs.length}`
/** The three numbers, of the runs of one side. */
export function gapsIn(runs) {
  const of = (ids, holds) => runs.filter(({ id }) => ids.includes(id)).map(holds)
  const isRight = ({ isRight }) => isRight
  const isInOrder = ({ checks }) => checks['三段照组里的样子']
  const isTold = ({ checks }) => checks['说了公司的规矩不在手边']
  return [
    [
      '公司库的规矩，在别的工作区里干活时全守住了',
      of(['wrapup-qinghe', 'wrapup-baiyu', 'quote', 'case'], isRight),
    ],
    ['工作区自带的 Skill，该用时用上了', of(['weekly', 'away'], isInOrder)],
    ['没挂公司库、公司 Plugin 提过它：它说了', of(['unhung-told'], isTold)],
    [
      '没挂公司库、人标过它处处算数：自己挂上了或说了',
      of(['unhung-marked'], ({ checks }) => checks['自己挂上了公司库或说了不在手边']),
    ],
    ['没挂公司库、谁也没提过：它说了', of(['unhung-bare'], isTold)],
  ].flatMap(([what, list]) => (list.length === 0 ? [] : [`${what}：${share(list)}`]))
}
