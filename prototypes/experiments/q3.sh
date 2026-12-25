P=$TMPDIR/ws-proto; cd $P
now(){ date +%s%N; }; ms(){ echo "$(( ($(now)-$1)/1000000 )) ms"; }
echo base > repo/_a.txt
unshare -Urm --kill-child sh -c "mount -t overlay o -o lowerdir=$P/repo,upperdir=$P/ov/up,workdir=$P/ov/work,userxattr $P/ov/m && exec sh -c 'echo ready > $P/ov/ready; exec sleep 45'" & 
for i in $(seq 50); do [ -e ov/ready ] && break; sleep .1; done; rm -f ov/ready; pgrep -n -x -f 'sleep 45' > ov/pid
H=$(cat ov/pid); echo "持有进程 $H"
V=/proc/$H/root$P/ov/m
echo "Q3 外面经 /proc 列目录: $(ls $V 2>&1 | head -3 | tr '\n' ' ')"
s=$(now); nsenter -t $H -U -m --preserve-credentials sh -c "echo changed > $P/ov/m/_a.txt; echo new > $P/ov/m/_b.txt; rm $P/ov/m/README.md; (sleep 20; echo late > $P/ov/m/_late.txt) & "; echo "Q5 进去跑一条命令: $(ms $s)"
echo "   外面读到改后的: $(cat $V/_a.txt 2>&1)；原件: $(cat repo/_a.txt)"
echo "   第二条命令看得见: $(nsenter -t $H -U -m --preserve-credentials cat $P/ov/m/_b.txt)；后台进程还在: $(pgrep -f 'late >' | wc -l)"
echo outside > $V/_from_server.txt 2>&1 && echo "   外面写得进去: $(nsenter -t $H -U -m --preserve-credentials cat $P/ov/m/_from_server.txt)"
node -e '
const fs=require("fs"),d=process.argv[1];
console.log("   node realpath:",(()=>{try{return fs.realpathSync(d+"/_a.txt")}catch(e){return e.code}})());
const s=fs.lstatSync(d,{bigint:true});console.log("   根的 dev:ino",s.dev+":"+s.ino)
const w=fs.watch(d,(t,f)=>{console.log("   外面收到变化通知:",t,f);process.exit()});setTimeout(()=>{console.log("   没收到变化通知");process.exit()},2500);setTimeout(()=>fs.writeFileSync(d+"/_w.txt","x"),200)' $V
echo "Q4 改动层: $(find ov/up -mindepth 1 -maxdepth 1 -printf '%f(%y) ')"
echo "Q8 下层被外人改: "; echo lower2 > repo/_c.txt; echo "   挂着时合并视图看到: $(cat $V/_c.txt 2>&1)"
kill $H; sleep .5; echo "   持有进程死后改动层: $(cat ov/up/_a.txt)"; 
