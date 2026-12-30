import json,os,sys,subprocess,shutil
P=os.path.join(os.path.dirname(os.path.abspath(__file__)),'projects'); R=os.path.join(os.path.dirname(P),'real')
assert not os.path.exists(P), P+' 已在'
n=0
def el(t,x,y,w,h,**m):
    global n; n+=1
    return dict(id=f'e{n}',type=t,x=x,y=y,width=w,height=h,angle=0,seed=n*7919,strokeColor='#1e1e1e',backgroundColor='transparent',fillStyle='solid',strokeWidth=2,strokeStyle='solid',roughness=1,opacity=100,groupIds=[],boundElements=None,frameId=None,roundness=None,version=1,versionNonce=1,isDeleted=False,updated=1,link=None,locked=False,**m)
def flow(steps):
    out=[]
    for i,s in enumerate(steps):
        x=i*240; out.append(el('rectangle',x,0,170,70,)); out[-1]['backgroundColor']=['#a5d8ff','#b2f2bb','#ffec99','#ffc9c9'][i%4]
        out.append(el('text',x+18,22,130,25,text=s,originalText=s,fontSize=20,fontFamily=5,textAlign='left',verticalAlign='top',containerId=None,autoResize=True,lineHeight=1.25))
        if i: out.append(el('arrow',x-65,35,60,0,points=[[0,0],[60,0]],lastCommittedPoint=None,startBinding=None,endBinding=None,startArrowhead=None,endArrowhead='arrow'))
    return out
def doc(e): return json.dumps(dict(type='excalidraw',version=2,source='https://excalidraw.com',elements=e,appState=dict(viewBackgroundColor='#ffffff',gridSize=None),files={}),ensure_ascii=False,indent=2)
def put(p,t):
    p=os.path.join(P,p); os.makedirs(os.path.dirname(p),exist_ok=True); open(p,'w').write(t)
put('shop/README.md','# shop\n\n网店的前台。流程图在 `design/`。\n')
put('shop/src/cart.ts','export type Item = { price: number; count: number }\n\nexport const total = (items: Item[]) => items.reduce((sum, i) => sum + i.price * i.count, 0)\n\nexport const withCoupon = (sum: number, off: number) => Math.max(0, sum - off)\n')
put('shop/design/结算流程.excalidraw',doc(flow(['购物车','用优惠券','付款','发货'])))
put('shop/design/退货流程.excalidraw',doc(flow(['申请退货','审核','退款'])))
put('shop/design/坏的.excalidraw','{"type":"excalidraw","elements":[')
put('shop/design/空的.excalidraw',doc([]))
big=flow(['很多']*5000); put('shop/design/很大.excalidraw',doc(big))
put('shop/design/部署.drawio','<mxfile host="app.diagrams.net"><diagram name="部署"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>\n')
for f in os.listdir(R): shutil.copy(os.path.join(R,f),os.path.join(P,'shop/design',f))
for c in (['init','-q'],['add','-A'],['-c','user.name=walk','-c','user.email=walk@example.invalid','commit','-qm','start']): subprocess.run(['git',*c],cwd=P+'/shop',check=True)
os.makedirs(P+'/desk')
for r,_,fs in os.walk(P+'/shop/design'):
    for f in fs: print(f,os.path.getsize(os.path.join(r,f)))
