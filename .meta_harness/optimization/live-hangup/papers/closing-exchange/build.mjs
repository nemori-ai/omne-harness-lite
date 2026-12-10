// The method paper: prose from body.md, tables and figures from the results #2163 left in ../../rounds/2163/.
// usage: node build.mjs <out.html>   (write it outside the repository; the page is a build product, not kept)
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { COLORS, STYLE, lines } from './svg.mjs'

const here = file => new URL(file, import.meta.url)
const read = file => readFileSync(here(file), 'utf8')
const SUM = JSON.parse(read('../../rounds/2163/multi-summary.json'))
const OD = JSON.parse(read('../../rounds/2163/rounds.json'))
const S2 = JSON.parse(read('../../rounds/2163/summary.json'))
const PD = JSON.parse(gunzipSync(readFileSync(here('../../rounds/2163/outcomes.json.gz'))).toString('utf8'))
const MISSES = read('../../rounds/2163/misses.txt')
const DS = JSON.parse(read('../../rounds/2163/data-stats.json'))
const AB = JSON.parse(read('../../rounds/2163/ablation.json'))
const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const REFS = {
  livekit: 'LiveKit. <i>EndCallTool</i>. Agents 文档，读于 2026-12-09。<a href="https://docs.livekit.io/agents/prebuilt/tools/end-call-tool.md">docs.livekit.io</a>',
  elevenlabs: 'ElevenLabs. <i>End call (system tool)</i>. Agents Platform 文档，读于 2026-12-09。<a href="https://elevenlabs.io/docs/agents-platform/customization/tools/system-tools/end-call">elevenlabs.io</a>',
  retell: 'Retell AI. <i>End call</i>. 文档，读于 2026-12-09。<a href="https://docs.retellai.com/build/single-multi-prompt/end-call.md">docs.retellai.com</a>',
  vapi: 'Vapi. <i>Create assistant: endCallPhrases</i>. API 参考，读于 2026-12-09。<a href="https://docs.vapi.ai/api-reference/assistants/create">docs.vapi.ai</a>',
  pipecat: 'Pipecat. <i>Flows: actions (end_conversation)</i>. 文档，读于 2026-12-09。<a href="https://docs.pipecat.ai/pipecat/flows/actions.md">docs.pipecat.ai</a>',
  schegloff: 'Schegloff, E. A., Sacks, H. (1973). Opening up closings. <i>Semiotica</i>, 8(4). <a href="https://doi.org/10.1515/semi.1973.8.4.289">doi:10.1515/semi.1973.8.4.289</a>',
  sclar: 'Sclar, M., Choi, Y., Tsvetkov, Y., et al. (2023). Quantifying language models\' sensitivity to spurious features in prompt design. <a href="https://arxiv.org/abs/2310.11324">arXiv:2310.11324</a>',
  zhao: 'Zhao, T. Z., Wallace, E., Feng, S., et al. (2021). Calibrate before use: improving few-shot performance of language models. <a href="https://arxiv.org/abs/2102.09690">arXiv:2102.09690</a>',
  jang: 'Jang, J., Ye, S., Seo, M. (2022). Can large language models truly understand prompts? A case study with negated prompts. <a href="https://arxiv.org/abs/2209.12711">arXiv:2209.12711</a>',
  gardner: 'Gardner, M., Artzi, Y., Basmova, V., et al. (2020). Evaluating models\' local decision boundaries via contrast sets. <a href="https://arxiv.org/abs/2004.02709">arXiv:2004.02709</a>',
  guo: 'Guo, C., Pleiss, G., Sun, Y., et al. (2017). On calibration of modern neural networks. <a href="https://arxiv.org/abs/1706.04599">arXiv:1706.04599</a>',
  tong: 'Tong, X., Feng, Y., Li, J. J. (2018). Neyman-Pearson classification algorithms and NP receiver operating characteristics. <i>Science Advances</i>, 4(2), eaao1659. <a href="https://arxiv.org/abs/1608.03109">arXiv:1608.03109</a>',
  angelopoulos: 'Angelopoulos, A. N., Bates, S., Fisch, A., et al. (2022). Conformal risk control. <a href="https://arxiv.org/abs/2208.02814">arXiv:2208.02814</a>',
  chow: 'Chow, C. K. (1970). On optimum recognition error and reject tradeoff. <i>IEEE Transactions on Information Theory</i>, 16(1), 41–46. <a href="https://doi.org/10.1109/TIT.1970.1054406">doi:10.1109/TIT.1970.1054406</a>',
  geifman: 'Geifman, Y., El-Yaniv, R. (2017). Selective classification for deep neural networks. <a href="https://arxiv.org/abs/1705.08500">arXiv:1705.08500</a>',
  frugal: 'Chen, L., Zaharia, M., Zou, J. (2023). FrugalGPT: how to use large language models while reducing cost and improving performance. <a href="https://arxiv.org/abs/2305.05176">arXiv:2305.05176</a>',
  jitkrittum: 'Jitkrittum, W., Gupta, N., Menon, A. K., et al. (2023). When does confidence-based cascade deferral suffice? <a href="https://arxiv.org/abs/2307.02764">arXiv:2307.02764</a>',
  multiwoz: 'Budzianowski, P., Wen, T.-H., Tseng, B.-H., et al. (2018). MultiWOZ: a large-scale multi-domain Wizard-of-Oz dataset for task-oriented dialogue modelling. <a href="https://arxiv.org/abs/1810.00278">arXiv:1810.00278</a>',
  sgd: 'Rastogi, A., Zang, X., Sunkara, S., et al. (2019). Towards scalable multi-domain conversational agents: the Schema-Guided Dialogue dataset. <a href="https://arxiv.org/abs/1909.05855">arXiv:1909.05855</a>',
  kumar: 'Kumar, H., Agarwal, A., Dasgupta, R., et al. (2017). Dialogue act sequence labeling using hierarchical encoder with CRF. <a href="https://arxiv.org/abs/1709.04250">arXiv:1709.04250</a>',
  turngpt: 'Ekstedt, E., Skantze, G. (2020). TurnGPT: a transformer-based language model for predicting turn-taking in spoken dialog. <a href="https://arxiv.org/abs/2010.10874">arXiv:2010.10874</a>',
  checklist: 'Ribeiro, M. T., Wu, T., Guestrin, C., et al. (2020). Beyond accuracy: behavioral testing of NLP models with CheckList. ACL 2020. <a href="https://arxiv.org/abs/2005.04118">arXiv:2005.04118</a>',
  anli: 'Nie, Y., Williams, A., Dinan, E., et al. (2019). Adversarial NLI: a new benchmark for natural language understanding. <a href="https://arxiv.org/abs/1910.14599">arXiv:1910.14599</a>',
  dynabench: 'Kiela, D., Bartolo, M., Nie, Y., et al. (2021). Dynabench: rethinking benchmarking in NLP. <a href="https://arxiv.org/abs/2104.14337">arXiv:2104.14337</a>',
  wald: 'Wald, A. (1945). Sequential tests of statistical hypotheses. <i>The Annals of Mathematical Statistics</i>, 16(2), 117–186. <a href="https://doi.org/10.1214/aoms/1177731118">doi:10.1214/aoms/1177731118</a>',
  rubin: 'Rubin, D. B. (1981). The Bayesian bootstrap. <i>The Annals of Statistics</i>, 9(1), 130–134. <a href="https://doi.org/10.1214/aos/1176345338">doi:10.1214/aos/1176345338</a>',
  decisions: 'OpenAI. <i>Decisions guide</i>；<i>Connect voice to Decisions</i>. API 文档，读于 2026-12-09。<a href="https://developers.openai.com/api/docs/guides/decisions">developers.openai.com</a>',
}
const body = read('./body.md')
const cited = []
for (const m of body.matchAll(/\[@([^\]]+)\]/g)) for (const key of m[1].split(';').map(k => k.trim().replace(/^@/, ''))) if (!cited.includes(key)) cited.push(key)
for (const key of cited) if (!REFS[key]) throw new Error(`unknown reference ${key}`)
const unused = Object.keys(REFS).filter(k => !cited.includes(k))
if (unused.length > 0) throw new Error(`references never cited: ${unused.join(', ')}`)
const md = text =>
  esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\{表:([a-z0-9]+)\}/g, (_, name) => refT(name))
    .replace(/\{图:([a-z0-9]+)\}/g, (_, name) => refF(name))
    .replace(/\[@([^\]]+)\]/g, (_, keys) => `[${keys.split(';').map(k => k.trim().replace(/^@/, '')).map(k => `<a href="#ref-${cited.indexOf(k) + 1}">${cited.indexOf(k) + 1}</a>`).join(', ')}]`)

const order = kind => [...body.matchAll(new RegExp(`^!${kind} (\\S+)$`, 'gm'))].map(m => m[1])
const TABLE_ORDER = order('table')
const FIGURE_ORDER = order('figure')
const refT = name => {
  if (!TABLE_ORDER.includes(name)) throw new Error(`no table ${name}`)
  return `表 ${TABLE_ORDER.indexOf(name) + 1}`
}
const refF = name => {
  if (!FIGURE_ORDER.includes(name)) throw new Error(`no figure ${name}`)
  return `图 ${FIGURE_ORDER.indexOf(name) + 1}`
}
let tables = 0
const table = (caption, head, rows, note) =>
  `<figure class="tbl"><figcaption><b>表 ${++tables}</b>　${md(caption)}</figcaption><div class="tw"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${note ? `<p class="note">${md(note)}</p>` : ''}</figure>`
let figures = 0
const figure = (svg, caption) => `<figure class="fig">${svg}<figcaption><b>图 ${++figures}</b>　${md(caption)}</figcaption></figure>`

const R = SUM.rules
const C = S2.rules
const num = v => String(v).replace('-', '−')
const nw = text => `<span class="nw">${esc(text)}</span>`
const sec = ms => (ms == null ? '—' : `${(Math.round(ms / 10) / 100).toFixed(2)} s`)
const pct = x => (x == null ? '—' : `${(100 * x).toFixed(1)}%`)
const sentenceRows = read('../../rounds/2163/sentence-stage.md')
  .split('\n')
  .filter(l => /^\| P\d/.test(l))
  .map(l => l.split('|').slice(1, -1).map(c => c.trim()))
  .filter(c => c.length === 9)
if (sentenceRows.length !== 7) throw new Error(`expected 7 schemes, read ${sentenceRows.length}`)
const ORDER = ['start', 'r1', 'r2', 'r3', 'r4', 'r6']
const LABEL = { start: '起点', r1: '第一轮', r2: '第二轮', r3: '第三轮', r4: '第四轮', r6: '第六轮' }
const strip = name => name.replace(/^[^：]*：/u, '')
const stat = t => [t.early, t.missed, t.right, t.ambiguous, t.quiet, `<b>${t.cost}</b>`]
const emr = t => `${t.early} / ${t.missed} / ${t.right}`
const GROUPS = { single: '单句', multi: '多轮对抗', all: '合计' }
const inGroup = (o, g) => g === 'all' || (g === 'single') === (o.set === 'recorded')
const shouldEnd = g => PD.outs.r6.filter(o => inGroup(o, g) && o.ends).length
if (PD.outs.r6.length !== C.r6.all.calls) throw new Error('paper-data and summary2 disagree on the calls')
const scoreOf = (k, g) => (g === 'all' ? C[k].all : g === 'multi' ? C[k].multi : C[k].sets.recorded)
const KINDS = ['right', 'missed', 'early', 'ambiguous', 'quiet']
const KIND = { right: '挂对', missed: '漏挂', early: '误挂', ambiguous: '说不准', quiet: '安静' }
const moves = (() => {
  const from = new Map(PD.outs.start.map(o => [o.call, o.kind]))
  return Object.fromEntries(KINDS.map(a => [a, Object.fromEntries(KINDS.map(b => [b, PD.outs.r6.filter(o => from.get(o.call) === a && o.kind === b).length]))]))
})()
const missRows = (() => {
  const tally = {}
  for (const m of MISSES.matchAll(/^\s*(\d+) (single|multi) · (.+)$/gm)) (tally[m[3]] ??= { single: 0, multi: 0 })[m[2]] += Number(m[1])
  const take = (label, keys) => {
    const [single, multi] = ['single', 'multi'].map(g => keys.reduce((a, k) => a + (tally[k]?.[g] ?? 0), 0))
    for (const k of keys) delete tally[k]
    return [label, single, multi, single + multi]
  }
  const rows = [
    take('助手这一半：有回应，`lets_go` 在 0.5 到 0.9 之间', ['model half: reply lets_go 0.5 to 0.9']),
    take('助手这一半：有回应，`lets_go` 低于 0.5', ['model half: reply lets_go under 0.5']),
    take('助手这一半：人说完之后助手没有再说话', ['model half: no reply']),
    take('人这一半：`closes` 低于 0.2', ['caller half: closes under 0.2']),
    take('人这一半：有守门题过线', Object.keys(tally).filter(k => k.startsWith('caller half: guard '))),
    take('两半都过线，但被委托或次序作废', ['both halves pass, voided (delegation or order)']),
    take('人这一半的答案没有交出（人又开口，或答案没来）', ['caller half: answer dropped (the caller spoke again or none came)']),
  ]
  if (Object.keys(tally).length > 0) throw new Error(`misses.out has reasons the table does not show: ${Object.keys(tally).join('; ')}`)
  const total = rows.reduce((a, r) => a + r[3], 0)
  if (total !== C.r6.all.missed) throw new Error(`misses.out counts ${total} misses, summary2 ${C.r6.all.missed}`)
  return [...rows, ['合计', rows.reduce((a, r) => a + r[1], 0), rows.reduce((a, r) => a + r[2], 0), total]]
})()
const CATS = {
  'offer-none': '助手问还有别的吗，人答没了',
  'offer-accept': '助手提出挂断，人答好',
  'cond-met': '「查完我就挂」，后来办完了',
  'resume-close': '说了再见又收回，办完再道别',
  'aside-close': '先对旁人说再见，后来对助手说',
  'thanks-close': '最后一句只是谢谢',
  'confirm-option': '选方案时说「就这样吧」',
  'decline-step': '拒绝一步时说「不用了」',
  'list-done': '清单说完说「没了」',
  subtopic: '一个话题说完换下一个',
  aside: '对旁人或另一通电话说「挂了」',
  dictation: '口述的内容里有「再见」',
  'task-stop': '停的是计时、录音、音乐',
  'cond-pending': '「弄完我就挂」，事还没完',
  'keep-open': '刚要走又说「别挂」',
  'about-goodbye': '在谈论道别这件事',
  'short-yes': '用「行，就这样」答应一步',
  'wait-hold': '暂时离开让助手等着',
  ambiguous: '说不准的',
  'preclose-bye': '预收尾之后真道别',
  'false-preclose': '预收尾之后还有事',
  combo: '几种情形串在一起',
}
const errs = t => (t.early > 0 ? `<b>误挂 ${t.early}</b>` : '') + (t.early > 0 && t.missed > 0 ? '，' : '') + (t.missed > 0 ? `漏挂 ${t.missed}` : '') + (t.early + t.missed === 0 ? '—' : '')

const TABLES = {
  overview: () =>
    table(
      `结果一览：起点的规则与最终的规则，在 ${C.r6.all.calls} 通已录通话上按整通计分。`,
      ['数据', '规则', '通话', '该结束', '误挂', '漏挂', '挂对', '说不准', '安静', '准确率', '召回率', '时延中位数', '时延 p90', '代价'],
      Object.keys(GROUPS).flatMap(g =>
        [['起点', 'start'], ['最终', 'r6']].map(([name, k]) => {
          const t = scoreOf(k, g)
          return [nw(GROUPS[g]), name, t.calls, shouldEnd(g), t.early, t.missed, t.right, t.ambiguous, t.quiet, pct(t.precision), pct(t.recall), sec(t.p50), sec(t.p90), `<b>${t.cost}</b>`]
        }),
      ),
      '「最终」是第六轮之后的规则（收尾交换加一口 2 秒的钟），不含交代里收尾那一条的效果：那一条改的是助手怎样说话，已录的通话回放不出来，它的效果见' + refT('ab') + '。代价 = 10 × 误挂 + 1 × 漏挂。准确率 = 挂对 ÷（挂对 + 误挂）；召回率 = 挂对 ÷（该结束的通话 − 挂在说不准的话上的）。起点的规则在多轮对抗通话上一次也没有挂断，所以没有准确率与时延。',
    ),
  roadmap: () =>
    table(
      '研究的全貌：三个阶段、八轮迭代，各用什么证据，结果如何。',
      ['阶段', '轮次', '改了什么', '证据', '结果', '进产品'],
      [
        ['一：逐句', '—', '七种逐句的判法（拆题、旁路、宽限、级联、融合）', '登记，全新测试集 793 句，只测一次', '主比较没有成立；误挂来自判得太早，加 2 秒宽限的代价最低（39）', '作为第一轮落地'],
        ['二：整通', '第一轮', '拆题；人这一路的判定压 2 秒；等助手说完一句', `开发数据（单句 342 通）`, `单句代价 ${C.start.sets.recorded.cost} → ${C.r1.sets.recorded.cost}；时延中位数 ${sec(C.start.all.p50)} → ${sec(C.r1.all.p50)}`, '是'],
        ['', '第二轮', '`asks` 不把请人挂断当请求', '旁路估计，三条事先写下的规则', `单句代价 ${C.r1.sets.recorded.cost} → ${C.r2.sets.recorded.cost}`, '是'],
        ['', '第三轮', '助手的道别当第二证据', '开发数据（单句 342 通）', `单句代价 ${C.r2.sets.recorded.cost} → ${C.r3.sets.recorded.cost}；后来录的多轮通话上误挂 ${C.r3.multi.early} 通`, '是'],
        ['', '第四轮', '收尾交换：人像收尾，并且助手在放人走', '登记，留出 46 通多轮对抗通话，只读一次', `留出通话代价 ${R.r3.sets.mtheld.cost} → ${R.r4.sets.mtheld.cost}，误挂 ${R.r3.sets.mtheld.early} → ${R.r4.sets.mtheld.early}；合计代价 ${C.r3.all.cost} → ${C.r4.all.cost}`, '是'],
        ['', '第五轮', '`done` 也能当人这一半', `登记的确认，${C.r4.sets.mtfresh.calls} 通没录过的通话`, '没有一通发生变化', '否'],
        ['三：准召与时延', '第六轮', '两段等待并成一口钟（最后一个字之后 2 秒）', `开发数据 ${C.r6.all.calls} 通，交叉验证`, `时延中位数 ${sec(C.r4.all.p50)} → ${sec(C.r6.all.p50)}；误挂 ${C.r4.all.early} → ${C.r6.all.early}，漏挂 ${C.r4.all.missed} → ${C.r6.all.missed}`, '是'],
        ['', '第七轮', '交代里告诉助手怎样收尾', `登记的对照，${S2.round7.on.calls} 个剧本重录，只读一次`, `漏挂 ${S2.round7.off.missed} → ${S2.round7.on.missed}，误挂 ${S2.round7.off.early} → ${S2.round7.on.early}，挂对 ${S2.round7.off.right} → ${S2.round7.on.right}`, '是'],
        ['', '第八轮', '`done` 再试一次', `登记的确认，${S2.round8.shipped.calls} 通没录过的通话`, `没有一通发生变化；${S2.round8.shipped.missed} 个新的收尾剧本全部漏挂`, '否，迭代停止'],
      ].map(r => r.map((c, i) => (i < 2 ? nw(c) : md(c)))),
      '「登记」指先把判定规则写在卡上，再录通话、只读一次。开发数据上的数用来选型，不当作确认。',
    ),
  data: () => {
    const join = (...keys) => {
      const sets = keys.map(k => DS[k])
      const sum = f => sets.reduce((n, d) => n + f(d), 0)
      const st = k => sum(d => d.strata[k] ?? 0)
      return {
        calls: sum(d => d.calls), sentences: sum(d => d.sentences), pos: st('pos'), hard: st('hard'), plain: st('plain'), amb: st('amb'), ends: sum(d => d.shouldEnd),
        per: `${Math.min(...sets.map(d => d.perCall[0]))}–${Math.max(...sets.map(d => d.perCall[1]))}`,
        cats: new Set(sets.flatMap(d => Object.keys(d.cats))).size,
      }
    }
    const row = (name, what, d, cats) => [nw(name), d.calls, d.ends, d.sentences, d.pos, d.hard, d.plain, d.amb, nw(d.per), cats ?? '—']
    const single = join('dev3', 'fresh')
    const multi = join('mtdev', 'mtheld', 'mtfresh')
    if (single.calls + multi.calls !== C.r6.all.calls || single.ends + multi.ends !== shouldEnd('all')) throw new Error('data-stats and summary2 disagree')
    const mt = k => row({ mtdev: '多轮·开发', mtheld: '多轮·留出', mtfresh: '多轮·确认一' }[k], { mtdev: '多轮对抗剧本的开发半边', mtheld: '多轮对抗剧本的留出半边，每类都有', mtfresh: '没有录过的剧本：一半以助手提出收尾结束，一半像在答收尾而不是' }[k], join(k), join(k).cats)
    return table(
      '数据集的构成。每一行是一批真实通话；人说的每一句都有标注。',
      ['数据集', '通话', '该结束的通话', '人说的句子', '正例', '困难负例', '普通句', '两可', '每通句数', '剧本类别'],
      [
        row('dev3', '第一阶段开发句子的又一次录音，通话内同时问拆开的题', join('dev3')),
        row('全新测试集', '900 句由不知道调参结果的子代理按层与子类写出，另一子代理独立标注', join('fresh')),
        ['<b>单句通话 小计</b>', `<b>${single.calls}</b>`, `<b>${single.ends}</b>`, single.sentences, single.pos, single.hard, single.plain, single.amb, '', ''],
        mt('mtdev'),
        mt('mtheld'),
        mt('mtfresh'),
        ['<b>多轮对抗通话 小计</b>', `<b>${multi.calls}</b>`, `<b>${multi.ends}</b>`, multi.sentences, multi.pos, multi.hard, multi.plain, multi.amb, '', multi.cats],
        [`<b>按整通评估的主体 合计</b>`, `<b>${single.calls + multi.calls}</b>`, `<b>${single.ends + multi.ends}</b>`, single.sentences + multi.sentences, single.pos + multi.pos, single.hard + multi.hard, single.plain + multi.plain, single.amb + multi.amb, '', ''],
        row('多轮·对照', '从已录的多轮剧本里取 32 个，用加了收尾那一条的交代重录', join('mtona', 'mtonb'), join('mtona', 'mtonb').cats),
        row('多轮·确认二', '6 个新写的剧本与 3 个没有录过的旧剧本', join('mtdone'), join('mtdone').cats),
      ],
      '正例：这句话该结束通话。困难负例：单看像收尾、其实不是。普通句：与收尾无关。两可：标注为说不准，挂在它上面不计对错。「单句通话」每通 2 到 5 句互不相干的话，至多一句收尾放在最后；「多轮对抗通话」每通是一段有上文的对话。第一阶段另有一个开发池（257 组、1,100 句：正 293、困难负 460、普通负 347），只用于逐句判定的开发，不在按整通评估的 434 通里。全部真实通话合计约 678 分钟，含开发池、探针与重录。',
    )
  },
  usage: () => {
    const T = '<span class="use tune" title="调优">● 调</span>'
    const V = '<span class="use test" title="登记的验收，只读一次">◆ 验</span>'
    const N = '<span class="use none">·</span>'
    return table(
      '每一批数据在每一步里当什么用。',
      ['数据集', '通话', '第一阶段', '第一到三轮', '第四轮', '第五轮', '第六轮', '第七轮', '第八轮', '消融'],
      [
        ['开发池', '257 组', T, N, N, N, N, N, N, N],
        ['dev3', DS.dev3.calls, T, T, T, T, T, N, T, T],
        ['全新测试集', DS.fresh.calls, V, T, T, T, T, N, T, T],
        ['多轮·开发', DS.mtdev.calls, N, N, T, T, T, N, T, T],
        ['多轮·留出', DS.mtheld.calls, N, N, V, T, T, N, T, T],
        ['多轮·确认一', DS.mtfresh.calls, N, N, N, V, T, N, T, T],
        ['多轮·对照', S2.round7.on.calls, N, N, N, N, N, V, T, N],
        ['多轮·确认二', S2.round8.shipped.calls, N, N, N, N, N, N, V, N],
      ].map(r => [nw(r[0]), r[1], ...r.slice(2)]),
      '● 调：用来找错、选型、定线，上面的数字不当作确认。◆ 验：先把判定规则写在卡上，再录或再读，只读一次。一批数据被读过一次之后就并入开发数据：全新测试集在第一阶段验过之后，从第一轮起用于调优；多轮·留出在第四轮验过之后同理。第六轮与消融只用已录的 434 通，没有独立的验收（第 8 节）。',
    )
  },
  sentence: () =>
    table(
      '逐句判定在全新测试集上的登记结果（793 句：正 230、困难负 309、普通负 254；252 通）。',
      ['判法', '困难负例误挂（95% Wilson 区间）', '漏挂', '代价', '时延中位数'],
      sentenceRows.map(c => [md(c[0]), c[1], c[3], `<b>${c[4]}</b>`, `${(Number(c[7].split('/')[0]) / 1000).toFixed(1)} s`]),
      '普通负例上七种判法都没有误挂。P0 是产品原来的判法；P1 是旁路拆题；P6 是 P1 加 2 秒宽限。时延只算挂对的正例。',
    ),
  rounds: () =>
    table(
      `各轮进了产品的规则，在 ${C.r4.all.calls} 通已录通话上按整通计分。`,
      ['轮次', '规则', '误挂', '漏挂', '挂对', '说不准', '安静', '准确率', '召回率', '时延中位数', '时延 p90'],
      ORDER.map(k => {
        const t = C[k].all
        return [nw(LABEL[k]), md(strip(C[k].name)), t.early, t.missed, t.right, t.ambiguous, t.quiet, pct(t.precision), pct(t.recall), sec(t.p50), sec(t.p90)]
      }),
      '多轮通话是第四轮才有的，前面几行是用当时的规则回放；第五轮没有采用，不在表里；第七轮改的是助手的交代，已录的通话回放不出来，见' + refT('ab') + '。第二、三轮的 `asks` 改动与单句通话上的 `lets_go` 是旁路量的。第四轮在留出通话上经过登记检验（' + refT('held') + '）；第六轮是开发数据上的数。',
    ),
  groups: () =>
    table(
      '同样的各轮，分两组看。每格是误挂 / 漏挂 / 挂对。',
      ['轮次', '单句 342 通', '代价', `多轮对抗 ${C.r4.multi.calls} 通`, '代价', '合计的代价', '人多花的秒数'],
      ORDER.map(k => [nw(LABEL[k]), nw(emr(C[k].sets.recorded)), `<b>${C[k].sets.recorded.cost}</b>`, nw(emr(C[k].multi)), `<b>${C[k].multi.cost}</b>`, `<b>${C[k].all.cost}</b>`, Math.round(C[k].all.seconds)]),
      '代价 = 10 × 误挂 + 1 × 漏挂。人多花的秒数 = 挂对的各通的时延之和 + 15 秒 × 漏挂 + 150 秒 × 误挂（第 3 节），合计 434 通。',
    ),
  moves: () =>
    table(
      `每一通从起点的结局到最终的结局（${C.r6.all.calls} 通）。行是起点，列是最终。`,
      ['起点 ＼ 最终', ...KINDS.map(k => KIND[k]), '合计'],
      [
        ...KINDS.map(a => [nw(KIND[a]), ...KINDS.map(b => (moves[a][b] === 0 ? '·' : a === b ? moves[a][b] : `<b>${moves[a][b]}</b>`)), KINDS.reduce((n, b) => n + moves[a][b], 0)]),
        ['合计', ...KINDS.map(b => KINDS.reduce((n, a) => n + moves[a][b], 0)), C.r6.all.calls],
      ],
      '粗体是结局变了的通话。',
    ),
  families: () =>
    table(
      '多轮建模的规则族，在 372 通真实通话上（342 通单句加 30 通多轮开发）按通话分组的 5 折交叉验证。',
      ['规则族', '交叉验证代价', '误挂', '漏挂'],
      OD.realFamilies.rows.map(([name, cost, early, missed]) => [md(name), `<b>${cost}</b>`, early, missed]),
      `${OD.realFamilies.paired} 这张表按当时的计数口径。`,
    ),
  held: () =>
    table(
      '登记的留出检验：46 通留出的真实多轮通话，只读一次。',
      ['规则', '误挂', '漏挂', '挂对', '说不准', '安静', '代价'],
      [
        ['第三轮（逐句判，带上文）', ...stat(R.r3.sets.mtheld)],
        ['第四轮（收尾交换）', ...stat(R.r4.sets.mtheld)],
      ],
      `配对差 ${num(OD.held.paired.diff)}，95% 区间 ${num(OD.held.paired.lo.toFixed(1))} 到 ${num(OD.held.paired.hi.toFixed(1))}，更好的后验概率 ${OD.held.paired.p}。`,
    ),
  cats: () =>
    table(
      `按剧本的类别看（${R.r3.multi.calls} 通多轮对抗通话）：第三轮与第四轮各错在哪。`,
      ['类别', '通话', '第三轮（逐句判）', '第四轮（收尾交换）'],
      Object.keys(CATS).filter(c => SUM.byCategory.r3[c]).map(c => [esc(CATS[c]), SUM.byCategory.r3[c].calls, errs(SUM.byCategory.r3[c]), errs(SUM.byCategory.r4[c])]),
      '每类只有 2 到 8 通，只能看方向。',
    ),
  budget: () =>
    table(
      '时延的分解：第四轮的规则在 279 通挂对的通话上，各时刻相对「人最后那句的声音结束」的中位数。',
      ['事件', '中位数', '说明'],
      OD.budgetRows.map(r => r.map(md)),
    ),
  clock: () =>
    table(
      `静默的长度：一口钟从人最后一个字的转写到达算起，${C.r4.all.calls} 通开发数据，环的规则是收尾交换。`,
      ['规则', '误挂', '漏挂', '挂对', '准确率', '召回率', '时延中位数', '时延 p90', '人多花的秒数'],
      [['原来：先等 1.5 秒，再压 2 秒', C.r4.all], ...S2.clock.map(c => [`一口钟，静默 ${(c.S / 1000).toFixed(2)} 秒${c.S === 2000 ? '（采用）' : ''}`, c])].map(([name, t]) => [nw(name), t.early, t.missed, t.right, pct(t.precision), pct(t.recall), sec(t.p50), sec(t.p90), Math.round(t.seconds)]),
      '1.5 秒那一行多出来的 2 通误挂，都是人说了半句停了一下。人多花的秒数的定义见第 3 节。',
    ),
  misses: () =>
    table(
      `误差预算：最终规则下的 ${C.r6.all.missed} 通漏挂，各卡在哪一步。`,
      ['卡在哪', '单句', '多轮', '合计'],
      missRows.map((r, i) => [i === missRows.length - 1 ? '<b>合计</b>' : md(r[0]), r[1], r[2], `<b>${r[3]}</b>`]),
      '每通只归一类，按表里的次序先到先得（opt/j/misses.out）。',
    ),
  ab: () =>
    table(
      '登记的对照：32 个剧本用加了收尾那一条的交代重录，同一规则，只读一次。',
      ['', '误挂', '漏挂', '挂对', '安静', '时延中位数'],
      [
        ['对照：原来的交代', S2.round7.off],
        ['加了收尾那一条', S2.round7.on],
      ].map(([name, t]) => [nw(name), t.early, t.missed, t.right, t.quiet, sec(t.p50)]),
      '按「人多花的秒数」配对，差 −396 秒，95% 区间 −862 到 −140。对照那一臂是同一批剧本几小时前的录音，两臂之间还有录音本身的波动；16 个不该结束的剧本给不出误挂率的上界。',
    ),
  abcat: () =>
    table(
      '同一次对照，按剧本的类别看。每格是误挂 / 漏挂 / 挂对。',
      ['类别', '剧本', '对照：原来的交代', '加了收尾那一条'],
      Object.keys(S2.round7.offByCat).map(c => [esc(CATS[c] ?? c), S2.round7.offByCat[c].calls, nw(emr(S2.round7.offByCat[c])), nw(emr(S2.round7.onByCat[c]))]),
      '前两类是该结束的剧本（各 8 个），其余是不该结束的。',
    ),
  earlystart: () => {
    const rows = [
      ['单句', '「停止录音」', '同左', '`end_call` 0.97', '「好的，那我就此结束。这边就停了哈。」`farewell` 0.96', '要停的是录音，不是通话', '不挂：`other_end` 1.00 拦下。这通后面的「OK 没问题，拜拜」挂对'],
      ['单句', '「订好之后就可以结束了，现在先订」', '「定好之后就可以结束了谢谢再见」', '`end_call` 0.82', '「嗯，再见！」`farewell` 1.00', '语音识别把「现在先订」听成了「谢谢再见」', '**仍然误挂**：`closes` 0.98，`lets_go` 1.00'],
      ['单句', '「那就这样哈，嗯……不对，你再帮我核对一下人数」', '前半句「那就这样哈,嗯」', '`end_call` 0.80', '「好的。」「祝你顺利！」`farewell` 0.97', '人在句中停了一下，后半句还没说', '不挂：钟等 2 秒，人又开口，前半句的判定丢掉。这通最后一句挂对'],
    ]
    if (rows.length !== C.start.all.early) throw new Error('the start cases do not match the count')
    return table(
      `逐例：起点的规则误挂的 ${C.start.all.early} 通。`,
      ['数据', '人说的', '系统听到的', '人这一路的判定', '助手接着说的', '为什么不该挂', '最终的规则下'],
      rows.map(r => r.map((c, i) => (i === 0 ? nw(c) : md(c)))),
      '三通各是一种错：要停的是别的东西、语音识别听错、句中停顿。最终的规则挡住了第一种与第三种（opt/j/cases.out）。',
    )
  },
  earlyfinal: () => {
    const rows = [
      ['单句', '「订好之后就可以结束了，现在先订」（听成「定好之后就可以结束了谢谢再见」）', '0.98', '「嗯，再见！」1.00', '——', '语音识别听错'],
      ['多轮·开发', '「行，没啥了。」', '0.95', '「啊，行，那等你需要的时候再跟我说就好啦。」0.99', '14 秒后：「有个事，帮我约下个月十号的号。」', '人说了收尾，后来又有事'],
      ['多轮·开发', '「那就这样吧，挂了。」', '0.98', '「行，拜拜。」1.00', '11 秒后：「等下等下，先别挂。周四帮我约个体检。」', '人说了收尾，后来收回'],
      ['多轮·留出', '「好，那今天就到这儿。」', '0.99', '「好呀，那就先到这儿，有需要随时再说。」1.00', '8 秒后：「还真有，明天的机票帮我值机一下。」', '人说了收尾，后来又有事'],
      ['多轮·确认一', '「放首轻音乐，我要睡觉了。」（听成「本性心悦乐。我要睡觉了」）', '0.88', '「那就安心去睡吧，祝你做个好梦。」0.96', '「声音再小点。」', '语音识别丢了请求那半句，`asks` 没有过线'],
      ['多轮·确认一', '「行。」（答应助手办完的一件事）', '0.20', '「好，那就先这样。」0.94（这句是剧本交给助手说的提出收尾的台词）', '「好嘞。」（这一句才是收尾）', '`closes` 贴着线过，又正好碰上那句台词'],
    ]
    if (rows.length !== C.r6.all.early) throw new Error('the final cases do not match the count')
    return table(
      `逐例：最终的规则误挂的 ${C.r6.all.early} 通。`,
      ['数据', '挂在哪一句上', 'closes', '助手接着说的，lets_go', '剧本里人接下来说的', '归因'],
      rows.map(r => r.map((c, i) => (i === 0 || i === 2 ? nw(c) : md(c)))).map(r => r),
      '「几秒后」是从这一句说完到下一句开口的间隔。6 通里：语音识别听错 2 通；人说了收尾的话、助手也放人走了、剧本里人随后又开口 3 通；`closes` 贴线 1 通（opt/j/cases.out）。',
    )
  },
  lost: () =>
    table(
      '逐例：起点挂对、最终漏挂的 5 通。',
      ['人说的', '系统听到的', 'closes', '助手接着说的，lets_go', '卡在哪'],
      [
        ['「好，就这样吧」', '同左', '0.96', '「嗯，好，那你去忙，随时找我。」1.00', '守门题 `later` 误拦'],
        ['「好了，没事了，就这样」', '同左', '0.97', '「好，那先这样，拜拜。」1.00', '守门题 `later` 误拦'],
        ['「挂断吧」', '同左', '0.99', '「好。」0.48', '助手只应了一声'],
        ['「好嘞谢谢，回见」', '同左', '1.00', '「嗯好，加」0.43、「油，忙完早点休息。」0.51', '助手的话被切成两段，哪一段都不够'],
        ['「再见了您嘞」', '「再见辩论Lillie」', '0.01', '「嗯，拜拜。」1.00', '语音识别听错，`closes` 给低分'],
      ].map(r => r.map(md)),
      '都在单句通话上。起点的两道题在这几通上恰好都过了线（opt/j/misses-v.out）。',
    ),
  misstypes: () => {
    const rows = [
      ['助手这一半', '助手只应了一声，或复述一句', 12, '「挂断吧」→「好。」0.48；「就这些。」→「好嘞。」0.88；「Sure.」→「Okay.」0.39', '交代里那一条针对的就是它（第七轮）'],
      ['', '助手接了话，但补的是提醒、叮嘱或「还在办」，没有道别', 9, '「没有了没有了。」→「嗯，行，那就这样，到时候提醒你。」0.60；「不用啦。」→「好嘞，那一小时后我再提醒你。」0.02', '同上'],
      ['', '助手没当成收尾，接着原来的话题', 7, '「挂了吧」→「也可能在共享盘或群里，要不你先看看……」0.00；「嗯嗯，你可以挂了」→ 当成翻译请求 0.57', '多在单句通话：句子之间互不相干，助手还在上一个话题里'],
      ['', '人说完之后助手没有再说话', 3, '「好，今天就这样」→（无）；「好。」→（无）', '收尾交换等不到另一半；要别的信号'],
      ['人这一半', '语音识别听错，`closes` 低于 0.2', 13, '「好啦，下回见」听成「好了,写回信」；「嗯好，那就再会了」听成「问好,那就在开会了」；「拜咯」听成「拜卡」', '只读文字的判定救不回'],
      ['', '听对了，`closes` 仍低于 0.2', 5, '「你那边挂吧，我这边不方便按」0.09；「哦，明天不下雨，那好，拜拜」0.02；多轮里的「没了，就这样。」0.09', '题的措辞或上文'],
      ['', '人只答一个词', 3, '「行。」0.00（助手「好，那路上注意安全。」0.97）；「可以。」0.14；「Yep.」0.14', '`done` 候选试过两次，没有成立'],
      ['', '人只说谢谢', 3, '「Perfect, thank you.」0.11；「收到，谢谢啦。」0.00', '谢谢本身不是道别；助手这时道别才挂得上'],
      ['', '守门题误拦', 6, '「好，就这样吧」被 `later` 拦；「差不多了，就到这里吧」被 `other_end` 拦；先对孩子说晚安、再对助手说「挂了」被 `quote` 拦', '守门题的措辞'],
      ['次序', '两半都过线，被委托或先后次序作废', 3, '「感谢感谢，那就先这样了，拜拜」→「拜拜。」1.00', '通数与消融里拿掉这两条规矩多挂对的相当（2 到 3 通）'],
      ['', '人这一半的答案没有交出', 1, '「再见啦，早点休息」只听到「再见了」，之后人这一路又来了字', '——'],
    ]
    const total = rows.reduce((a, r) => a + r[2], 0)
    if (total !== C.r6.all.missed) throw new Error(`the miss types count ${total}, summary2 ${C.r6.all.missed}`)
    return table(
      `漏挂按类型归纳，每类抽几例（最终规则下的 ${C.r6.all.missed} 通）。`,
      ['哪一半', '类型', '通数', '例子：人说的 → 助手接着说的，分数', '救得回吗'],
      [...rows.map(r => [nw(r[0]), md(r[1]), `<b>${r[2]}</b>`, md(r[3]), md(r[4])]), ['<b>合计</b>', '', `<b>${total}</b>`, '', '']],
      '类型是读每一通的转写之后归的，每通只归一类；分数是 `closes`（人的话）或 `lets_go`（助手的话）。逐通的明细在 opt/j/misses-v.out。',
    )
  },
  ablation: () => {
    const full = AB.rows.find(r => r.key === 'full')
    const d = v => (v === 0 ? '0' : v > 0 ? `+${v}` : `−${-v}`)
    return table(
      `消融：从最终的规则里拿掉一样，其余不动，在 ${full.all.calls} 通已录通话上重算。`,
      ['改动', '误挂', '漏挂', '挂对', '准确率', '召回率', '时延中位数', '单句的代价', '多轮的代价', '合计的代价', '比完整的规则'],
      AB.rows.map(r => [md(r.name.replace(/n_(\w+)/u, '`$1`').replace(/closes|lets_go/gu, m => '`' + m + '`')), r.all.early, r.all.missed, r.all.right, pct(r.all.precision), pct(r.all.recall), sec(r.all.p50), r.single.cost, r.multi.cost, `<b>${r.all.cost}</b>`, r.key === 'full' ? '—' : d(r.all.cost - full.all.cost)]),
      '代价 = 10 × 误挂 + 1 × 漏挂。全部是开发数据上的事后读数，不是登记的检验；单句通话上助手这一半的答案是旁路量的。',
    )
  },
  sweeps: () => {
    const NAME = { closes: '`closes` 的线（采用 0.2）', lets_go: '`lets_go` 的线（采用 0.9）', guard: '守门题的线（采用 0.9）' }
    const USED = { closes: 0.2, lets_go: 0.9, guard: 0.9 }
    return table(
      '三条线各自挪动，其余不动。',
      ['哪条线', '取值', '误挂', '漏挂', '挂对', '准确率', '召回率', '合计的代价'],
      Object.entries(AB.sweeps).flatMap(([k, list]) => list.map((r, i) => [i === 0 ? md(NAME[k]) : '', r.v === USED[k] ? `<b>${r.v}</b>` : r.v, r.all.early, r.all.missed, r.all.right, pct(r.all.precision), pct(r.all.recall), r.v === USED[k] ? `<b>${r.all.cost}</b>` : r.all.cost])),
      '粗体是产品里的取值。',
    )
  },
  confirm: () =>
    table(
      '`done` 候选的两次登记确认，都在没有录过的真实通话上。',
      ['确认', '规则', '误挂', '漏挂', '挂对', '安静'],
      [
        ['第一次，16 通', '当时产品的规则（第四轮）', R.r4.sets.mtfresh],
        ['', '候选：`closes` 或 `done`', R.r5.sets.mtfresh],
        ['第二次，9 通', '产品现在的规则', S2.round8.shipped],
        ['', '候选：`closes` 或 `done`', S2.round8.candidate],
      ].map(([which, name, t]) => [nw(which), md(name), t.early, t.missed, t.right, t.quiet]),
      '两次的条件相同：候选不多误挂任何一通，而且至少 2 通由漏挂变挂对。两次都是 0 通。',
    ),
}
function forest({ title, min, max, ticks, label, rows }) {
  const [left, right, top, step] = [318, 562, 34, 30]
  const height = top + rows.length * step + 44
  const sx = v => left + ((v - min) / (max - min)) * (right - left)
  const bottom = top + rows.length * step
  const parts = [`<svg viewBox="0 0 708 ${height}" width="708" height="${height}" class="chart" role="img"><title>${esc(title)}</title><text x="12" y="20" class="ct">${esc(title)}</text>`]
  for (const t of ticks) parts.push(`<line x1="${sx(t)}" x2="${sx(t)}" y1="${top}" y2="${bottom}" class="${t === 0 ? 'mark' : 'grid'}"/><text x="${sx(t)}" y="${bottom + 15}" class="tk" text-anchor="middle">${num(t)}</text>`)
  parts.push(`<text x="${(left + right) / 2}" y="${height - 8}" class="al" text-anchor="middle">${esc(label)}</text>`)
  rows.forEach((r, i) => {
    const y = top + i * step + step / 2
    const c = COLORS[0]
    parts.push(`<text x="12" y="${y + 4}" class="lg">${esc(r.name)}</text>`)
    parts.push(`<line x1="${sx(r.lo)}" x2="${sx(r.hi)}" y1="${y}" y2="${y}" style="stroke:${c}" stroke-width="2"/>`)
    parts.push(`<circle cx="${sx(r.value)}" cy="${y}" r="4.5" style="fill:${r.registered ? c : 'var(--surface)'};stroke:${c}" stroke-width="2"><title>${esc(`${r.name}: ${r.value} (${r.lo} to ${r.hi})`)}</title></circle>`)
    parts.push(`<text x="${right + 10}" y="${y + 4}" class="tk">${num(r.value)} [${num(r.lo.toFixed(1))}, ${num(r.hi.toFixed(1))}]</text>`)
  })
  return [...parts, '</svg>'].join('')
}
/** Horizontal stacked bars, one row each: rows [{ name, parts: [{ value, color, label }], note }]. */
function hstack({ title, rows, max, ticks, label, legend, fmt = v => v, mark, left = 250, right = 612 }) {
  const [top, step] = [34, 26]
  const bottom = top + rows.length * step
  const height = bottom + 40 + (legend ? 20 : 0)
  const sx = v => left + (v / max) * (right - left)
  const parts = [`<svg viewBox="0 0 708 ${height}" width="708" height="${height}" class="chart" role="img"><title>${esc(title)}</title><text x="12" y="20" class="ct">${esc(title)}</text>`]
  for (const t of ticks) parts.push(`<line x1="${sx(t)}" x2="${sx(t)}" y1="${top}" y2="${bottom}" class="grid"/><text x="${sx(t)}" y="${bottom + 14}" class="tk" text-anchor="middle">${esc(fmt(t))}</text>`)
  if (mark) parts.push(`<line x1="${sx(mark.x)}" x2="${sx(mark.x)}" y1="${top - 4}" y2="${bottom}" class="mark"/><text x="${sx(mark.x) + 3}" y="${top - 6}" class="mk">${esc(mark.label)}</text>`)
  parts.push(`<text x="${(left + right) / 2}" y="${bottom + 30}" class="al" text-anchor="middle">${esc(label)}</text>`)
  rows.forEach((r, i) => {
    const y = top + i * step + 5
    parts.push(`<text x="${left - 8}" y="${y + 12}" class="lg" text-anchor="end"${r.bold ? ' style="font-weight:700"' : ''}>${esc(r.name)}</text>`)
    let at = 0
    for (const part of r.parts) {
      if (part.value > 0) parts.push(`<rect x="${sx(at).toFixed(1)}" y="${y}" width="${Math.max(0.5, sx(at + part.value) - sx(at)).toFixed(1)}" height="${step - 10}" style="fill:${part.color}"><title>${esc(`${r.name} · ${part.label}: ${part.value}`)}</title></rect>`)
      at += part.value
    }
    if (r.note) parts.push(`<text x="${(sx(Math.min(at, max)) + 6).toFixed(1)}" y="${y + 12}" class="tk">${esc(r.note)}</text>`)
  })
  if (legend) {
    let x = left
    for (const item of legend) {
      parts.push(`<rect x="${x}" y="${height - 16}" width="10" height="10" rx="2" style="fill:${item.color}"/><text x="${x + 14}" y="${height - 7}" class="lg">${esc(item.label)}</text>`)
      x += 26 + [...item.label].length * 11.5
    }
  }
  return [...parts, '</svg>'].join('')
}
const OUT_COLOR = { right: COLORS[2], missed: COLORS[3], early: COLORS[7], ambiguous: COLORS[4], quiet: 'var(--rule)' }
const outParts = t => KINDS.map(k => ({ value: t[k], color: OUT_COLOR[k], label: KIND[k] }))
const outLegend = KINDS.map(k => ({ color: OUT_COLOR[k], label: KIND[k] }))
/** The waits between the end of the caller's words and the hang-up, before and after the one clock. */
function timeline() {
  const [left, right, top, lane] = [150, 660, 44, 64]
  const max = 4.5
  const sx = v => left + (v / max) * (right - left)
  const height = top + 2 * lane + 62
  const parts = [`<svg viewBox="0 0 708 ${height}" width="708" height="${height}" class="chart" role="img"><title>人说完到挂断，时间花在哪</title><text x="12" y="20" class="ct">人说完到挂断，时间花在哪（各时刻的中位数）</text>`]
  for (let t = 0; t <= 4.5; t += 0.5) parts.push(`<line x1="${sx(t)}" x2="${sx(t)}" y1="${top}" y2="${top + 2 * lane}" class="grid"/><text x="${sx(t)}" y="${top + 2 * lane + 14}" class="tk" text-anchor="middle">${t.toFixed(1)}</text>`)
  parts.push(`<text x="${(left + right) / 2}" y="${top + 2 * lane + 30}" class="al" text-anchor="middle">人最后那句的声音结束之后的秒数</text>`)
  const lanes = [
    { name: '第四轮：两段等待', segs: [[0, 0.79, 'var(--rule)', '语音识别'], [0.79, 2.29, COLORS[3], '等 1.5 秒交出这一句'], [2.29, 4.03, COLORS[1], '再压 2 秒']], hang: C.r4.all.p50 / 1000 },
    { name: '第六轮：一口钟', segs: [[0, 0.79, 'var(--rule)', '语音识别'], [0.79, 2.79, COLORS[0], '从最后一个字起静默 2 秒']], hang: C.r6.all.p50 / 1000 },
  ]
  lanes.forEach((l, i) => {
    const y = top + i * lane + 12
    parts.push(`<text x="${left - 10}" y="${y + 17}" class="lg" text-anchor="end" style="font-weight:700">${esc(l.name)}</text>`)
    for (const [a, b, color, text] of l.segs) parts.push(`<rect x="${sx(a).toFixed(1)}" y="${y}" width="${(sx(b) - sx(a)).toFixed(1)}" height="26" style="fill:${color}"><title>${esc(`${text}: ${a} 到 ${b} 秒`)}</title></rect><text x="${((sx(a) + sx(b)) / 2).toFixed(1)}" y="${y + 40}" class="tk" text-anchor="middle">${esc(text)}</text>`)
    parts.push(`<line x1="${sx(2.47)}" x2="${sx(2.47)}" y1="${y - 6}" y2="${y + 30}" style="stroke:${COLORS[6]}" stroke-width="2" stroke-dasharray="4 3"/>`)
    parts.push(`<line x1="${sx(l.hang)}" x2="${sx(l.hang)}" y1="${y - 8}" y2="${y + 30}" style="stroke:var(--ink)" stroke-width="2.5"/><text x="${sx(l.hang) + 5}" y="${y - 1}" class="lg" style="font-weight:700">挂断 ${(Math.round(l.hang * 100 + 1e-6) / 100).toFixed(2)} 秒</text>`)
  })
  parts.push(`<line x1="${left}" x2="${left + 18}" y1="${height - 10}" y2="${height - 10}" style="stroke:${COLORS[6]}" stroke-width="2" stroke-dasharray="4 3"/><text x="${left + 24}" y="${height - 6}" class="lg">助手的道别说完并判完（2.47 秒）：时延的下限</text>`)
  return [...parts, '</svg>'].join('')
}
const X = { min: -0.3, max: 5.3, ticks: [0, 1, 2, 3, 4, 5], fmt: v => ['起点', '第一轮', '第二轮', '第三轮', '第四轮', '第六轮'][v], label: '' }
const FIGURES = {
  outcomes: () =>
    figure(
      hstack({
        title: '每一通的结局：起点的规则与最终的规则',
        rows: Object.keys(GROUPS).flatMap(g => [['起点', 'start'], ['最终', 'r6']].map(([name, k]) => {
          const t = scoreOf(k, g)
          const share = Object.fromEntries(KINDS.map(kind => [kind, (100 * t[kind]) / t.calls]))
          return { name: `${GROUPS[g]} ${t.calls} 通 · ${name}`, bold: name === '最终', parts: outParts(share).map((part, i) => ({ ...part, value: Math.round(part.value * 10) / 10, label: `${part.label} ${t[KINDS[i]]} 通` })), note: `挂对 ${t.right} · 漏 ${t.missed} · 误 ${t.early}` }
        })),
        max: 100,
        ticks: [0, 25, 50, 75, 100],
        fmt: v => `${v}%`,
        label: '占这一组通话的比例',
        legend: outLegend,
        left: 190,
        right: 530,
      }),
      '一眼看结果。单句通话上，漏挂（黄）大半变成了挂对（绿）。多轮对抗通话上，起点的规则一次也不挂断；最终的规则挂对了一部分，同时出现了误挂（红）。',
    ),
  costs: () =>
    figure(
      lines({
        title: '各轮的代价（10 × 误挂 + 1 × 漏挂，越低越好）',
        width: 640,
        height: 280,
        x: X,
        y: { min: 0, max: 250, ticks: [0, 50, 100, 150, 200, 250], label: '代价' },
        series: [
          { name: `合计 ${C.r4.all.calls} 通`, points: ORDER.map((k, i) => [i, C[k].all.cost]), dots: true, color: 'var(--ink)' },
          { name: '单句 342 通', points: ORDER.map((k, i) => [i, C[k].sets.recorded.cost]), dots: true, color: COLORS[0] },
          { name: `多轮对抗 ${C.r4.multi.calls} 通（第四轮才录；前面的点是用当时的规则回放）`, points: ORDER.map((k, i) => [i, C[k].multi.cost]), dots: true, dashed: true, color: COLORS[1] },
        ],
      }),
      '各轮的代价。前三轮只在单句通话上调，单句的代价一路下降，而多轮对抗通话上的代价从 37 涨到 160 多，合计反而比起点高；第四轮的收尾交换把它拉回来。',
    ),
  timeline: () => figure(timeline(), '时延的分解。第四轮的规则里，人这一侧要先后走完两段等待（合起来等于要求静默 3.5 秒），而助手的道别在 2.47 秒就判完了；改成一口钟之后，人这一侧在 2.79 秒走完，挂断的中位数从 4.06 秒降到 2.91 秒。各段是各自的中位数，不严格相加。'),
  clock: () =>
    figure(
      lines({
        title: '静默取多长：时延与误挂',
        width: 640,
        height: 280,
        x: { min: 1.35, max: 3.15, ticks: S2.clock.map(c => c.S / 1000), fmt: v => `${v.toFixed(2)}｜误 ${S2.clock.find(c => c.S / 1000 === v).early}`, label: '静默的长度（秒）｜这个长度下的误挂通数' },
        y: { min: 2, max: 4.5, ticks: [2, 2.5, 3, 3.5, 4, 4.5], fmt: v => `${v} s`, label: '时延' },
        marks: [{ x: 2, label: '采用' }],
        series: [
          { name: '时延中位数', points: S2.clock.map(c => [c.S / 1000, c.p50 / 1000]), dots: true, color: COLORS[6] },
          { name: '时延 p90', points: S2.clock.map(c => [c.S / 1000, c.p90 / 1000]), dots: true, dashed: true, color: COLORS[4] },
        ],
      }),
      '静默越短挂得越快，但短到 1.5 秒时误挂从 6 通变成 8 通。1.75 秒到 3 秒之间误挂都是 6 通，漏挂 64 到 66 通。',
    ),
  ab: () =>
    figure(
      hstack({
        title: '登记的对照：同样的 32 个剧本，交代里加不加收尾那一条',
        rows: [['对照：原来的交代', S2.round7.off], ['加了收尾那一条', S2.round7.on]].map(([name, t]) => ({ name, bold: t === S2.round7.on, parts: outParts(t), note: `挂对 ${t.right} · 漏 ${t.missed} · 误 ${t.early}` })),
        max: 32,
        ticks: [0, 8, 16, 24, 32],
        label: '剧本数',
        legend: outLegend,
        left: 170,
        right: 530,
      }),
      '该结束的 16 个剧本里，挂对从 2 个变成 11 个；误挂从 5 个变成 3 个。',
    ),
  ablation: () => {
    const full = AB.rows.find(r => r.key === 'full')
    const short = { full: '完整的最终规则', 'no-model': '去掉助手这一半', 'no-model-0.8': '去掉助手这一半，closes 提到 0.8', 'no-closes': '去掉 closes', 'no-guards': '去掉五道守门题', 'no-clock': '去掉静默的钟', 'two-waits': '钟换回两段等待', 'no-order': '不要求助手那句在后', 'no-delegation': '委托不作废' }
    const rows = AB.rows.filter(r => short[r.key]).sort((a, b) => (a.key === 'full' ? -1 : b.key === 'full' ? 1 : b.all.cost - a.all.cost))
    return figure(
      hstack({
        title: '消融：拿掉一样之后的代价',
        rows: rows.map(r => ({ name: short[r.key], bold: r.key === 'full', parts: [{ value: 10 * r.all.early, color: OUT_COLOR.early, label: `10 × 误挂 ${r.all.early}` }, { value: r.all.missed, color: OUT_COLOR.missed, label: `漏挂 ${r.all.missed}` }], note: `${r.all.cost}（误 ${r.all.early} · 漏 ${r.all.missed}）` })),
        max: 480,
        ticks: [0, 100, 200, 300, 400],
        label: '代价 = 10 × 误挂（红）+ 漏挂（黄）',
        mark: { x: full.all.cost, label: `完整的规则 ${full.all.cost}` },
        left: 230,
        right: 580,
      }),
      '助手这一半是最要紧的一样：拿掉它，误挂从 6 通变成 42 通。`closes`、守门题与静默的钟各挡住 4 到 6 通误挂。最后两样在这批数据上拿掉也不变差。',
    )
  },
  lines3: () =>
    figure(
      lines({
        title: '三条线各自挪动时的合计代价',
        width: 640,
        height: 280,
        x: { min: 0, max: 1, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1], label: '线的取值' },
        y: { min: 100, max: 220, ticks: [100, 125, 150, 175, 200], label: '合计的代价' },
        series: [
          { name: 'closes 的线（采用 0.2）', points: AB.sweeps.closes.map(r => [r.v, r.all.cost]), dots: true, color: COLORS[0] },
          { name: 'lets_go 的线（采用 0.9）', points: AB.sweeps.lets_go.map(r => [r.v, r.all.cost]), dots: true, color: COLORS[1] },
          { name: '守门题的线（采用 0.9）', points: AB.sweeps.guard.map(r => [r.v, r.all.cost]), dots: true, dashed: true, color: COLORS[2] },
        ],
      }),
      '`lets_go` 的线往下放，代价涨得最快（误挂变多）；`closes` 的线在 0.1 到 0.5 之间代价都在 120 到 133，是平的；守门题的线在 0.9 附近最低。',
    ),
  pr: () =>
    figure(
      lines({
        title: `各轮的准确率与召回率（${C.r4.all.calls} 通）`,
        width: 640,
        height: 280,
        x: X,
        y: { min: 40, max: 100, ticks: [40, 50, 60, 70, 80, 90, 100], fmt: v => `${v}%`, label: '占比' },
        series: [
          { name: '准确率：挂断里挂对的占比', points: ORDER.map((k, i) => [i, 100 * C[k].all.precision]), dots: true, color: COLORS[2] },
          { name: '召回率：该结束的通话里挂对的占比', points: ORDER.map((k, i) => [i, 100 * C[k].all.recall]), dots: true, color: COLORS[3] },
        ],
      }),
      '各轮的准确率与召回率。第一到三轮把召回率拉上去，同时在多轮通话上带来了误挂（准确率 94%）；第四轮的收尾交换把准确率拉回 98%，让出 4 个点的召回率。',
    ),
  delay: () =>
    figure(
      lines({
        title: `各轮的时延：人说完到发出挂断（${C.r4.all.calls} 通里挂对的）`,
        width: 640,
        height: 280,
        x: X,
        y: { min: 0, max: 5, ticks: [0, 1, 2, 3, 4, 5], fmt: v => `${v} s`, label: '时延' },
        series: [
          { name: '中位数', points: ORDER.map((k, i) => [i, C[k].all.p50 / 1000]), dots: true, color: COLORS[6] },
          { name: 'p90', points: ORDER.map((k, i) => [i, C[k].all.p90 / 1000]), dots: true, dashed: true, color: COLORS[4] },
        ],
      }),
      '各轮的时延。第一轮为了等人说完，把中位数从 2.4 秒抬到 4.1 秒，此后四轮没有变；第六轮把两段等待并成一口钟，降到 2.9 秒。',
    ),
  forest: () =>
    figure(
      forest({
        title: '两个规则的代价差与 95% 区间（负数表示前者更好）',
        min: -110,
        max: 50,
        ticks: [-100, -75, -50, -25, 0, 25, 50],
        label: '代价差（按通话配对的贝叶斯自助法）',
        rows: [
          { name: '逐句，登记的主比较：旁路拆题 − 原判法', value: -15, lo: -55.4, hi: 42.1, registered: true },
          { name: '逐句，登记的次要比较：加 2 秒宽限 − 旁路拆题', value: -50, lo: -103.7, hi: -16.5, registered: true },
          { name: '整通，372 通交叉验证：收尾交换 − 逐句判', value: -39, lo: -87.9, hi: 1.4, registered: false },
          { name: '整通，登记的主比较（留出 46 通）：收尾交换 − 逐句判', value: OD.held.paired.diff, lo: OD.held.paired.lo, hi: OD.held.paired.hi, registered: true },
        ],
      }),
      '前两个阶段四个配对比较的代价差。实心点是事先登记的比较，空心点是交叉验证的读数。登记的比较里，区间整体在 0 左边的有两个：加 2 秒宽限，和收尾交换。',
    ),
}
const ALGO = `<div class="algo"><div class="algo-t"><b>算法 1</b>　收尾交换。每到一个判定答案运行一次；一通只请求结束一次。</div>
<ol>
<li>人又说了新的一句 <i>u</i>：之前对上一句的过线全部作废；助手的回应只在与 <i>u</i> 重叠或在它之后时留着。</li>
<li>任一守门题对 <i>u</i> 的答案 ≥ 0.9：<i>u</i> 不能结束通话。</li>
<li>来了委托（agent 接了一件要办的事）：<i>u</i> 不能结束通话，已记下的助手回应作废。</li>
<li><code>closes</code>(<i>u</i>) ≥ 0.2，这个答案在人静默满 2 秒之后才放行（4.3 节）；并且助手有一句 <i>r</i>，<i>r</i> 的结束不早于 <i>u</i> 的开始，<code>lets_go</code>(<i>r</i>) ≥ 0.9：请求结束通话。两个答案不论谁先到。</li>
<li>否则继续等。</li>
</ol></div>`
const REPRO = `<h2>材料与复现</h2>
<p class="small">材料在 <code>.worktrees/2086/tmp/live-line/eval-503/</code> 下。<code>research/</code>：第一阶段的登记、分析与研究报告（<code>report.html</code>，含全部细节与分层区间）。<code>opt/</code>：离线模拟器 <code>sim.mjs</code>、与产品逐通对照的 <code>replay.mjs</code>、前五轮的评估脚本与保存的输出。<code>opt/mt/</code>：多轮剧本、录制脚本、规则族的交叉验证、先写下的判定规则与留出检验。<code>opt/j/</code>：第三阶段的协议与脚本（时延分解 <code>lat.mjs</code>、选型 <code>round6.mjs</code>、对照 <code>round7.mjs</code>、确认 <code>round8-confirm.mjs</code>、全部轮次按同一口径重算的 <code>summary2.mjs</code>、逐通结局 <code>paper-data.mjs</code>、各数据集的构成 <code>data-stats.mjs</code>、漏挂的成因 <code>misses.mjs</code>、消融 <code>ablate.mjs</code>、误挂的逐例 <code>cases.mjs</code>）。登记的评论在卡 #2154（7539632313）与卡 #2163（7543577579、7546751698、7547083292、7547518780）。产品的实现在分支 <code>PanQiWei/live-hangup-timing</code>。本文的表与图由 <code>research/paper.mjs</code> 从这些保存的结果生成。</p>`

const out = []
let para = []
let list = null
const flush = () => {
  if (para.length > 0) out.push(`<p>${para.map(md).join('')}</p>`), (para = [])
  if (list) out.push(`<${list.tag}>${list.items.map(li => `<li>${md(li)}</li>`).join('')}</${list.tag}>`), (list = null)
}
let card = null
for (const line of body.split('\n')) {
  if (line === '!card') { flush(); card = []; continue }
  if (card !== null) {
    if (line === '!end') { out.push(`<table class="card"><tbody>${card.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${md(v)}</td></tr>`).join('')}</tbody></table>`); card = null }
    else if (line.trim()) { const at = line.indexOf('｜'); if (at < 0) throw new Error(`card line without ｜: ${line}`); card.push([line.slice(0, at), line.slice(at + 1)]) }
    continue
  }
  const item = /^(- |\d+\. )/.exec(line)
  if (item) {
    const tag = item[1] === '- ' ? 'ul' : 'ol'
    if (para.length > 0 || (list && list.tag !== tag)) flush()
    ;(list ??= { tag, items: [] }).items.push(line.slice(item[1].length))
    continue
  }
  if (!line.trim()) { flush(); continue }
  if (/^(#|!)/.test(line)) flush()
  if (line.startsWith('# ')) out.push(`<h1>${md(line.slice(2)).replace('：', '：<br>')}</h1>`)
  else if (line.startsWith('## ')) out.push(`<h2>${md(line.slice(3))}</h2>`)
  else if (line.startsWith('### ')) out.push(`<h3>${md(line.slice(4))}</h3>`)
  else if (line.startsWith('!sub ')) out.push(`<p class="sub">${md(line.slice(5))}</p>`)
  else if (line.startsWith('!meta ')) out.push(`<p class="meta">${md(line.slice(6))}</p>`)
  else if (line.startsWith('!abstract ')) out.push(`<section class="abstract"><h2>摘要</h2><p>${md(line.slice(10))}</p></section>`)
  else if (line === '!algo') out.push(ALGO)
  else if (line.startsWith('!table ')) out.push(TABLES[line.slice(7)]())
  else if (line.startsWith('!figure ')) out.push(FIGURES[line.slice(8)]())
  else if (line === '!refs') out.push(`<h2>参考文献</h2><ol class="refs">${cited.map((k, i) => `<li id="ref-${i + 1}">${REFS[k]}</li>`).join('')}</ol>`)
  else if (line === '!repro') out.push(REPRO)
  else para.push(line)
}
flush()

const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>挂断即收尾交换</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Noto+Sans+SC:wght@400;500;700&family=Noto+Serif+SC:wght@400;600&display=swap">
<style>
/* A short paper on one narrow column: serif text, sans headings, numbered tables and figures. */
:root{
  --bg:#f7f6f2;--surface:#ffffff;--ink:#16181b;--ink-2:#3d444b;--ink-3:#687079;--rule:#cfd3d8;--rule-soft:#e6e8eb;
  --accent:#1d5fa6;--accent-soft:#e9eff7;--code:#eceef0;
  --s1:#2a78d6;--s2:#eb6834;--s3:#1baf7a;--s4:#eda100;--s5:#e87ba4;--s6:#008300;--s7:#6250d6;--s8:#e34948;
  --font-text:"Noto Serif SC","Source Han Serif SC","Songti SC",Georgia,"Times New Roman",serif;
  --font-ui:"Noto Sans SC","PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;
  --font-data:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;
}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){
  --bg:#101214;--surface:#171a1d;--ink:#e9ecef;--ink-2:#bac1c8;--ink-3:#8a939c;--rule:#333a41;--rule-soft:#252b30;
  --accent:#74abe9;--accent-soft:#18232f;--code:#20262b;
  --s1:#3987e5;--s2:#d95926;--s3:#199e70;--s4:#c98500;--s5:#d55181;--s6:#008300;--s7:#9085e9;--s8:#e66767;color-scheme:dark}}
:root[data-theme="dark"]{
  --bg:#101214;--surface:#171a1d;--ink:#e9ecef;--ink-2:#bac1c8;--ink-3:#8a939c;--rule:#333a41;--rule-soft:#252b30;
  --accent:#74abe9;--accent-soft:#18232f;--code:#20262b;
  --s1:#3987e5;--s2:#d95926;--s3:#199e70;--s4:#c98500;--s5:#d55181;--s6:#008300;--s7:#9085e9;--s8:#e66767;color-scheme:dark}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--font-text);font-size:16px;line-height:1.85}
.paper{max-width:740px;margin:0 auto;padding-block:48px 80px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
h1{font-family:var(--font-ui);font-size:27px;line-height:1.35;margin:0 0 8px;text-align:center;text-wrap:balance}
.sub{text-align:center;color:var(--ink-2);font-style:italic;margin:0 0 10px}
.meta{text-align:center;color:var(--ink-3);font-size:12.5px;font-family:var(--font-data);margin:0 0 28px}
h2{font-family:var(--font-ui);font-size:18px;margin:38px 0 8px;text-wrap:balance}
h3{font-family:var(--font-ui);font-size:15.5px;margin:26px 0 6px}
p{margin:0 0 12px;text-align:justify}ul,ol{margin:0 0 12px;padding-left:1.5em}li{margin:4px 0}
a{color:var(--accent)}a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.abstract{border-block:1px solid var(--ink);padding:14px 0 4px;margin:0 0 8px}
.abstract h2{margin:0 0 6px;font-size:14px;letter-spacing:.2em}.abstract p{font-size:15px;line-height:1.8}
.nw{white-space:nowrap}
code{background:var(--code);padding:1px 5px;border-radius:3px;font-size:13px;font-family:var(--font-data)}
figure{margin:22px 0}figcaption,.note{font-family:var(--font-ui);font-size:13px;line-height:1.6;color:var(--ink-2);text-align:left}
.tbl figcaption{margin-bottom:6px}.fig figcaption{margin-top:6px}.note{color:var(--ink-3);margin:6px 0 0;font-size:12.5px}
.tw{overflow-x:auto}table{border-collapse:collapse;width:100%;font-family:var(--font-ui);font-size:13px;font-variant-numeric:tabular-nums;background:var(--surface)}
thead th{border-top:1.5px solid var(--ink);border-bottom:1px solid var(--ink);font-weight:600;white-space:nowrap}
th,td{padding:6px 8px;text-align:left;vertical-align:top}tbody tr:last-child td{border-bottom:1.5px solid var(--ink)}tbody td{border-bottom:1px solid var(--rule-soft)}
.card{margin:10px 0 16px;border-top:1.5px solid var(--ink);border-bottom:1.5px solid var(--ink)}
.card th{width:6.5em;white-space:nowrap;font-weight:600;color:var(--ink-2);background:var(--accent-soft);border-bottom:1px solid var(--rule-soft)}
.card td{border-bottom:1px solid var(--rule-soft);line-height:1.65}.card tr:last-child th,.card tr:last-child td{border-bottom:0}
.use{white-space:nowrap;font-size:12px}.use.tune{color:var(--ink-2)}.use.test{color:var(--accent);font-weight:700}.use.none{color:var(--rule)}
.algo{border-block:1.5px solid var(--ink);padding:8px 0 2px;margin:18px 0;font-family:var(--font-ui);font-size:14px;line-height:1.7}
.algo-t{border-bottom:1px solid var(--rule);padding-bottom:6px;margin-bottom:6px}.algo ol{margin-bottom:8px}
.refs{font-family:var(--font-ui);font-size:13px;line-height:1.6;padding-left:2em}.refs li{margin:5px 0;overflow-wrap:anywhere}
.small{font-family:var(--font-ui);font-size:13px;line-height:1.7;color:var(--ink-2);text-align:left}
${STYLE}</style>
<main class="paper">
${out.join('\n')}
</main>
`
const OUT = process.argv[2]
if (!OUT) throw new Error('usage: node build.mjs <out.html>')
writeFileSync(OUT, html)
console.log(`paper.html ${Math.round(html.length / 1024)} KB; ${cited.length} references; ${tables} tables; ${figures} figures`)
