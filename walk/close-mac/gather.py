import os,re,shutil,glob
W='$TREES'; F=W+'/ws-aware/tmp/ws/walk-final'
SEG={'watch':'ws-attach-roots/tmp/ws/walk-1-3','view':'ws-edit/tmp/ws/walk-3-1','attach':'ws-attach/tmp/ws/walk','mention':'ws-edit/tmp/ws/walk-4-1','crew':'ws-switch/tmp/ws/walk-5-2','vault':'ws-view-land/tmp/ws/walk-6-2'}
for seg,src in SEG.items():
    d=f'{F}/{seg}'; os.makedirs(d,exist_ok=True); tree=src.split('/')[0]; walk=src.split('/')[-1]
    for f in glob.glob(f'{W}/{src}/*'):
        if os.path.isfile(f) and f.rsplit('.',1)[-1] in('mjs','py','sh'):
            t=open(f).read().replace(f'{W}/{src}',d).replace(f'.worktrees/{tree}/tmp/ws/tools','@@TOOLS')
            t=t.replace(f'tmp/ws/{walk}',f'tmp/ws/walk-final/{seg}')
            t=t.replace('.worktrees/ws-attach/tmp/ws/tools','@@PW').replace(f'.worktrees/{tree}','.worktrees/ws-aware').replace('@@TOOLS',f'.worktrees/{tree}/tmp/ws/tools').replace('@@PW','.worktrees/ws-attach/tmp/ws/tools')
            open(f'{d}/{os.path.basename(f)}','w').write(t)
    if not os.path.lexists(d+'/install'): os.symlink(F+'/install',d+'/install')
    left=sorted({m for f in glob.glob(d+'/*.*') if os.path.isfile(f) for m in re.findall(r'\.worktrees/ws-(?!aware)[\w./-]*',open(f,errors="ignore").read())}); print(seg,len(os.listdir(d)),left)
