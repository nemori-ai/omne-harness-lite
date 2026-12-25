import {EditorState,StateField,StateEffect,RangeSet} from '@codemirror/state'
import {EditorView,Decoration,WidgetType,keymap} from '@codemirror/view'
import {history,historyKeymap,defaultKeymap,invertedEffects} from '@codemirror/commands'
const add=StateEffect.define({map:(v,m)=>({...v,from:m.mapPos(v.from,1),to:m.mapPos(v.to,-1)})}), put=StateEffect.define()
const field=StateField.define({create:()=>[],update(v,tr){ let out=v
  if(tr.docChanged) out=out.map(t=>({...t,from:tr.changes.mapPos(t.from,1),to:tr.changes.mapPos(t.to,-1)})).filter(t=>t.to>t.from&&tr.newDoc.sliceString(t.from,t.to)===t.text)
  for(const e of tr.effects){ if(e.is(add)) out=[...out.filter(t=>t.from!==e.value.from),e.value].sort((a,b)=>a.from-b.from); if(e.is(put)) out=e.value } return out },
  provide:f=>[EditorView.decorations.from(f,v=>Decoration.set(v.map(t=>Decoration.mark({class:'chip',attributes:{'aria-label':t.label}}).range(t.from,t.to)))),EditorView.atomicRanges.of(w=>RangeSet.of(w.state.field(f).map(t=>Decoration.mark({}).range(t.from,t.to))))]})
const keep=invertedEffects.of(tr=>tr.docChanged||tr.effects.some(e=>e.is(add)||e.is(put))?[put.of(tr.startState.field(field))]:[])
const MIME='application/x-omne-mentions'
const clip=EditorView.domEventHandlers({copy(e,w){const s=w.state.selection.main; if(s.empty)return false; e.clipboardData.setData('text/plain',w.state.sliceDoc(s.from,s.to)); e.clipboardData.setData(MIME,JSON.stringify(w.state.field(field).filter(t=>t.from>=s.from&&t.to<=s.to).map(t=>({...t,from:t.from-s.from,to:t.to-s.from})))); e.preventDefault(); return true},
 paste(e,w){const m=e.clipboardData.getData(MIME); if(!m)return false; const s=w.state.selection.main,text=e.clipboardData.getData('text/plain'); w.dispatch({changes:{from:s.from,to:s.to,insert:text},selection:{anchor:s.from+text.length},effects:JSON.parse(m).map(t=>add.of({...t,from:t.from+s.from,to:t.to+s.from})),userEvent:'input.paste'}); e.preventDefault(); return true}})
window.keys=[]; window.sent=0
const view=new EditorView({parent:document.body,state:EditorState.create({doc:'',extensions:[history(),field,keep,clip,keymap.of([{key:'Enter',run:()=>{window.sent++;return true}},{key:'Shift-Enter',run:v=>{v.dispatch(v.state.replaceSelection('\n'));return true}},...historyKeymap,...defaultKeymap]),EditorView.lineWrapping,EditorView.contentAttributes.of({'aria-label':'说点什么',role:'textbox'})]})})
window.v=view; window.mention=(text,label)=>{const s=view.state.selection.main;view.dispatch({changes:{from:s.from,to:s.to,insert:text},selection:{anchor:s.from+text.length},effects:add.of({from:s.from,to:s.from+text.length,text,label}),userEvent:'input.complete'})}
window.get=()=>({doc:view.state.doc.toString(),chips:view.state.field(field).map(t=>[t.from,t.to,t.text]),at:view.state.selection.main.head,composing:view.composing})
