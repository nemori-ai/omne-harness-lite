import os,subprocess,sys
R=sys.argv[1]; os.makedirs(R+'/.obsidian'); open(R+'/.obsidian/app.json','w').write('{}')
for i in range(15000):
    d=f'{R}/卷{i//500:02d}'; os.makedirs(d,exist_ok=True); open(f'{d}/笔记{i}.md','w').write(f'# 笔记 {i}\n\n'+'流水账。'*40+'\n'+('\n照[[定价规则]]来。\n' if i in(7,7400,14990) else ''))
open(R+'/定价规则.md','w').write('# 定价规则\n\n先减再加。\n'); g=lambda *a: subprocess.run(['git','-C',R,'-c','user.name=w','-c','user.email=w@example.org',*a],check=True,capture_output=True); g('init','-q','-b','main'); g('add','-A'); g('commit','-qm','start')
