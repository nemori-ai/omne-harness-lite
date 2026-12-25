import hashlib,os,re
root='packages/session/session-contract/src/'
names=sorted(os.path.relpath(os.path.join(d,f),root) for d,_,fs in os.walk(root) for f in fs if f.endswith('.ts'))
names=[n for n in names if not n.startswith('testing') and n!='release-digests.ts']
h=hashlib.sha256()
for n in names:
    a=('src/'+n).encode(); c=open(root+n,'rb').read()
    h.update(f'{len(a)}:'.encode()+a+f'{len(c)}:'.encode()+c)
p=root+'release-digests.ts'; t=open(p).read()
open(p,'w').write(re.sub(r'sha256:[0-9a-f]{64}','sha256:'+h.hexdigest(),t))
