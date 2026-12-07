---------------------------- MODULE GraphEngine ----------------------------
(* 图引擎：一个环是一张图，状态是执行记录的折叠。
   本模型取一张有代表性的图，查引擎的转移规则，不查某个具体的环：
     P（一次调用）→ 多实例（对 1..N 的每一项跑一份子区域，同时至多 L 份，汇合 Join）→ S（一次调用）→ F（收尾）
     子区域：A（一次调用）→ B（一次调用）；B 答「不行」走回边回到 A，回边至多走 M 次，用尽则这一份失败。
   环境：已发出的调用以任意次序得到答复，答复是「行」或「不行」。
   记录是耐久的：asked（发出过的调用，按调用号）、fed（喂的次序）、ans（每个调用的答复）。
   st 是引擎增量算出的状态；它任何时候都等于从头沿记录折叠的结果，所以活体丢了重算一遍就接得上。
   Bad* 开关各破坏一条规则，用来证明对应的性质真的会变红。 *)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS N,                 \* 条目数
          L,                 \* 同时至多几份
          M,                 \* 回边至多走几次
          Join,              \* "settle"：等全部有结局；"first"：第一个成的赢，其余撤掉
          BadFeedByCallNo,   \* 重算时按调用号喂，不按记录里喂的次序
          BadSnapDropsRounds,\* 快照漏掉回边走过的次数
          BadNoBound,        \* 回边不设上限
          BadNoLimit,        \* 多实例不限并发
          BadKeepLosers      \* 「第一个成的」定了之后不撤其余

VARIABLES fed, ans, st, snap
vars == <<fed, ans, st, snap>>

Items == 1..N
\* 一次运行的调用数上界：P、S、F 各一个；每一份至多 (M+1) 轮 A 与 B，另加至多一个撤回
Budget == 3 + N * (2 * (M + 1) + 1)
Calls == 1..(Budget + 4)

Range(s) == {s[i] : i \in DOMAIN s}

S0 == [asked |-> << <<"P", 0>> >>, top |-> "P",
       inst |-> [i \in Items |-> "idle"], round |-> [i \in Items |-> 0],
       won |-> 0, next |-> 1]

Open(s) == {i \in Items : s.inst[i] \in {"A", "B", "X"}}   \* X：被撤、还在等它那个调用的答复

RECURSIVE LaunchAll(_)
LaunchAll(s) ==
  IF s.next <= N /\ (BadNoLimit \/ Cardinality(Open(s)) < L)
  THEN LaunchAll([s EXCEPT !.inst[s.next] = "A", !.asked = Append(@, <<"A", s.next>>), !.next = @ + 1])
  ELSE s

Close(s) ==
  IF s.top = "map" /\ Open(s) = {} /\ s.next > N
  THEN [s EXCEPT !.top = "S", !.asked = Append(@, <<"S", 0>>)]
  ELSE s

RECURSIVE Cancels(_)
Cancels(set) ==
  IF set = {} THEN <<>>
  ELSE LET j == CHOOSE x \in set : \A y \in set : x <= y IN <<<<"C", j>>>> \o Cancels(set \ {j})

AfterEnd(s, i) ==
  IF Join = "first" /\ s.inst[i] = "ok" /\ s.won = 0
  THEN LET losers == IF BadKeepLosers THEN {} ELSE {j \in Items : s.inst[j] \in {"A", "B"}}
       IN Close([s EXCEPT !.won = i, !.next = N + 1,
                          !.inst = [j \in Items |-> IF j \in losers THEN "X" ELSE s.inst[j]],
                          !.asked = @ \o Cancels(losers)])
  ELSE Close(LaunchAll(s))

\* 转移函数：喂第 k 个调用的答复 a，得到新状态（含新发出的调用）
StepOp(s, k, a) ==
  IF k > Len(s.asked) THEN [s EXCEPT !.top = "diverged"]
  ELSE LET n == s.asked[k][1]
           i == s.asked[k][2]
  IN CASE n = "P" -> IF a = "ok" THEN Close(LaunchAll([s EXCEPT !.top = "map"]))
                     ELSE [s EXCEPT !.top = "failed"]
       [] n = "A" -> IF s.inst[i] = "X" THEN Close([s EXCEPT !.inst[i] = "cancelled"])
                     ELSE IF a = "ok" THEN [s EXCEPT !.inst[i] = "B", !.asked = Append(@, <<"B", i>>)]
                     ELSE AfterEnd([s EXCEPT !.inst[i] = "fail"], i)
       [] n = "B" -> IF s.inst[i] = "X" THEN Close([s EXCEPT !.inst[i] = "cancelled"])
                     ELSE IF a = "ok" THEN AfterEnd([s EXCEPT !.inst[i] = "ok"], i)
                     ELSE IF BadNoBound \/ s.round[i] < M
                          THEN [s EXCEPT !.round[i] = IF @ < M + 2 THEN @ + 1 ELSE @,
                                         !.inst[i] = "A", !.asked = Append(@, <<"A", i>>)]
                          ELSE AfterEnd([s EXCEPT !.inst[i] = "fail"], i)
       [] n = "C" -> s
       [] n = "S" -> IF a = "ok" THEN [s EXCEPT !.top = "F", !.asked = Append(@, <<"F", 0>>)]
                     ELSE [s EXCEPT !.top = "failed"]
       [] n = "F" -> [s EXCEPT !.top = "done"]

RECURSIVE FoldFrom(_, _)
FoldFrom(s, fv) == IF fv = <<>> THEN s ELSE FoldFrom(StepOp(s, Head(fv), ans[Head(fv)]), Tail(fv))

FeedView == IF BadFeedByCallNo THEN SortSeq(fed, LAMBDA x, y : x < y) ELSE fed
Fold == FoldFrom(S0, FeedView)

Ended(s) == s.top \in {"done", "failed", "diverged"}
Pending(s) == {k \in 1..Len(s.asked) : k \notin Range(fed)}

Init ==
  /\ fed = <<>>
  /\ ans = [k \in Calls |-> "none"]
  /\ st = S0
  /\ snap = [s |-> S0, at |-> 0]

Feed(k) ==
  /\ ~Ended(st)
  /\ k \in Pending(st)
  /\ Len(st.asked) <= Budget + 2
  /\ \E a \in (IF st.asked[k][1] \in {"C", "F"} THEN {"ok"} ELSE {"ok", "bad"}) :
       /\ ans' = [ans EXCEPT ![k] = a]
       /\ st' = StepOp(st, k, a)
  /\ fed' = Append(fed, k)
  /\ UNCHANGED snap

\* 活体丢了：状态从记录重算
Lose == /\ st' = Fold /\ UNCHANGED <<fed, ans, snap>>

\* 取一个快照：某个前缀处的状态
Snap ==
  /\ snap' = [s |-> IF BadSnapDropsRounds THEN [st EXCEPT !.round = [i \in Items |-> 0]] ELSE st,
              at |-> Len(fed)]
  /\ UNCHANGED <<fed, ans, st>>

Next == (\E k \in Calls : Feed(k)) \/ Lose \/ Snap
Spec == Init /\ [][Next]_vars /\ WF_vars(\E k \in Calls : Feed(k))

\* ---------------- 性质 ----------------
TypeOK ==
  /\ st.top \in {"P", "map", "S", "F", "done", "failed", "diverged"}
  /\ \A i \in Items : st.inst[i] \in {"idle", "A", "B", "X", "ok", "fail", "cancelled"}

\* 确定：增量算出的状态等于沿记录从头折叠
Refold == st = Fold
\* 折叠一致：从快照接着折，等于现在的状态
SnapOK == FoldFrom(snap.s, SubSeq(fed, snap.at + 1, Len(fed))) = st
\* 全化：没到终态就一定有在等的调用
NoStuck == Ended(st) \/ Pending(st) # {}
\* 限并发
LimitHeld == Cardinality(Open(st)) <= L
\* 回边有界，调用数有上界
RoundsBounded == \A i \in Items : st.round[i] <= M
CallsBounded == Len(st.asked) <= Budget
\* 「第一个成的」只有一个；定了之后不再起新的一份
OneWinner == Join = "first" => Cardinality({i \in Items : st.inst[i] = "ok"}) <= 1
NoLaunchAfterWin == st.won # 0 => st.next = N + 1
\* 收尾之前每一份都有了结局：没有被丢下、还在跑的
NoneLeftRunning == st.top \in {"S", "F", "done"} => Open(st) = {}
\* 不靠人也收得了场
Ends == <>Ended(st)

\* 见证：这些状态到得了（性质不是空成立）
NeverDone == st.top # "done"
NeverWon == st.won = 0
NeverExhausted == ~(\E i \in Items : st.inst[i] = "fail" /\ st.round[i] = M)
NeverCancelled == ~(\E i \in Items : st.inst[i] = "cancelled")
=============================================================================
