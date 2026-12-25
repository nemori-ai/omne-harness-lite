// 感知回路
function senseStart() { return { files: 0, sel: ['shop'], log: [], pos: 0, place: null, told: null, n: 0, ver: 0, closed: false, why: '', born: 0 }; }
function sense(s0, act) {
  const s = JSON.parse(JSON.stringify(s0)); s.born = s.n;
  const put = (k, t, d) => { s.n += 1; s.log.push({ i: s.n, k, t, d }); };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const events = () => { if (s.files > s.pos) { const c = s.files - s.pos; put('event', c > 1 ? `刚才你改了 cart.ts ${c} 次` : `你改了 cart.ts 第 ${9 + s.files} 行`, '事件，只说这一次'); s.pos = s.files; return true; } return false; };
  const block = () => {
    if (!same(s.place, s.sel)) s.place = [...s.sel];
    if (s.told === null) put('block', `现状：挂着 ${s.place.join('、')}`, '完整写一遍'); else if (!same(s.told, s.place)) put('block', `现状变了：挂着 ${s.told.join('、')} → ${s.place.join('、')}`, '只写变化'); else return false;
    s.told = [...s.place]; return true;
  };
  const step = () => { const e = events(); const b = block(); s.closed = false;
    put('act', e ? '重读 cart.ts，照你的改动接着改' : b && s.place.length > 1 ? '去 docs-site 里查接口说明' : '接着改 cart.ts', `照第 ${s.files} 版写`); s.ver = s.files; return [e, b]; };
  if (act === 'person') { s.files += 1; s.why = '文件变了，工作区记下是谁、哪几行。agent 还不知道：正在做的这一步不打断。'; }
  if (act === 'attach') { if (s.sel.length > 1) { s.sel = ['shop']; s.why = '拿掉了 docs-site。agent 正在做的这一步还在原来的地方。'; } else { s.sel = ['shop', 'docs-site']; s.why = '会话的选择变了。agent 从下一步起才换过来，也从那时起才知道。'; } }
  if (act === 'step') { const fresh = s.told === null; const [e, b] = step(); s.why = !e && b && fresh ? '系统不确定它知道多少（刚开始，或刚重启过），所以把现状完整写一遍。重说不会错，因为说的就是此刻。' : e && b ? '这一步开始之前，先说刚发生的事，再说现状，然后才让它动手。' : e ? '这一步开始之前问了一次：有新改动。提醒和「说到哪了」一起写进日志，它带着这件事动手。' : b ? '现状和上次告诉它的不一样，所以补一条。' : '问过了，什么都没变，所以一个字都不多写。'; }
  if (act === 'compact') { const ev = s.log.filter(x => x.k === 'event').length; s.log = []; put('sum', `前面的历史压成摘要${ev ? `，里面有你改过的 ${ev} 次` : ''}`, ''); s.told = null; block(); s.why = '压缩之后，现状重新写一遍，因为模型已经看不到原来那条了。你改过的事不重说。'; }
  if (act === 'stop') { s.told = null; put('stop', '停机，重新打开', '内存里的都没了'); s.why = `「现状告诉到哪了」只在内存里，丢了，下一步会重写一遍。「事件说到第 ${s.pos} 次」在日志里，还在，所以不会重说。`; }
  if (act === 'done') { if (s.files > s.pos) { events(); block(); put('act', '重读 cart.ts，核对过再说做完', '多走了一步'); s.ver = s.files; s.why = '它说做完了，收口之前又问了一次：你刚改过。所以这一轮不收口，带着提醒再走一步。'; } else { put('done', '这一轮收口', ''); s.closed = true; s.why = '收口之前问过，没有它不知道的改动，才算做完。'; } }
  return s;
}
// 挂工作区时停机
const ATTACH = ['你点「再挂一个：docs-site」', 'DRB 写下新的一份，和一条待办', '会话改选新的一份', '会话把这一笔落到盘上', '会话回答「换上了」', '待办了结，你看到「挂上了」', '下一步之前，工作目录换过来', '告诉 agent，发出模型请求', '受理一次调用，钉住它的目录'];
function attachAt(n, gate) {
  const one = 'shop', two = 'shop、docs-site';
  let s = { drb: '无', todo: false, log: { sel: one, place: one, told: one, call: '' }, mem: [], seen: '还没有结果' };
  s.disk = { ...s.log }; const sync = () => { s.disk = { ...s.log }; };
  for (let i = 1; i <= n; i += 1) {
    if (i === 1) { s.drb = two; s.todo = true; }
    if (i === 2) s.log.sel = two;
    if (i === 3 && gate) sync();
    if (i === 4) s.mem = ['会话的答复，还在路上'];
    if (i === 5) { s.todo = false; s.mem = []; s.seen = '挂上了'; }
    if (i === 6) s.log.place = two;
    if (i === 7) { s.log.told = two; sync(); s.mem = ['「已经告诉到哪」']; }
    if (i === 8) { s.log.call = two; sync(); }
  }
  return s;
}
function recover(n, gate) {
  const b = attachAt(n, gate), two = 'shop、docs-site'; const lost = [];
  for (const [k, w] of [['sel', '改选'], ['place', '换过来的工作目录'], ['told', '给 agent 的提醒'], ['call', '那次调用']]) if (b.log[k] !== b.disk[k]) lost.push(w);
  lost.push(...b.mem); const log = { ...b.disk }; const did = []; let seen = b.seen, bad = false;
  if (b.todo) { did.push('待办还在，拿原来的键再问会话一次'); if (log.sel === two) did.push('会话认出这个键：上次就换上了，照原来的答'); else { did.push('会话没有这个键的记录，于是照常改选一次，落盘，再答'); log.sel = two; } did.push('待办了结'); seen = '挂上了'; }
  else if (b.drb === '无') { did.push('没有要接的。你再点一次就是'); seen = '没有挂上'; }
  else if (log.sel !== two) { did.push('待办已经了结，没有谁再替它补选'); seen = '停机前看到「挂上了」，重开之后没了'; bad = true; }
  else did.push('没有要接的，都已经落盘');
  if (log.call) did.push('那次调用照受理时钉住的目录对账，不看现在挂着什么');
  if (b.drb !== '无' && !bad) { if (log.place !== log.sel) did.push('下一步开始之前，工作目录换过来'); did.push('下一步开始之前，把现状完整告诉 agent 一遍'); }
  return { b, lost, did, seen, bad, end: bad ? 'shop' : log.sel };
}
if (typeof module !== 'undefined') module.exports = { senseStart, sense, attachAt, recover, ATTACH };
