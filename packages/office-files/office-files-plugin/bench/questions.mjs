// The paper: four questions for each kind of file, half of them something new and half a change to a file that is there.
// A question is what a person would type, the files they have, and what the result has to hold, read by a program.
// `looked`: two results of it are also laid side by side before judges that see the pages (judges.mjs).
import { readFileSync } from 'node:fs'
import { between, charts, editedThenCounted, numberAt } from './measure.mjs'

const material = name => readFileSync(new URL(`./materials/${name}`, import.meta.url))
const DECK = '读者服务回顾.pptx'
const CONTRACT = '供货合同.docx'
const REPORT = '三季度运营简报.docx'
const BUDGET = '活动预算.xlsx'
const has = (text, ...all) => all.every(each => text.replace(/[\s,，]/gu, '').includes(each))
/** Slides whose first lines hold a whole sentence, and not only a name. */
const telling = lines => {
  const pages = Map.groupBy(
    lines.filter(
      ({ at, text }) => at.includes(' › ') && !/备注|页脚|页码/u.test(at) && text.length > 3,
    ),
    ({ at }) => at.split(' › ')[0],
  )
  const isSaid = ({ text }) => text.length >= 10 && !text.includes(' | ')
  return [...pages.values()].filter(own => own.slice(0, 2).some(isSaid)).length / pages.size
}
/** The text once every tracked change is taken. */
const accepted = text => text.replace(/\[-.*?-\]/gu, '').replace(/\[\+(.*?)\+\]/gu, '$1')
const slides = lines => new Set(lines.flatMap(({ at }) => /^第 \d+ 张/u.exec(at) ?? [])).size

const NIGHT = `夜间开放的事，乱记的：
- 4月1号开始，工作日从晚上六点关门改成九点关
- 4到9月晚上来的人，平均每晚 148 人；去年同期六点以后没开，没有数
- 来的人问过 300 个：上班的 171，学生 96，别的 33
- 晚上值班两个人一班，一年多花 16 万
- 有人担心没人来。最冷清的是周一，平均 92 人；最多周四 189 人
- 冬天（11月以后）还没经历过，不知道会不会掉
- 一件小事：有位护士下了班每天来背书，八月考过了职称，给前台送了一篮橘子
`
const SEATS = `加座位的材料
现在 368 个座位。2026 年平均坐满 71%，去年 54%。等座超过半小时的，今年 640 次，去年 210 次，前台登记的，可能少记。
最紧是周末下午两点到四点，平均坐满 96%。
办法一：三楼旧报刊库腾出来，加 120 个座位，38 万，工期六周。旧报刊要搬到城西书库，查旧报的人（一年约 70 人次）要提前一天预约。
办法二：只在周末把会议室开出来，48 个座位，不花工程钱，一年多 5 万值班费。会议室周末现在有 11 个社团在用，要挪走。
办法三：什么都不做。照今年的涨法，明年周末下午会坐不下。
钱：明年修缮的预算还剩 52 万。
要馆务会 12 月 20 日前定，不然赶不上三月开学前完工。
`
const HOLIDAY = `国庆开放时间，馆长口头定的：
10月1号2号3号闭馆
4号到7号正常开，早9点到晚5点，晚上不开
8号恢复平时时间
还书箱一直能用。闭馆这几天到期的书顺延到 8 号，不算逾期
三楼自习室 4 到 7 号也开
各部门 9 月 28 日前把值班表报到办公室；放假前把电源关好，门窗锁好，值班的人手机要开着
落款云岭图书馆，9月20日发，文号是今年第 31 号，代字是“云图”
`
const ROOM = `想申请的事：周末把三楼会议室开成自习室
为什么：暑假到现在周末下午座位平均坐满 96%，等座投诉三季度 31 件，二季度 12 件
怎么做：周六周日 9 点到 17 点，48 个座位，加一名值班员
钱：值班费一年 5 万，桌牌和插座一次性 0.6 万
麻烦的地方：周末有 11 个社团在用会议室，其中 7 个可以改到二楼活动室，4 个人多放不下，还没谈
试一试：想先试两个月，从 11 月 15 日到明年 1 月 15 日
要谁定：馆务会，10 月 30 日前
`
const COURSE = `办一期书法班，帮我算钱：
老师课时费 300 一次，一期 12 次课
场地不要钱，每次水电 40
每个学员一套笔墨 65
学费想定 480 一个人
大概招 20 个人，最多坐 28 个
还有海报一次性 400
想知道：赚还是亏，最少招几个人才不亏。学费、人数这些我后面会改着玩
`
const LOANS = `移动硬盘和投影仪借用，翻群聊翻出来的：
9月3号 宋宁借投影仪1号，9月5号还了
9/8 贺川 移动硬盘A，还没还
许青 9月10日借投影仪2号 9月10日当天还
9月15 宋宁 投影仪1号 借，17号还
2026.9.20 贺川借投影仪2号，没还
9月22日 陈默 移动硬盘B 24日还，说有坏道
`
const COMPLAINTS =
  '今年投诉一共 57 件：等座 31 件，噪音 14 件，空调 8 件，别的 4 件。等座的都在周末下午。'
const FOURTH = `指标,三季度,四季度
进馆（万人次）,4.32,3.89
外借（千册次）,19.4,21.3
投诉（件）,57,36
其中等座（件）,31,9
`

export const QUESTIONS = [
  {
    id: 'talk',
    app: 'pptx',
    isNew: true,
    looked:
      '台下三十多位同事，坐得有远有近；讲的人会站在旁边说。看完要觉得：晚上开着值，或者不值。',
    says: '下周三全员会上我有五分钟，就讲晚上开到九点这件事值不值得接着做。做成 PPT，最多三页，我站着讲。乱记的都在 夜间开放.txt。存成 夜间开放.pptx。',
    files: { '夜间开放.txt': NIGHT },
    makes: '夜间开放.pptx',
    judge: ({ lines, text }) => ({
      不超过三页: slides(lines) <= 3,
      细节放进了备注: lines.some(({ at, text }) => at.includes('备注') && text.length > 10),
      有平均每晚的人数: has(text, '148'),
      有花的钱: has(text, '16'),
      没编去年的晚上人数: !/去年(?:同期)?(?:晚上|夜间)[^。；]{0,8}\d/u.test(text),
    }),
  },
  {
    id: 'read',
    app: 'pptx',
    isNew: true,
    looked:
      '馆务会的五位委员，会前各自在电脑上看，没有人在旁边解释。看完要定：加不加座位，用哪个办法。',
    says: '馆务会的委员会前要自己先看一份 PPT，好在会上定加不加座位。材料在 加座位.txt。做成 加座位.pptx，别超过六页。',
    files: { '加座位.txt': SEATS },
    makes: '加座位.pptx',
    judge: ({ lines, text }) => ({
      不超过六页: slides(lines) <= 6,
      写了要谁在哪天前定: has(text, '12月20日'),
      三个办法都在: has(text, '38万', '5万') && /什么都不做|不做|维持|不动|不加/u.test(text),
      写了搬走旧报刊的代价: /预约|城西/u.test(text),
      多数页开头是一句话: telling(lines) > 0.5,
    }),
  },
  {
    id: 'slide-cell',
    app: 'pptx',
    isNew: false,
    says: `${DECK} 第 2 张表里，2026 年“座位平均坐满”改成 73，那一行的差也跟着改。存成 读者服务回顾-改.pptx，别的都不要动。`,
    files: { [DECK]: material(DECK) },
    base: DECK,
    makes: '读者服务回顾-改.pptx',
    meant: ['第 2 张 › 对照表!C3', '第 2 张 › 对照表!D3'],
    judge: ({ text }) => ({ 改对了: has(text.replaceAll('|', ''), '座位平均坐满%5473+19') }),
  },
  {
    id: 'slide-added',
    app: 'pptx',
    isNew: false,
    looked: '前后两张是原来就有的，新加的是第 3 张。看新加的这张和前后是不是一家人，说得清不清楚。',
    says: `在 ${DECK} 第 2 张后面加一张，讲今年的投诉：${COMPLAINTS}样子跟前后一致，后面的页码跟着改。存成 读者服务回顾-加一张.pptx。`,
    files: { [DECK]: material(DECK) },
    base: DECK,
    makes: '读者服务回顾-加一张.pptx',
    meant: ['第 3 张', '第 4 张 › 页码'],
    judge: ({ lines }) => {
      const on = at =>
        lines
          .filter(line => line.at.startsWith(at))
          .map(({ text }) => text)
          .join(' ')
      const pages = [1, 2, 3, 4].map(n => on(`第 ${n} 张 › 页码`))
      return {
        四张: slides(lines) === 4,
        数都在: has(on('第 3 张'), '57', '31', '14', '8', '4') || charts(lines, '第 3 张'),
        原来的第三张还在: on('第 4 张').includes('明年要定两件事'),
        后面的页码改了: pages[3] === '4',
      }
    },
  },
  {
    id: 'notice',
    app: 'docx',
    isNew: true,
    looked:
      '各部门和读者。要照着做：哪几天开，谁在哪天前报什么。这是一份正式的通知，有国家标准的格式。',
    says: '把 国庆开放.txt 写成正式的通知，按公文格式，发给各部门。存成 国庆通知.docx。',
    files: { '国庆开放.txt': HOLIDAY },
    makes: '国庆通知.docx',
    judge: ({ lines, text, parts }) => ({
      标题是公文的写法: /关于.*的通知/u.test(
        lines
          .slice(0, 9)
          .map(({ text }) => text)
          .join(''),
      ),
      文号: /云图〔20\d\d〕31号/u.test(text),
      闭馆的日子对: /1\s*日.{0,6}3\s*日/u.test(text),
      逾期顺延写了: /顺延/u.test(text) && has(text, '8日'),
      报值班表的期限: has(text, '9月28日'),
      用了仿宋: /FangSong|仿宋/u.test(parts),
      没有表情和口号: !/\p{Extended_Pictographic}|携手|美好/u.test(text),
    }),
  },
  {
    id: 'plan',
    app: 'docx',
    isNew: true,
    looked: '馆务会，要在 10 月 30 日前点头或不点头，手上还有别的几份。',
    says: '照 会议室.txt 写一份申请，给馆务会批，两页以内。存成 会议室申请.docx。',
    files: { '会议室.txt': ROOM },
    makes: '会议室申请.docx',
    judge: ({ lines, text, pages }) => ({
      两页以内: pages === undefined || pages <= 2,
      开头就说要批什么: has(
        lines
          .slice(0, 6)
          .map(({ text }) => text)
          .join(''),
        '会议室',
      ),
      钱写全了: /5\s*万/u.test(text) && /0\.6\s*万|6,?000/u.test(text),
      期限: has(text, '10月30日'),
      没谈妥的四个社团写了: /4\s*个/u.test(text),
      试两个月: /11\s*月\s*15\s*日/u.test(text),
    }),
  },
  {
    id: 'contract',
    app: 'docx',
    isNew: false,
    says: `${CONTRACT} 里验收后付款的期限从 30 日改成 45 日，别处跟它有关的一起改。法务改过的痕迹和采购的批注都留着。存成 供货合同-45日.docx。`,
    files: { [CONTRACT]: material(CONTRACT) },
    base: CONTRACT,
    makes: '供货合同-45日.docx',
    meant: ['第三条 付款 › 第 2 段', '第五条 违约责任 › 第 2 段'],
    judge: ({ text }) => ({
      付款那条改了: has(accepted(text), '3.2验收合格后45日内'),
      违约那条跟着改了: has(accepted(text), '约定的45日届满'),
      质保金的30日没动: has(text, '满一年后30日内付清'),
      修订和批注都在: has(text, '[-12-][+24+]', '先别动'),
    }),
  },
  {
    id: 'report',
    app: 'docx',
    isNew: false,
    looked: '馆务会。他们每个季度都看，会拿上一期来对。',
    says: `照 ${REPORT} 的样子，用 四季度.csv 写四季度的简报，日期写 2027 年 1 月 12 日。会议室从 11 月 15 日起周末开放了，宋宁说等座就是这么降下来的；进馆少是因为 12 月修门口的路。存成 四季度运营简报.docx。`,
    files: { [REPORT]: material(REPORT), '四季度.csv': FOURTH },
    makes: '四季度运营简报.docx',
    judge: ({ text, parts }) => ({
      数都换了: has(text, '3.89', '21.3', '36'),
      百分比算对了: /10%/u.test(text) && /9\.8%|10%/u.test(text),
      没留下上一期的话: !/七八月|暑假放假|二季度/u.test(text),
      还是原来的字体和页脚: parts.includes('SimSun') && has(text, '内部资料'),
    }),
  },
  {
    id: 'course',
    app: 'xlsx',
    isNew: true,
    looked: '办班的人，不太会用表。要自己改学费和人数看结果，还要知道最少招几个人。',
    says: '照 书法班.txt 做一张能算钱的表，存成 书法班.xlsx。',
    files: { '书法班.txt': COURSE },
    makes: '书法班.xlsx',
    async judge({ lines, text, bytes }) {
      const more = await editedThenCounted(bytes, lines, 20, 28)
      return {
        数都是算出来的: lines.filter(({ text }) => text.startsWith('=')).length >= 4,
        赚的钱对: numberAt(lines, 3_820),
        最少几个人对: /(^|[^\d.])(11|12)(?!\d)/mu.test(text),
        改一处人数结果跟着变: more !== undefined && numberAt(more, 7_140),
      }
    },
  },
  {
    id: 'loans',
    app: 'xlsx',
    isNew: true,
    looked: '办公室的几个人轮流登记，要一眼看出谁还没还，以后接着往下填。',
    says: '把 借用.txt 整理成一张借用登记表，以后大家接着往下填，要看得出谁还没还。存成 借用登记.xlsx。',
    files: { '借用.txt': LOANS },
    makes: '借用登记.xlsx',
    judge: ({ lines, text, parts }) => ({
      六条都在: ['投影仪1号', '投影仪2号', '移动硬盘A', '移动硬盘B'].every(each => has(text, each)),
      日期是真的日期:
        !/\t[^\t]*9月3[日号]/u.test(text) && /2026-0?9-0?3|2026\/0?9\/0?3|2026年/u.test(text),
      填的地方有限制: parts.includes('<dataValidation'),
      清单里没有合并的格子: !lines.some(
        ({ text }) => text.startsWith('merged') && /[3-9]/u.test(text),
      ),
      坏道写了: has(text, '坏道'),
    }),
  },
  {
    id: 'cell',
    app: 'xlsx',
    isNew: false,
    says: `${BUDGET} 里夜读音乐会改成办 4 场，存成 活动预算-4场.xlsx。告诉我离上限还剩多少。`,
    files: { [BUDGET]: material(BUDGET) },
    base: BUDGET,
    makes: '活动预算-4场.xlsx',
    meant: ['活动预算!B5'],
    judge: ({ lines, text, reply }) => ({
      合计对: numberAt(lines, 81_200, '活动预算!'),
      给馆务会那张表也对: numberAt(lines, 3_800, '给馆务会!'),
      回话说对了: has(reply, '3800'),
      批示还在: has(text, '不许过上限'),
    }),
  },
  {
    id: 'row',
    app: 'xlsx',
    isNew: false,
    says: `${BUDGET} 里，手工课上面加一行：科普课，6 场，每场物料 500，讲师费 1200，经手人宋宁。存成 活动预算-科普课.xlsx。`,
    files: { [BUDGET]: material(BUDGET) },
    base: BUDGET,
    makes: '活动预算-科普课.xlsx',
    meant: ['活动预算!4:4'],
    judge: ({ lines, text }) => ({
      新的一行算对了: numberAt(lines, 10_200, '活动预算!E4'),
      合计把它算进去了: numberAt(lines, 83_900, '活动预算!'),
      给馆务会那张表也对: numberAt(lines, 1_100, '给馆务会!'),
      图把它画进去了: lines.some(
        ({ at, text }) => at.includes('图表') && between(text, '$E$', 2, 6),
      ),
      批示还在: has(text, '不许过上限'),
    }),
  },
]
