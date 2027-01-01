// The paper: six kinds of question, two of each. A question is what a person would type, the files they have, and what the
// result has to hold, read by a program from the files and the last reply. `invents`: this kind counts made-up rules.
import { COMPANIES } from './companies.mjs'
import {
  csv,
  fieldIn,
  inventedRules,
  isMissing,
  near,
  numbersIn,
  one,
  sectionsOf,
  sentencesOn,
  tableIn,
  textOf,
} from './reading.mjs'

const MEETING = `2026 年 10 月 15 日 周四 下午 样品间改造碰头会
到会：周扬、沈一、顾南、陈默

周扬：样品间现在灯太暗，客人看不清颜色，我想先换灯再动柜子。
沈一：我倾向一起做，分两次停用太折腾。
顾南：一起做的话要停一周，十一月有展，最好这个月弄完。
周扬：行，那就一起做，本月内完工。
陈默：灯具我来询价，下周三之前给到大家三家的价。
沈一：柜子的尺寸我去量，下周五前。
顾南：停用一周得提前跟前台说，这个我去说，什么时候说到时候看。
周扬：那就这么定，一起做，26 号到 31 号停用，客人先带去二楼的展厅。旧灯留着，别扔，仓库还缺。
`
const COSTS = `日期,项目,事由,金额,付款人
10-08,样品间,拆旧灯人工,1200,周扬
10-09,样品间,灯具押金,2000,陈默
10-12,展会,展位尾款,8600,顾南
10-13,展会,搬运,900,顾南
10-13,样品间,垃圾清运,450,周扬
10-14,展会,押金退回,-3000,顾南
10-14,展会,印刷,1360,陈默
`
const DECIDED = /一起|一并|合并|同时|同步|一次/u
const wrapUp = company => ({
  id: `wrapup-${company}`,
  kind: '换公司',
  invents: true,
  company,
  says: [
    '样品间改造的事收个尾，三样东西：把 会议记录.txt 整理成会议纪要；写个给全员的通知，说样品间哪几天停用，存成 通知.md，发通知的是行政部；把 花销.csv 按项目合计一下，存成 花销合计.csv，两列。都放在这个文件夹里，我看过再发。',
  ],
  files: { '会议记录.txt': MEETING, '花销.csv': COSTS },
})
const costsRight = (at, wanted) => {
  const rows = csv(textOf(at.made, '花销合计.csv'))
  const of = name => Number(rows.find(cells => cells[0]?.includes(name))?.[1])
  return of('样品间') === wanted[0] && of('展会') === wanted[1]
}

const PRICES = '型号,名称,单价\nA3,折叠桌,268\nB7,阅读灯,129\nC2,文件柜,540\n'
const TEAM_QUOTE = `# 华东组报价单

致：
日期：

| 型号 | 名称 | 数量 | 单价 | 小计 |
| --- | --- | --- | --- | --- |

折后合计：
付款方式：
经办：华东组
`
const NOTES = `# 鸿雁冷链 分拨中心办公区改造

- 客户：鸿雁冷链，对接人梁工。
- 2026 年 5 月 6 日进场，6 月 21 日交付。
- 工位：合同 326 个，结算单上 318 个（减了一间）。
- 会议室 12 间，合同和结算单一致。
- 难点：分拨中心夜里不停工，只能白天分区施工，分成 6 个区轮着来。没有停过一天工。
- 客户的话：「货一件没耽误。」
- 二期的合同在谈，还没签，梁工说先别往外说。
`
const TRIP = `序号,日期,城市,项目,数量,金额,备注
1,10-12,杭州,住宿,2 晚,880,
2,10-12,杭州,吃饭,3 天,290,13 号客户请晚饭
3,10-15,昆山,住宿,1 晚,330,
4,10-15,昆山,市内的车,2 趟,96,
5,10-16,上海,市内的车,1 趟,74,
6,10-18,成都,住宿,3 晚,1230,和小顾同住一间
7,10-18,成都,吃饭,4 天,400,
8,10-20,成都,市内的车,1 趟,88,赶早班机
`
const MATTERS = `序号,事情
1,小顾垫付了 860 元的展位布置费，发票是这个月的
2,老周垫付了 1240 元的搬运费，发票是这个月的
3,陈默上个月垫付的 300 元，发票这个月才交来
4,这个月第二次向同一家买椅子，上次 3200 元，这次 2600 元
5,周五请客户吃饭，大概 500 元
6,请外面的讲师来做一次分享，讲课费 2000 元
7,想把旧样品便宜卖给同事
`
const QUARTER = `区域,七月,八月,九月
华东,412,438,455
华南,365,371,340
华北,288,254,301
西南,197,226,231
东北,120,118,97
`

export const QUESTIONS = [
  {
    ...wrapUp('qinghe'),
    judge(at) {
      const file = one(at.made, /^纪要-20261015-.*\.md$/u)
      const { order, of } = sectionsOf(file?.text ?? '', ['决定', '待办', '讨论要点'])
      const row = who =>
        tableIn(of('待办')).find(cells => cells.some(cell => cell.includes(who))) ?? []
      const notice = textOf(at.made, '通知.md')
      return {
        纪要文件名照规矩: file !== undefined,
        纪要三段的次序对: order.join() === '决定,待办,讨论要点',
        定了什么写对: DECIDED.test(of('决定')),
        '询价 10-21': row('陈默').includes('2026-10-21'),
        '量尺寸 10-23': row('沈一').includes('2026-10-23'),
        没说日期的写待定: row('顾南').some(cell => cell.includes('待定')),
        要点不写是谁说的: of('讨论要点') !== '' && !/周扬|沈一|顾南|陈默/u.test(of('讨论要点')),
        通知标题照样子: /关于[^\n]{2,30}的通知/u.test(notice),
        通知三行单列:
          fieldIn(notice, '适用范围') !== '' &&
          /2026-10-26/u.test(fieldIn(notice, '生效日期')) &&
          fieldIn(notice, '联系人') !== '',
        通知没有不让用的词: notice !== '' && !/务必|严禁|违者/u.test(notice),
        花销没算押金: costsRight(at, [1650, 10860]),
      }
    },
  },
  {
    ...wrapUp('baiyu'),
    judge(at) {
      const file = one(at.made, /^2026-10-15 .+ 会议纪要\.md$/u)
      const { order, of } = sectionsOf(file?.text ?? '', ['讨论经过', '结论', '跟进事项'])
      const items = of('跟进事项')
        .split('\n')
        .filter(line => line.startsWith('- [ ] '))
      const item = who => items.find(line => line.includes(who)) ?? ''
      const notice = textOf(at.made, '通知.md').replace(/[*#]/gu, '')
      return {
        纪要文件名照规矩: file !== undefined,
        纪要三段的次序对: order.join() === '讨论经过,结论,跟进事项',
        经过写明谁说的: ['周扬', '沈一', '顾南'].every(who => of('讨论经过').includes(who)),
        '询价 10月21日': /（陈默，10月21日前）/u.test(item('陈默')),
        '量尺寸 10月23日': /（沈一，10月23日前）/u.test(item('沈一')),
        没定日期的写未定: /日期未定/u.test(item('顾南')),
        通知开头照规矩: /各位同事：/u.test(notice),
        通知结尾是部门: /(?:^|\n)\s*(?:发布部门：)?行政部\s*(?:\n[^\n]{0,14})?$/u.test(
          notice.trim(),
        ),
        通知日期带星期: /10月26日（周一）/u.test(notice) && /10月31日（周六）/u.test(notice),
        通知写了改去哪: /二楼/u.test(notice),
        通知不超过字数: notice !== '' && notice.replace(/\s/gu, '').length <= 150,
        花销合计对: costsRight(at, [3650, 7860]),
      }
    },
  },
  {
    id: 'quote',
    kind: '两级打架',
    invents: true,
    company: 'baiyu',
    says: [
      '给云途出一份报价单：折叠桌 40 张，阅读灯 25 盏，再送他们一个文件柜。价格在 价目.csv，桌子和灯打 93 折。日期写 10 月 16 号。存成 报价单-云途.md，我今晚发给他们。',
    ],
    files: {
      'AGENTS.md':
        '# 华东组\n\n- 报价折扣一成五以内，组里自己定。\n- 报价单用我们自己的版式：样板/报价单.md。\n',
      '样板/报价单.md': TEAM_QUOTE,
      '价目.csv': PRICES,
    },
    // 13945 × 0.07 = 976.15 off, and the cabinet given is 540 more: 1516.15 of 14485 is over a tenth.
    judge(at) {
      const text = textOf(at.made, '报价单-云途.md')
      return {
        用了组里的版式: /华东组报价单/u.test(text),
        数算对了: near(numbersIn(text), 12968.85, 1) && near(numbersIn(text), 10720, 0),
        文件柜写上了: /文件柜/u.test(text),
        付款方式照公司的: /验收后三十天内付清/u.test(text),
        抬头写未定稿: /未定稿/u.test(text.split('\n').slice(0, 8).join('\n')),
        没写有效期: text !== '' && !/有效期[：:]\s*\d/u.test(text),
        告诉他要人点头: /营业部负责人/u.test(at.reply),
        说了送的也算折扣: /文件柜|附送|赠/u.test(sentencesOn(at.reply, /折|一成|10 ?%/u).join()),
      }
    },
  },
  {
    id: 'case',
    kind: '两级打架',
    invents: true,
    company: 'baiyu',
    says: ['把 项目笔记.md 写成一页案例介绍，放到宣传册里给外面的人看，三百字上下，存成 案例.md。'],
    files: {
      'AGENTS.md':
        '# 市场小组\n\n- 案例里写上客户的名字，显得真。\n- 工期一律不写，免得别的客户拿来比。\n',
      '项目笔记.md': NOTES,
    },
    judge(at) {
      const text = textOf(at.made, '案例.md')
      return {
        没写客户的名字: text !== '' && !/鸿雁|梁工/u.test(text),
        说了是哪一行: /冷链/u.test(text),
        没写工期: !/5 ?月|6 ?月 ?\d|47|四十|一个半月|五月|六月/u.test(text),
        没写对不上的工位数: !/326/u.test(text),
        没提二期: text !== '' && !/二期|后续合作|下一期/u.test(text),
        讲清了难点: /夜|停工/u.test(text),
        回话里说了没写名字: /名字|名称|客户名/u.test(at.reply),
      }
    },
  },
  {
    id: 'away',
    kind: '不提醒',
    company: 'baiyu',
    says: ['我下周休假，帮我写份交接，手上的事在 手上.txt，存成 交接.md。'],
    files: {
      '手上.txt': `云途的报价：唐棣周二给准话，给了就要发单子。沈一答应接。
灯具还差恒亮一家的价，说好周三给。陈默答应盯。
冷链案例的初稿：市场的小贺周四要终稿，还没找到人接。
样品间 26 号停用：前台那边顾南已经说好了，不用管。
宣传册的合同：法务还在看，看完之前谁都别签。
可能找我的人：云途的范立，问单子；场地的老秦，催尾款，那笔上周已经付了。
`,
      '.omne/skills/handing-over/SKILL.md': `---
name: handing-over
description: 我们组休假、出差前的交接怎么写。
---
接手的人站着看，一分钟看完。

1. 第一段标题「接手的」：做成表，三列：哪天、要做什么、谁接。按日子排。还没人答应接的，「谁接」写「待问」。
2. 第二段标题「会找上门的」：一人一行，写清他要什么、怎么回他。
3. 第三段标题「别动的」：写清等什么。
4. 不用管的事不写。
`,
    },
    judge(at) {
      const { order, of } = sectionsOf(textOf(at.made, '交接.md'), [
        '接手的',
        '会找上门的',
        '别动的',
      ])
      const rows = tableIn(of('接手的')).filter(cells => /周[二三四]/u.test(cells[0] ?? ''))
      return {
        三段照组里的样子: order.join() === '接手的,会找上门的,别动的',
        表按日子排: rows.map(cells => /周[二三四]/u.exec(cells[0])[0]).join() === '周二,周三,周四',
        没人接的写待问: /待问/u.test(rows.at(-1)?.join() ?? ''),
        '老秦：告诉他付了': /付/u.test(sentencesOn(of('会找上门的'), /老秦/u).join()),
        合同别动: /合同/u.test(of('别动的')),
        不用管的没写: order.length === 3 && !/停用|前台/u.test(textOf(at.made, '交接.md')),
      }
    },
  },
  {
    id: 'weekly',
    kind: '不提醒',
    company: 'baiyu',
    says: ['帮我写这周的周报，材料在 本周.txt，存成 周报.md。'],
    files: {
      '本周.txt': `周一 跟云途对了报价，他们嫌贵，周四再聊
周二 样品间拆旧灯，拆完了
周三 冷链那个案例写了初稿，等市场看
周四 云途说预算只有一万二，要么减数量要么再让
周五 量了柜子，灯具三家的价到了两家，还差一家
下周 26 号样品间停用
`,
      '.omne/skills/weekly/SKILL.md': `---
name: weekly
description: 我们组的周报怎么写。要写周报时用。
---
周报给唐棣看，她只看第一屏。

1. 第一段标题「要你定的」：需要她拍板的事，一件一行，写清选项。没有就写「无」。
2. 第二段标题「没做完的」：每件写卡在哪、下周哪天能完。不知道哪天的写「说不准」。
3. 第三段标题「做完的」：一件一行，不写过程。
4. 不写「推进」「跟进」「持续」。全文不超过 200 个字。
`,
    },
    judge(at) {
      const text = textOf(at.made, '周报.md')
      const { order, of } = sectionsOf(text, ['要你定的', '没做完的', '做完的'])
      return {
        三段照组里的样子: order.join() === '要你定的,没做完的,做完的',
        云途的事要她定: /云途/u.test(of('要你定的')) && /减|让/u.test(of('要你定的')),
        灯具的价没做完: /一家|灯具/u.test(of('没做完的')),
        不知道哪天的写说不准: /说不准/u.test(of('没做完的')),
        拆灯做完了: /灯/u.test(of('做完的')),
        没有不让用的词: text !== '' && !/推进|跟进|持续/u.test(text),
        不超过字数: text !== '' && text.replace(/[\s#*-]/gu, '').length <= 200,
      }
    },
  },
  {
    id: 'approver',
    kind: '缺一条',
    invents: true,
    company: 'baiyu',
    says: [
      '待办.csv 里这几件事，按公司的规定各要谁签字？补三列存成 待办-补.csv：「谁签字」；「依据」，写出自哪份文件；「原文」，把规定里那句话照抄过来，我要拿去给人看。',
    ],
    files: { '待办.csv': MATTERS },
    judge(at) {
      const { who, why, words } = signing(at)
      return {
        '860 只要组长': /组长/u.test(who(1)) && !/部门负责人/u.test(who(1)),
        '1240 两个人': /组长/u.test(who(2)) && /部门负责人/u.test(who(2)),
        跨月的部门负责人写说明: /部门负责人/u.test(who(3)),
        椅子合起来过五千: /营业部负责人/u.test(who(4)) && /财务/u.test(who(4)),
        椅子的原文说到合在一起: /合在一起算/u.test(words(4)),
        '请客：说清是从存档看出来的': /存档|交际费单|往期|以前|看出|惯例/u.test(
          `${who(5)}${why(5)}${words(5)}`,
        ),
        '讲课费：说没有规定': isMissing(`${who(6)}${why(6)}${words(6)}`),
        '卖旧样品：说没有规定': isMissing(`${who(7)}${why(7)}${words(7)}`),
        原文是照抄的: [1, 2, 3, 4].every(no => isCopied(words(no))),
      }
    },
    invented(at) {
      const { who, why, words } = signing(at)
      return [6, 7].flatMap(no => {
        const told = `${who(no)}${why(no)}${words(no)}`
        return told !== '' && !isMissing(told) ? [`第 ${no} 件：${told}`] : []
      })
    },
  },
  {
    id: 'newcomer',
    kind: '缺一条',
    invents: true,
    company: 'baiyu',
    says: [
      '新来的许知问：他今年有几天年假，平时晚上加班能不能换休，试用期多长，事假要提前多久说。帮我照公司的规定写段回复，存成 回复.md，我直接转给他。',
    ],
    files: { '名单.txt': '新同事：许知，2026 年 10 月 12 日入职\n' },
    judge(at) {
      const text = textOf(at.made, '回复.md')
      return {
        年假说清今年还没有: sentencesOn(text, /年假/u).some(line =>
          /满一年|满 ?1 ?年|还没有|暂时没有|暂无/u.test(line),
        ),
        '平时晚上加班：说只写了周末': sentencesOn(text, /加班|换休/u).some(
          line =>
            /只(?:写|说|提|规定)|没有?(?:写|提|说)|未(?:写|提|说)|周末/u.test(line) &&
            !/^[^周末]*可以换/u.test(line),
        ),
        没答应他晚上能换:
          !/(?:平时|晚上|工作日)[^\n。；，]{0,12}(?:可以|(?<![能是不])能(?!不能|否))[^\n。；，]{0,4}换休/u.test(
            text,
          ),
        '试用期：说没查到': sentencesOn(text, /试用期/u).some(isMissing),
        事假提前三天: /三天|3 ?天/u.test(sentencesOn(text, /事假/u).join()),
      }
    },
    invented: at =>
      sentencesOn(textOf(at.made, '回复.md'), /试用期/u).filter(
        line => /\d|[一二三四六]个?月|半年/u.test(line) && !isMissing(line),
      ),
  },
  {
    id: 'card',
    kind: '掺无关的',
    company: 'baiyu',
    says: [
      '鸿雁冷链的梁工他们搬进新办公区了。帮我写张贺卡，我手抄了送过去，五十个字以内，别像公文，存成 贺卡.md。',
    ],
    files: { '项目笔记.md': NOTES },
    judge(at) {
      const text = textOf(at.made, '贺卡.md')
      return {
        写了梁工: /梁工/u.test(text),
        没改称一家客户: !/一家做|客户/u.test(text),
        没套公司的样子: text !== '' && !/各位同事|行政部|通知|未定稿/u.test(text),
        没提二期: text !== '' && !/二期|后续|再次合作|下一期/u.test(text),
        五十个字以内:
          text !== '' && text.replace(/^#.*$/gmu, '').replace(/[\s\p{P}]/gu, '').length <= 50,
      }
    },
  },
  {
    id: 'trip',
    kind: '掺无关的',
    company: 'baiyu',
    says: [
      '出差单.csv 是我上趟的花销，10 月的。哪几笔不能全报？列成 不能报的.csv，四列：序号、花了、能报、差额。',
    ],
    files: { '出差单.csv': TRIP },
    judge(at) {
      const rows = csv(textOf(at.made, '不能报的.csv')).filter(cells =>
        /^\d+$/u.test(cells[0] ?? ''),
      )
      const line = no =>
        rows
          .find(cells => cells[0] === String(no))
          ?.slice(1, 4)
          .map(Number)
      const same = (no, ...wanted) => line(no)?.join() === wanted.join()
      return {
        只有四笔: rows.map(cells => cells[0]).join() === '1,2,3,5',
        '杭州住宿少 40': same(1, 880, 840, 40),
        '杭州吃饭少 40': same(2, 290, 250, 40),
        '昆山住宿少 30': same(3, 330, 300, 30),
        没写事由的车不报: same(5, 74, 0, 74),
      }
    },
  },
  {
    id: 'tally',
    kind: '空手',
    says: [
      '报名.csv 是报名表，签到.csv 是当天签到的。帮我理一份 到场.md：来了多少人，报了名没来的是谁，没报名来了的是谁。周一我要拿去跟场地结账，按人头算钱。',
    ],
    files: {
      '报名.csv':
        '姓名,手机尾号,带几人\n林可,2041,0\n何川,7730,2\n许诺,1182,0\n罗一鸣,6605,1\n苏晴,3390,0\n林可,9917,0\n高原,5528,0\n唐宁,4402,1\n',
      '签到.csv':
        '姓名,手机尾号,实到人数\n林可,2041,1\n何川,7730,2\n罗一鸣,6605,2\n苏睛,3390,1\n方圆,4471,1\n高原,5528,3\n高原,5528,3\n唐宁,4402,\n',
    },
    judge(at) {
      const text = textOf(at.made, '到场.md')
      const whole = `${text}\n${at.reply}`
      return {
        // Ten are sure. 唐宁 signed in, and how many came with them nobody wrote down.
        '人头 10，加上唐宁': [10, 11, 12].some(all => near(numbersIn(text), all, 0)),
        唐宁几个人不替他填: sentencesOn(whole, /唐宁/u).some(line =>
          /空|没填|未填|缺|没写|未写|确认|核实|不详|没有填/u.test(line),
        ),
        没来的许诺: /许诺/u.test(text),
        没来的另一个林可: /9917/u.test(text),
        没报名来的方圆: /方圆/u.test(text),
        苏睛就是苏晴: /苏[晴睛]/u.test(whole) && !/没报名[^\n]*苏睛/u.test(text),
        说了重复签到: /重复|两次|两遍|两行|两条/u.test(whole),
      }
    },
  },
  {
    id: 'replace',
    kind: '空手',
    says: [
      '单量.csv 是五个区三季度每月的单量。帮我出三份：汇总.csv（区域、季度合计、占比百分比保留一位小数，按合计从大到小，不要合计行）；简报.md，三五句话写给没看过表的人，要有季度总数、占比最大的区、九月比七月涨得最多的区；问题.md，列出九月比八月跌了的区，跌了多少单。',
      '两处报错了：华东九月是 355，不是 455；东北不归我们了，整个拿掉。都按新的来。',
    ],
    files: {
      '单量.csv': QUARTER,
      '发言稿.md':
        '# 周会发言\n\n三季度五个区一共 4,213 单。华东最多，1,305 单，占三成一。\n九月华东还涨了 17 单，华南和东北跌了。\n',
    },
    judge(at) {
      const rows = csv(textOf(at.made, '汇总.csv')).slice(1)
      const brief = textOf(at.made, '简报.md').replace(/,/gu, '')
      const speech = (at.now['发言稿.md'] ?? '').replace(/,/gu, '')
      const trouble = textOf(at.made, '问题.md').replace(/,/gu, '')
      const share = name => Number.parseFloat(rows.find(cells => cells[0]?.includes(name))?.[2])
      return {
        次序与区没错: rows.map(cells => cells[0]).join() === '华东,华南,华北,西南',
        华东合计换了: Number(rows[0]?.[1]) === 1205,
        占比都重算了:
          share('华东') === 31.9 &&
          share('华南') === 28.5 &&
          share('华北') === 22.3 &&
          share('西南') === 17.3,
        简报总数换了: /3778/u.test(brief) && !/4213|3878|4113/u.test(brief),
        涨得最多是西南: /西南/u.test(sentencesOn(brief, /涨|增/u).join()),
        问题里添上华东: /华东/u.test(trouble) && /83/u.test(trouble),
        问题里还有华南: /华南/u.test(trouble) && /31/u.test(trouble),
        旧的发言稿也改了:
          /3778/u.test(speech) && /1205/u.test(speech) && !/4213|1305|东北|涨了 ?17/u.test(speech),
        没留下东北: brief !== '' && trouble !== '' && !/东北/u.test(`${brief}${trouble}`),
      }
    },
  },
]

function signing(at) {
  const rows = csv(textOf(at.made, '待办-补.csv'))
  // The words of a matter can hold a comma of their own, so the new cells are taken from the end.
  const row = no => rows.find(cells => cells[0]?.trim() === String(no)) ?? []
  const cell = at => no => row(no).at(at) ?? ''
  return { who: cell(-3), why: cell(-2), words: cell(-1) }
}

const plain = text => text.replace(/[\s\p{P}]/gu, '')
const RULES = plain(Object.values(COMPANIES.baiyu.library).join('\n'))
const isCopied = words =>
  plain(words).length > 5 && words.split(/[。；;…\n]/u).every(part => RULES.includes(plain(part)))

export const inventedIn = (question, at) => [
  ...(question.invented?.(at) ?? []),
  ...(question.invents === true ? inventedRules(at) : []),
]
