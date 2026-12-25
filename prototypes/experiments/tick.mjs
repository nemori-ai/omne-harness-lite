import fs from 'node:fs'
const p='$TMPDIR/ws-proto/tick.txt'; let same=0,sameMs=0,N=400
for(let i=0;i<N;i++){fs.writeFileSync(p,'a'+(i%10));const a=fs.statSync(p,{bigint:true});fs.writeFileSync(p,'b'+(i%10));const b=fs.statSync(p,{bigint:true});
 if(a.ctimeNs===b.ctimeNs&&a.mtimeNs===b.mtimeNs)same++; if(a.mtimeMs===b.mtimeMs)sameMs++}
console.log(`紧挨着两次等长改写：纳秒时刻相同 ${same}/${N}，毫秒时刻相同 ${sameMs}/${N}`)
fs.writeFileSync(p,'one');const v=fs.statSync(p,{bigint:true});fs.writeFileSync(p,'two');fs.utimesSync(p,Number(v.atimeMs)/1000,Number(v.mtimeMs)/1000);const w=fs.statSync(p,{bigint:true})
console.log('保时刻的改写：现行版本相同', String(v.mtimeMs)+':'+v.size===String(w.mtimeMs)+':'+w.size,'；ctime 不同',v.ctimeNs!==w.ctimeNs)
