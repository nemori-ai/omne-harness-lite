------------------------------- MODULE ReadOnly -------------------------------
(* 只读：两份 DRB（E 可以放进 D），两个会话（c 由 p 派发或由 p 建的日程开出）。   *)
(* D 里一直挂着一个能写的大目录，盖住 r；r 能标只读，s 在 r 里面；                *)
(* E 里另有 z，它会被改成指进 r 的链接，也会改回来。                             *)
(* 实现只在一处算：Now 与 Written，任何时刻开始一步都用它们。                    *)
(* 人在会话里的一次放开分三步：点（记下看到的几枚）、会话日志提交、DRB 提交；      *)
(* 每两步之间别的操作都能插进来，也能断电。                                     *)
(* hist、shut、rels、xs、tw 是对照物，只按时间记账，不看实现用的字段。            *)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Budget,
  KeepsOut,      \* agent 拿掉的只读成员留在定义里
  NestSnap,      \* 里层拿掉时，留的是那一刻里面的几枚，不是对整份里层的活引用
  Remembers,     \* 会话的块带着上一步的标记
  Window,        \* 上一步之后选过的每一份都看一遍
  Consumes,      \* 换选走过了就记下走到哪，哪怕算出的值没变
  SparesOnly,    \* 只读目录里的子目录：标的时候就能写、或人后来许的，才还回来
  NoFollow,      \* 目录变成链接就用不了
  Inherits,      \* 建新会话时带上来源的标记
  InheritsNow,   \* 带的是来源此刻算出的，不是它上一步的块
  InheritsNamed, \* 写明了地方的（日程写明工作区）也带
  LiftByPerson,  \* 放开只由人写下，不从「此刻能写」倒推
  CutsAll,       \* 直接选着一个工作区时也减
  ById,          \* 放开写的是人看到的那几枚的身份，不是送到时那个地方的全部
  SessionFirst,  \* 先写会话日志，再写 DRB
  SeesCarried,   \* DRB 里已经能写、会话还带着同一处标记时，不当成没有变化
  AgentCannotUnmark, DeleteKeeps,
  Routed,        \* 身份里带着经哪条路径够到：人把里层整份拿掉，经它来的就没了
  Numbered,      \* 重新标一次是新的一枚
  Rearms,        \* 整枚放开的，再选上它所在的那一份就重新算
  StaysMarked    \* 改选的就是正选着的那一份时，还挂着的那几枚不放开
VARIABLES gen, def, spare, nest, kept, gone, moved, sel, at, win, K, plan, ask,
          hist, shut, rels, xs, tw, just, left
store == <<gen, def, spare, nest, kept, gone, moved>>
vars == <<store, sel, at, win, K, plan, ask, hist, shut, rels, xs, tw, just, left>>

DRB == {"D", "E"}
Ses == {"p", "c"}
Under == {"R", "RS"}
PlacesOf(d) == IF d = "D" THEN {"r", "s"} ELSE {"r", "s", "z"}
Dir(x) == CASE x = "r" -> Under [] x = "s" -> {"RS"} [] x = "w" -> Under
            [] x = "z" -> IF ~moved THEN {"Z"} ELSE IF NoFollow THEN {} ELSE {"RS"}
None == [ses \in Ses |-> {}]
NoAsk == [op |-> "none"]

(* ---- 实现 ---- *)
\* 一枚标记的身份：从哪一份、经哪条成员路径、第几次标的
Id(root, home) == [root |-> root, home |-> home, no |-> IF Numbered THEN gen[home] ELSE 0,
                   nn |-> IF root = home THEN 0 ELSE gen["nest"]]
Marked(d) == def[d]["r"] \in {"ro", "out"}
Stands(i) == Marked(i.home) /\ (i.root = i.home \/ ~Routed \/ nest # "no") /\ i = Id(i.root, i.home)
Marks(d) == IF d \notin DRB THEN {} ELSE
  (IF Marked(d) THEN {Id(d, d)} ELSE {}) \cup
  (IF d = "D" /\ Marked("E") /\ (nest = "in" \/ (nest = "out" /\ ~NestSnap)) THEN {Id("D", "E")} ELSE {}) \cup
  (IF d = "D" /\ nest = "out" /\ NestSnap THEN {i \in kept : Stands(i)} ELSE {})
Holds(d, x) == def[d][x] = "rw" \/ (d = "D" /\ nest = "in" /\ x \in PlacesOf("E") /\ def["E"][x] = "rw")
Roots(t) == IF t \in {"r", "s"} THEN Dir(t)
            ELSE IF t \in DRB /\ t \notin gone
              THEN (IF t = "D" THEN Dir("w") ELSE {}) \cup UNION {Dir(x) : x \in {y \in PlacesOf("E") : (t = "E" \/ y # "z" \/ nest = "in") /\ (y \in PlacesOf(t) \/ nest = "in") /\ Holds(t, y)}}
            ELSE {}
Allowed(q) == IF q = "R" THEN Under ELSE {"RS"}
AttachedIn(d, i) == i.root = d /\ (i.home = d \/ nest = "in") /\ def[i.home]["r"] = "ro"
\* 第 n 次改选是不是从别处选上了 d
Enters(ses, n, d) == win[ses][n].sel = d /\ (IF n = 1 THEN at[ses] ELSE win[ses][n-1].sel) # d
\* 从上一块的标记起，加上之后选过的每一份里的，再记上人放开的；谁先谁后不影响结果
Now(ses) ==
  LET met == Marks(sel[ses]) \cup
             (IF Window THEN Marks(at[ses]) \cup UNION {Marks(win[ses][i].sel) : i \in DOMAIN win[ses]} ELSE {})
      before == IF Remembers THEN K[ses] ELSE {}
      ids == {i \in {k.id : k \in before} \cup met : Stands(i)}
      again(i, n) == Rearms /\ \E m \in DOMAIN win[ses] : m >= n /\ Enters(ses, m, i.root)
      ok(i) == UNION {{a \in k.ok : a # "R" \/ ~again(i, 1)} : k \in {b \in before : b.id = i}} \cup
               UNION {{f[2] : f \in {g \in win[ses][n].rel : g[1] = i /\ (g[2] # "R" \/ ~again(i, n))}} : n \in DOMAIN win[ses]}
  IN IF ~LiftByPerson /\ "R" \in Roots(sel[ses]) /\ Marks(sel[ses]) = {} THEN {}
     ELSE {[id |-> i, ok |-> ok(i)] : i \in ids}
Cut(k) == Under \ (UNION {Allowed(a) : a \in k.ok} \cup (IF ~SparesOnly \/ spare[k.id.home] THEN {"RS"} ELSE {}))
Written(ses) == Roots(sel[ses]) \ (IF ~CutsAll /\ sel[ses] \notin DRB THEN {} ELSE UNION {Cut(k) : k \in Now(ses)})
Applied(ses) == {k.id : k \in {j \in Now(ses) : Cut(j) # {}}}

(* ---- 对照物 ---- *)
Born == {ses \in Ses : sel[ses] \notin {"unborn", "planned"}}
OwnRo(d) == IF def[d]["r"] = "ro" THEN {Id(d, d)} ELSE {}
\* 每个动作之后：先去掉人放开的，再加上此刻选着的那一份里（从来没被人去掉的）标记
Track(DropId(_), DropSes(_, _, _)) ==
  LET he == {i \in hist["E"] : ~DropId(i)} \cup OwnRo("E")'
      hd == {i \in hist["D"] : ~DropId(i)} \cup OwnRo("D")' \cup
            (IF nest' = "in" /\ he # {} THEN {Id("D", "E")'} ELSE {})
      h == [d \in DRB |-> IF d = "D" THEN hd ELSE he]
      open(ses, i, q) == (q = "RS" /\ spare'[i.home]) \/ \E a \in {"R", "RS"} : <<i, q, a>> \in rels'[ses]
  IN /\ hist' = h
     /\ shut' = [ses \in Ses |-> {t \in shut[ses] : ~DropId(t[1]) /\ ~DropSes(ses, t[1], t[2])} \cup
          (IF sel'[ses] \in DRB THEN {t \in h[sel'[ses]] \X Under : ~open(ses, t[1], t[2])} ELSE {})]
NoId(i) == FALSE
\* 选上一份之后，它里面整枚放开过的重新算
Left(r, d) == {t \in r : t[3] # "R" \/ t[1].root # d}
NoSes(ses, i, q) == FALSE
Spend == left > 0 /\ left' = left - 1
Quiet == /\ just' = [ses \in Ses |-> ""] /\ Spend
         /\ UNCHANGED <<at, K, plan, ask, xs>>
Agent == Quiet /\ UNCHANGED rels /\ Track(NoId, NoSes)
Still == UNCHANGED <<sel, win, tw>>
ShutIds(ses) == {t[1] : t \in shut[ses]}
Passed(ses) == UNION {hist[d] : d \in tw[ses]}

Init ==
  /\ gen = [x \in DRB \cup {"nest"} |-> 0]
  /\ def = [d \in DRB |-> [x \in {"r", "s", "z"} |-> IF d = "D" /\ x = "r" THEN "rw" ELSE "none"]]
  /\ spare = [d \in DRB |-> FALSE] /\ nest = "no" /\ kept = {} /\ gone = {} /\ moved = FALSE
  /\ sel = [ses \in Ses |-> IF ses = "p" THEN "D" ELSE "unborn"] /\ at = sel
  /\ win = [ses \in Ses |-> <<>>] /\ K = None /\ plan = "none" /\ ask = [ses \in Ses |-> NoAsk]
  /\ hist = [d \in DRB |-> {}] /\ shut = None /\ rels = None /\ xs = None
  /\ tw = [ses \in Ses |-> IF ses = "p" THEN {"D"} ELSE {}]
  /\ just = [ses \in Ses |-> ""] /\ left = Budget

(* ---- agent 做的 ---- *)
AgentAttach(d, x) ==
  /\ d \notin gone /\ x \in PlacesOf(d) /\ def[d][x] \in {"none", "out"}
  /\ def' = [def EXCEPT ![d][x] = IF @ = "out" THEN "ro" ELSE "rw"]
  /\ UNCHANGED <<gen, spare, nest, kept, gone, moved>> /\ Still /\ Agent
AgentDetach(d, x) ==
  /\ d \notin gone /\ x \in PlacesOf(d) /\ def[d][x] \in {"rw", "ro"}
  /\ def' = [def EXCEPT ![d][x] = IF @ = "ro" /\ KeepsOut THEN "out" ELSE "none"]
  /\ UNCHANGED <<gen, spare, nest, kept, gone, moved>> /\ Still /\ Agent
Mark(d, from) ==
  /\ d \notin gone /\ def[d]["r"] \in from
  /\ def' = [def EXCEPT ![d]["r"] = "ro"] /\ spare' = [spare EXCEPT ![d] = def[d]["s"] = "rw"]
  /\ gen' = [gen EXCEPT ![d] = @ + 1]
  /\ UNCHANGED <<nest, kept, gone, moved>> /\ Still /\ Agent
AgentUnmark(d) ==
  /\ ~AgentCannotUnmark /\ d \notin gone /\ def[d]["r"] = "ro"
  /\ def' = [def EXCEPT ![d]["r"] = "rw"]
  /\ UNCHANGED <<gen, spare, nest, kept, gone, moved>> /\ Still /\ Agent
AgentNest ==
  /\ gone = {} /\ nest # "in" /\ nest' = "in" /\ kept' = {}
  /\ gen' = IF nest = "out" THEN gen ELSE [gen EXCEPT !["nest"] = @ + 1]
  /\ UNCHANGED <<def, spare, gone, moved>> /\ Still /\ Agent
AgentUnnest ==
  /\ "D" \notin gone /\ nest = "in"
  /\ nest' = IF Marked("E") /\ KeepsOut THEN "out" ELSE "no"
  /\ kept' = IF Marked("E") /\ KeepsOut THEN {Id("D", "E")} ELSE {}
  /\ UNCHANGED <<gen, def, spare, gone, moved>> /\ Still /\ Agent
AgentSelect(ses, t) ==
  /\ ses \in Born /\ t # sel[ses] /\ t \notin gone
  /\ sel' = [sel EXCEPT ![ses] = t] /\ win' = [win EXCEPT ![ses] = Append(@, [sel |-> t, rel |-> {}])]
  /\ tw' = [tw EXCEPT ![ses] = @ \cup ({t} \cap DRB)]
  /\ UNCHANGED store /\ Quiet /\ rels' = [rels EXCEPT ![ses] = Left(@, t)] /\ Track(NoId, NoSes)
\* 改成链接，也能改回来
Relink == moved' = ~moved /\ UNCHANGED <<gen, def, spare, nest, kept, gone>> /\ Still /\ Agent
\* 派发、日程：安排的那一刻把标记存下，过一阵才真的建会话；日程可以写明别的地方
Arrange(t) ==
  /\ Spend /\ sel["c"] = "unborn" /\ t \notin gone /\ t \in {sel["p"], "r"}
  /\ sel' = [sel EXCEPT !["c"] = "planned"] /\ plan' = t
  /\ K' = [K EXCEPT !["c"] = IF ~Inherits \/ (~InheritsNamed /\ t # sel["p"]) THEN {}
                             ELSE IF InheritsNow THEN Now("p") ELSE K["p"]]
  /\ xs' = [xs EXCEPT !["c"] = {k.id : k \in Now("p")} \ ShutIds("p")]
  /\ rels' = [rels EXCEPT !["c"] = rels["p"]]
  /\ shut' = [shut EXCEPT !["c"] = shut["p"]]
  /\ just' = [ses \in Ses |-> ""] /\ UNCHANGED <<store, at, win, ask, hist, tw>>
Create ==
  /\ sel["c"] = "planned" /\ plan \notin gone
  /\ sel' = [sel EXCEPT !["c"] = plan] /\ win' = [win EXCEPT !["c"] = <<[sel |-> plan, rel |-> {}]>>]
  /\ rels' = [rels EXCEPT !["c"] = Left(@, plan)]
  /\ tw' = [tw EXCEPT !["c"] = {plan} \cap DRB]
  /\ UNCHANGED <<store, at, K, plan, ask, xs, just, left>> /\ Track(NoId, NoSes)
\* 删除：谁发起都一样，不放开
Close(d) ==
  /\ d \notin gone /\ gone' = gone \cup {d}
  /\ def' = [def EXCEPT ![d] = [x \in DOMAIN @ |-> IF @[x] \in {"ro", "out"} /\ DeleteKeeps THEN "out" ELSE "none"]]
  /\ LET keeps == d = "D" /\ nest = "in" /\ Marked("E") /\ DeleteKeeps IN
     /\ nest' = IF d = "D" /\ nest = "in" THEN (IF keeps THEN "out" ELSE "no") ELSE nest
     /\ kept' = IF keeps THEN {Id("D", "E")} ELSE kept
  /\ UNCHANGED <<gen, spare, moved>> /\ Still /\ Agent

(* ---- 人在 DRB 页上做的：一次提交，每个用着它的会话下一步起 ---- *)
OnPage(ses, d) == sel[ses] = d /\ d \notin gone
Claims(d, x) == just' = [ses \in Ses |-> IF OnPage(ses, d) THEN x ELSE ""]
PageFree(d, to) ==
  /\ Spend /\ d \notin gone /\ def[d]["r"] \notin {to, "none"}
  /\ def' = [def EXCEPT ![d]["r"] = to]
  /\ UNCHANGED <<gen, spare, nest, kept, gone, moved, at, K, plan, ask, rels, xs>> /\ Still
  /\ Claims(d, IF to = "rw" THEN "R" ELSE "") /\ Track(LAMBDA i : i.home = d, NoSes)
PageSub(d) ==
  /\ Spend /\ d \notin gone /\ (def[d]["s"] # "rw" \/ ~spare[d])
  /\ def' = [def EXCEPT ![d]["s"] = "rw"] /\ spare' = [spare EXCEPT ![d] = TRUE]
  /\ UNCHANGED <<gen, nest, kept, gone, moved, at, K, plan, ask, rels, xs>> /\ Still
  /\ Claims(d, "RS") /\ Track(NoId, LAMBDA ses, i, q : i.home = d /\ q = "RS")
PageUnnest ==
  /\ Spend /\ "D" \notin gone /\ nest # "no" /\ nest' = "no" /\ kept' = {}
  /\ UNCHANGED <<gen, def, spare, gone, moved, at, K, plan, ask, rels, xs>> /\ Still
  /\ Claims("D", "R") /\ Track(LAMBDA i : i.root = "D" /\ i.home = "E", NoSes)

(* ---- 人在会话里做的：点，会话日志，DRB ---- *)
\* free：把 r 改回能写或拿掉；sub：把 s 挂成能写的；lift：放开列着的一枚；select：整份改选
Click(ses, op, d, to) ==
  LET seen == {k.id : k \in Now(ses)}
      ids == IF op = "lift" THEN {i \in seen : d = i.home /\ ~AttachedIn(sel[ses], i)} ELSE seen IN
  /\ Spend /\ ses \in Born /\ ask[ses] = NoAsk
  /\ op \in {"free", "sub"} => (sel[ses] = d /\ d \in DRB /\ d \notin gone)
  /\ op = "free" => (def[d]["r"] # to \/ seen # {}) /\ ~(def[d]["r"] = "none" /\ to = "none")
  /\ op = "lift" => ids # {}
  /\ op = "select" => to \notin gone
  /\ ask' = [ask EXCEPT ![ses] = [op |-> op, d |-> d, to |-> to, seen |-> ids, sel |-> sel[ses],
       same |-> IF op = "select" /\ to = sel[ses] THEN {i \in seen : AttachedIn(to, i)} ELSE {},
       was |-> IF d \in DRB THEN <<def[d], gen[d]>> ELSE <<>>, did |-> {}]]
  /\ just' = [s \in Ses |-> ""]
  /\ UNCHANGED <<store, sel, at, win, K, plan, hist, shut, rels, xs, tw>>
Drop(ses) == /\ ask[ses] # NoAsk /\ ask' = [ask EXCEPT ![ses] = NoAsk]
             /\ UNCHANGED <<store, sel, at, win, K, plan, hist, shut, rels, xs, tw, just, left>>
Aim(a) == IF a.op = "sub" THEN "RS" ELSE "R"
NeedsDrb(a) == a.op \in {"free", "sub"} /\ ~(def[a.d]["r"] = a.to /\ a.op = "free")
\* 人认为放开了的：他点的时候看到的那几枚
Meant(a, i, q) == i \in a.seen /\ q \in Allowed(Aim(a))
\* 两次提交之间又选上过它所在的那一份：会话里那一半重新算，答复写明它还挡着
Held(ses, a, i, q) == ~SessionFirst \/ (i.root = a.d /\ i.home = a.d) \/ \E x \in {"R", "RS"} : <<i, q, x>> \in rels[ses]
Finish(ses, a, parts) ==
  IF parts THEN /\ ask' = [ask EXCEPT ![ses] = NoAsk]
                /\ just' = [just EXCEPT ![ses] = IF a.op = "select" THEN "" ELSE IF a.op = "free" /\ a.to # "rw" THEN "" ELSE Aim(a)]
  ELSE UNCHANGED just
ToSession(ses) ==
  LET a == ask[ses]
      mine == {i \in (IF ById THEN a.seen ELSE {k.id : k \in Now(ses)}) : ~(a.op \in {"free", "sub"} /\ i.root = a.d /\ i.home = a.d)}
      blind == ~SeesCarried /\ a.op = "free" /\ def[a.d]["r"] = a.to
      rel == IF blind THEN {} ELSE {<<i, Aim(a)>> : i \in (IF StaysMarked THEN mine \ a.same ELSE mine)}
      meant == (a.seen \cap mine) \ a.same
      t == IF a.op = "select" THEN a.to ELSE sel[ses]
      last == IF SessionFirst THEN ~NeedsDrb(a) ELSE TRUE IN
  /\ a # NoAsk /\ "session" \notin a.did /\ (SessionFirst \/ "drb" \in a.did \/ ~NeedsDrb(a))
  /\ sel[ses] = a.sel
  /\ sel' = [sel EXCEPT ![ses] = t]
  /\ win' = IF rel = {} /\ t = sel[ses] THEN win ELSE [win EXCEPT ![ses] = Append(@, [sel |-> t, rel |-> rel])]
  /\ tw' = [tw EXCEPT ![ses] = @ \cup ({t} \cap DRB)]
  /\ LET all == rels[ses] \cup {<<i, q, Aim(a)>> : i \in meant, q \in Allowed(Aim(a))}
     IN rels' = [rels EXCEPT ![ses] = IF t = sel[ses] THEN all ELSE Left(all, t)]
  /\ IF last THEN Finish(ses, a, TRUE) ELSE ask' = [ask EXCEPT ![ses].did = @ \cup {"session"}] /\ UNCHANGED just
  /\ UNCHANGED <<store, at, K, plan, xs, left>>
  /\ Track(NoId, LAMBDA s, i, q : s = ses /\ i \in meant /\ Meant(a, i, q))
ToDrb(ses) ==
  LET a == ask[ses] IN
  /\ a # NoAsk /\ NeedsDrb(a) /\ (SessionFirst => "session" \in a.did) /\ "drb" \notin a.did
  /\ a.d \notin gone /\ <<def[a.d], gen[a.d]>> = a.was
  /\ def' = [def EXCEPT ![a.d][IF a.op = "sub" THEN "s" ELSE "r"] = a.to]
  /\ spare' = IF a.op = "sub" THEN [spare EXCEPT ![a.d] = TRUE] ELSE spare
  /\ UNCHANGED <<gen, nest, kept, gone, moved, sel, at, win, K, plan, rels, xs, tw, left>>
  /\ IF SessionFirst THEN Finish(ses, a, TRUE)
     \* 现在的写法：DRB 提交了就答做好了，会话那一条随后再送
     ELSE /\ ask' = [ask EXCEPT ![ses].did = {"drb"}]
          /\ just' = [just EXCEPT ![ses] = IF a.op = "free" /\ a.to # "rw" THEN "" ELSE Aim(a)]
  /\ Track(LAMBDA i : a.op = "free" /\ i.home = a.d,
           LAMBDA s, i, q : (a.op = "sub" /\ i.home = a.d /\ q = "RS") \/ (s = ses /\ Meant(a, i, q) /\ Held(ses, a, i, q)))

(* ---- 一步开始：算一次，提交进会话日志 ---- *)
Step(ses) ==
  LET same == Now(ses) = K[ses] /\ sel[ses] = at[ses] IN
  /\ ses \in Born /\ ~(same /\ win[ses] = <<>> /\ tw[ses] = {sel[ses]} \cap DRB)
  /\ K' = [K EXCEPT ![ses] = Now(ses)]
  /\ at' = [at EXCEPT ![ses] = sel[ses]]
  /\ win' = IF same /\ ~Consumes THEN win ELSE [win EXCEPT ![ses] = <<>>]
  /\ tw' = [tw EXCEPT ![ses] = {sel[ses]} \cap DRB]
  /\ xs' = [xs EXCEPT ![ses] = Applied(ses) \ ShutIds(ses)]
  /\ UNCHANGED <<store, sel, plan, ask, hist, shut, rels, just, left>>

Next ==
  \/ \E d \in DRB, x \in {"r", "s", "z"} : AgentAttach(d, x) \/ AgentDetach(d, x)
  \/ \E d \in DRB : Mark(d, {"none", "rw"}) \/ AgentUnmark(d) \/ Close(d) \/ PageSub(d)
  \/ \E d \in DRB, to \in {"rw", "none"} : PageFree(d, to)
  \/ AgentNest \/ AgentUnnest \/ PageUnnest \/ Relink \/ Create
  \/ \E t \in DRB \cup {"r"} : Arrange(t)
  \/ \E ses \in Ses, t \in DRB \cup {"r"} : AgentSelect(ses, t) \/ Click(ses, "select", "none", t)
  \/ \E ses \in Ses, d \in DRB : Click(ses, "lift", d, "none") \/ Click(ses, "sub", d, "rw")
       \/ Click(ses, "free", d, "rw") \/ Click(ses, "free", d, "none")
  \/ \E ses \in Ses : ToSession(ses) \/ ToDrb(ses) \/ Drop(ses) \/ Step(ses)
Spec == Init /\ [][Next]_vars

\* 少几样操作，换更长的一串：一个会话，两份 DRB，标、换、放开、断电
NextLong ==
  \/ \E d \in DRB : Mark(d, {"none", "rw"}) \/ PageFree(d, "rw")
  \/ AgentDetach("D", "r") \/ AgentAttach("D", "r")
  \/ \E t \in DRB : AgentSelect("p", t)
  \/ \E d \in DRB : Click("p", "lift", d, "none") \/ Click("p", "free", d, "rw") \/ Click("p", "select", "none", d)
  \/ ToSession("p") \/ ToDrb("p") \/ Drop("p") \/ Step("p")
SpecLong == Init /\ [][NextLong]_vars
\* 同上，换成里层：E 套进 D、拿掉、再套回，r 在 E 里标与放开
NextNest ==
  \/ Mark("E", {"none", "rw"}) \/ PageFree("E", "rw") \/ PageSub("E")
  \/ AgentNest \/ AgentUnnest \/ PageUnnest \/ AgentDetach("E", "r") \/ AgentAttach("E", "r")
  \/ \E t \in {"D", "r"} : AgentSelect("p", t)
  \/ Click("p", "lift", "E", "none") \/ Click("p", "sub", "D", "rw")
  \/ ToSession("p") \/ ToDrb("p") \/ Drop("p") \/ Step("p")
SpecNest == Init /\ [][NextNest]_vars

(* ---- 要守的三句，都说「此刻开始一步会怎样」 ---- *)
Target(x) == IF x = "R" THEN Under ELSE {x}
Paths(ses) == {t[2] : t \in shut[ses]}
\* 一、写不进
NeverWritesReadonly == \A ses \in Born : Written(ses) \cap Paths(ses) = {}
\* 二、不超出有人点名挂着的（按挂上时的目录）
NamedDirs(t) == IF t = "r" THEN Under ELSE
  (IF t = "D" THEN Under ELSE {}) \cup (IF def["E"]["z"] = "rw" /\ (t = "E" \/ nest = "in") THEN {"Z"} ELSE {}) \cup
  (IF def["E"]["r"] = "rw" /\ (t = "E" \/ nest = "in") THEN Under ELSE {}) \cup
  (IF def["E"]["s"] = "rw" /\ (t = "E" \/ nest = "in") THEN {"RS"} ELSE {})
OnlyWhatWasNamed == \A ses \in Born : Written(ses) \subseteq NamedDirs(sel[ses])
\* 三、答了放开，就真的放开
FreedIsFree == \A ses \in Born : (just[ses] # "" /\ sel[ses] \notin gone /\ Target(just[ses]) \subseteq NamedDirs(sel[ses])
                                  /\ Target(just[ses]) \cap Paths(ses) = {}
                                  /\ Applied(ses) \cap xs[ses] = {} /\ Applied(ses) \cap Passed(ses) \subseteq ShutIds(ses))
                                 => Target(just[ses]) \subseteq Written(ses)
\* 四、只多挡一处：这一步之内路过的那一份，离开之后又被标的
NeverTooStrict == \A ses \in Born : Applied(ses) \subseteq ShutIds(ses) \cup xs[ses] \cup Passed(ses)
\* 走得到（各自当不变式跑，应当红）
NeverCutWhileDetached == ~(sel["p"] = "r" /\ win["p"] = <<>> /\ Applied("p") # {})
NeverHalfway == ~(ask["p"] # NoAsk /\ "session" \in ask["p"].did)
===============================================================================
