// The two pages of the bench: what is acted on, in the places the native window has it, and what the person types in.
const PLACES = {
  ticks: [20, 2, 120, 10],
  slider: [20, 16, 200, 24],
  button: [20, 50, 100, 28],
  words: [20, 88, 420, 22],
  scroll: [20, 120, 200, 100],
  area: [240, 16, 200, 66],
  rows: [240, 120, 200, 130],
  'row-0': [240, 120, 200, 24],
  'row-1': [240, 144, 200, 24],
  'row-2': [240, 168, 200, 24],
  'row-3': [240, 192, 200, 24],
  tabs: [20, 264, 200, 28],
  check: [240, 262, 20, 20],
  'radio-a': [240, 290, 20, 20],
  'radio-b': [340, 290, 20, 20],
  choice: [20, 310, 140, 26],
  line: [20, 340, 120, 22],
  bare: [150, 340, 80, 22],
  rich: [240, 316, 200, 44],
}
const at = name => {
  const [x, y, width, height] = PLACES[name]
  return `id="${name}" style="position:absolute;box-sizing:border-box;left:${x}px;top:${y}px;width:${width}px;height:${height}px;margin:0"`
}
const row = n => `<div role=option ${at(`row-${n}`)}>Item ${n}</div>`
const tab = name => `<button role=tab id="tab-${name}" aria-label="${name}">${name}</button>`

const BENCH = `<body style="margin:0;font:13px system-ui">
<div ${at('ticks')}>${'<i style="float:left;width:10px;height:10px;background:#fff"></i>'.repeat(12)}</div>
<input type=range min=0 max=1 step=0.0001 value=0.05 ${at('slider')}><button aria-label=Press ${at('button')}>Press</button>
<p ${at('words')}>The quick brown fox jumps over the lazy dog</p>
<div ${at('scroll')}><div id=inner style="overflow:auto;height:100%"><div style="height:3000px"></div></div></div>
<textarea ${at('area')}></textarea><div role=listbox aria-multiselectable=true>${[0, 1, 2, 3].map(row).join('')}</div>
<div role=tablist ${at('tabs')}>${tab('First')}${tab('Second')}</div>
<input type=checkbox aria-label=Express ${at('check')}><input type=radio name=r aria-label=Morning ${at('radio-a')}>
<input type=radio name=r aria-label=Evening ${at('radio-b')}>
<select aria-label=Size ${at('choice')}><option>One<option>Two<option>Three</select>
<input aria-label=Line ${at('line')}><div contenteditable role=textbox aria-label=Bare ${at('bare')}></div>
<div contenteditable role=textbox aria-label=Rich ${at('rich')}><p><b>kept</b> text</p></div><script>
const el = id => document.getElementById(id)
let own
const fresh = () => ({ pressed: 0, rows: [], doubled: 0, tab: 'First', composed: 0, informed: {}, line: '', bare: '', rich: '' })
own = fresh()
const told = id => { own.informed[id] = (own.informed[id] ?? 0) + 1; tell() }
const holds = () => ({ ...own, slider: Number(el('slider').value), scrolled: el('inner').scrollTop, area: el('area').value,
  'area-selected': el('area').value.slice(el('area').selectionStart, el('area').selectionEnd),
  'words-selected': String(getSelection()), check: el('check').checked, seen: document.visibilityState,
  choice: el('choice').value, radio: el('radio-a').checked ? 'a' : el('radio-b').checked ? 'b' : '' })
const say = (kind, more) => console.log(JSON.stringify({ kind, ...more }))
let n = 0, ticking
const tick = on => { clearInterval(ticking); if (!on) return
  ticking = setInterval(() => { n = (n + 1) & 4095
    ;[...el('ticks').children].forEach((one, bit) => { one.style.background = n >> bit & 1 ? '#000' : '#fff' })
    say('tick', { n }) }, 1000 / 60) }
const tell = () => say('state', { holds: holds() })
const back = order => { own = fresh(); el('slider').value = 0.05; el('inner').scrollTop = 0; el('area').value = order.area ?? ''
  el('check').checked = el('radio-a').checked = el('radio-b').checked = false
  getSelection().removeAllRanges(); document.activeElement?.blur(); return holds() }
el('slider').oninput = () => told('slider')
el('button').onclick = () => { own.pressed += 1; told('button') }
el('inner').onscroll = tell
for (const id of ['line', 'bare', 'rich']) el(id).oninput = () => { own[id] = el(id).value ?? el(id).innerHTML; told(id) }
el('area').oninput = () => { say('handled'); told('area') }
el('area').addEventListener('compositionstart', () => { own.composed += 1; say('marked') })
el('area').onselect = () => told('area-selected')
for (const id of ['check', 'radio-a', 'radio-b', 'choice']) el(id).onchange = () => told(id)
for (const n of [0, 1, 2, 3]) el('row-' + n).onclick = e => {
  const [first] = own.rows
  if (e.metaKey) own.rows = [...own.rows, n].sort()
  else if (e.shiftKey && first !== undefined) own.rows = [0, 1, 2, 3].filter(m => m >= Math.min(first, n) && m <= Math.max(first, n))
  else own.rows = [n]
  told('rows') }
for (const name of ['First', 'Second']) el('tab-' + name).onclick = () => { own.tab = name; told('tabs') }
document.ondblclick = () => { own.doubled += 1; tell() }
document.onselectionchange = tell
document.onvisibilitychange = tell
onkeydown = e => say('key', { chars: e.key })
</script>`

const WORK = `<body><textarea id=t autofocus style="width:95%;height:260px"></textarea><script>
const say = (kind, more) => console.log(JSON.stringify({ kind, ...more }))
onkeydown = e => say('key', { chars: e.key })
onblur = () => say('lost', { part: 'keyboard' })
t.focus()
</script>`

module.exports = { BENCH, PLACES, WORK }
