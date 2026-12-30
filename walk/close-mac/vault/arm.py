import sys,os,shutil
arm=sys.argv[1]; R='install/server/dist'; O='/tmp/ws62-dist-orig'
esc=lambda s:''.join(c if ord(c)<128 else '\\u%04X'%ord(c) for c in s)
OLD='人有没存的改动，读到的是存着的那一版。'
NEW='人有没存的改动，读到的是存着的那一版；没存的字留在人那边，你改它、给它改名或移走都不会丢，不用先存。'
S0='this was open on the screen when the message was sent, and the person did not name it'
S1='this was open in this app, beside the conversation, when the message was sent, and the person did not name it'
n={'d':0,'s':0}
for d,_,fs in os.walk(O):
    for f in fs:
        if not f.endswith('.js'): continue
        p=os.path.join(d,f); s=open(p,encoding='utf8').read(); t=s
        if arm in('a','b'):
            for x,y in ((OLD,NEW),(esc(OLD),esc(NEW))): n['d']+=t.count(x); t=t.replace(x,y)
        if arm=='b': n['s']+=t.count(S0); t=t.replace(S0,S1)
        q=os.path.join(R,os.path.relpath(p,O))
        if open(q,encoding='utf8').read()!=t: os.unlink(q); open(q,'w',encoding='utf8').write(t)
print(arm,n)
