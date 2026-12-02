---------------------------- MODULE WorkflowInterrupt ----------------------------
(* 动态工作流的中断级联。
   承载 workflow 的会话 W 派出节点 A、B；A 自己又是一个承载者，派出 G。每个节点是另一个会话里的一次 execution。
   人或发起 W 的 agent 都可以中断 W，落到同一件事上：取消 W 这一轮。
   规则：
     1. 中断之后不再派新节点。
     2. 在途的节点一律级联停下：承载者只跑一次，没有以后的轮次来接迟到的结局。
     3. 先记因果，再去停：W 的记录里先落下「停这个节点，因为 W 被中断」，再撤回它。
     4. 被撤回的节点若又是承载者，照同一条规则往下。
     5. 撤回与报告按派发登记的提交次序裁定，先到的成立。
     6. W 的结局是「已中断」，带上哪些节点做完了；全部在途节点都有了结局才落下。
   要停哪些节点从耐久的记录算，不存在活体的内存里。
   Bad* 开关各破坏一条规则，用来证明对应的性质真的会变红。 *)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxLoss,
          BadNoCascade,          \* 改坏：取消不撤派出去的节点，W 直接收场
          BadStopBeforeCause,    \* 不记因果就去停
          BadVolatileCascade,    \* 要停哪些节点只记在活体的内存里
          BadLaunchAfterInterrupt

Nodes == {"W", "A", "B", "G"}
Kids == {"A", "B", "G"}
Parent == [n \in Kids |-> IF n = "G" THEN "A" ELSE "W"]
Carriers == {"W", "A"}
ChildrenOf(p) == {c \in Kids : Parent[c] = p}

VARIABLES exec,    \* 每个会话的 execution："none"、"running"、"interrupting"、"ended_ok"、"ended_int"
          disp,    \* 派发登记："none"、"started"、"reported"、"withdrawn"
          caused,  \* 父的记录里已落下「停它，因为我被中断」
          fedTo,   \* 父收到的这个节点的答复："none"、"report"、"withdrawn"
          outcome, \* W 交给发起方那次调用的结局："none"、"ok"、"interrupted"
          listed,  \* 结局里列出的「做完了的节点」
          live,    \* 承载者的驱动在不在
          todo,    \* 只在 BadVolatileCascade 下用：活体内存里记的要停的节点
          losses, lateLaunch

vars == <<exec, disp, caused, fedTo, outcome, listed, live, todo, losses, lateLaunch>>

Ended(n) == exec[n] \in {"ended_ok", "ended_int"}
InFlight(p) == {c \in ChildrenOf(p) : disp[c] = "started"}
\* 要停的节点：应然从记录算；改坏时取活体内存里记的
ToStop(p) == IF BadVolatileCascade THEN todo[p] \cap InFlight(p) ELSE InFlight(p)
Settled(p) == \A c \in ChildrenOf(p) : disp[c] = "none" \/ fedTo[c] # "none"

Init ==
  /\ exec = [n \in Nodes |-> IF n = "W" THEN "running" ELSE "none"]
  /\ disp = [n \in Kids |-> "none"]
  /\ caused = [n \in Kids |-> FALSE]
  /\ fedTo = [n \in Kids |-> "none"]
  /\ outcome = "none" /\ listed = {}
  /\ live = [p \in Carriers |-> TRUE]
  /\ todo = [p \in Carriers |-> {}]
  /\ losses = 0 /\ lateLaunch = FALSE

Launch(n) ==
  LET p == Parent[n] IN
  /\ disp[n] = "none" /\ live[p]
  /\ \/ exec[p] = "running"
     \/ (BadLaunchAfterInterrupt /\ exec[p] = "interrupting")
  /\ disp' = [disp EXCEPT ![n] = "started"]
  /\ exec' = [exec EXCEPT ![n] = "running"]
  /\ lateLaunch' = (lateLaunch \/ exec[p] = "interrupting")
  /\ UNCHANGED <<caused, fedTo, outcome, listed, live, todo, losses>>

\* 节点做完交报告；撤回先成立的就交不了
Report(n) ==
  /\ exec[n] = "running" /\ disp[n] = "started"
  /\ (n \in Carriers => (live[n] /\ Settled(n)))
  /\ disp' = [disp EXCEPT ![n] = "reported"]
  /\ exec' = [exec EXCEPT ![n] = "ended_ok"]
  /\ UNCHANGED <<caused, fedTo, outcome, listed, live, todo, losses, lateLaunch>>

FeedReport(n) ==
  /\ disp[n] = "reported" /\ fedTo[n] = "none" /\ ~Ended(Parent[n])
  /\ fedTo' = [fedTo EXCEPT ![n] = "report"]
  /\ UNCHANGED <<exec, disp, caused, outcome, listed, live, todo, losses, lateLaunch>>

FinishOk ==
  /\ exec["W"] = "running" /\ live["W"] /\ Settled("W")
  /\ \E c \in ChildrenOf("W") : disp[c] # "none"
  /\ exec' = [exec EXCEPT !["W"] = "ended_ok"]
  /\ outcome' = "ok" /\ listed' = {c \in ChildrenOf("W") : fedTo[c] = "report"}
  /\ UNCHANGED <<disp, caused, fedTo, live, todo, losses, lateLaunch>>

\* 人按停止，或发起它的 agent 撤回：同一件事
Interrupt ==
  /\ exec["W"] = "running"
  /\ exec' = [exec EXCEPT !["W"] = "interrupting"]
  /\ todo' = [todo EXCEPT !["W"] = InFlight("W")]
  /\ UNCHANGED <<disp, caused, fedTo, outcome, listed, live, losses, lateLaunch>>

RecordCause(n) ==
  LET p == Parent[n] IN
  /\ exec[p] = "interrupting" /\ live[p] /\ n \in ToStop(p) /\ ~caused[n]
  /\ caused' = [caused EXCEPT ![n] = TRUE]
  /\ UNCHANGED <<exec, disp, fedTo, outcome, listed, live, todo, losses, lateLaunch>>

Withdraw(n) ==
  LET p == Parent[n] IN
  /\ exec[p] = "interrupting" /\ live[p] /\ n \in ToStop(p)
  /\ (caused[n] \/ BadStopBeforeCause)
  /\ disp' = [disp EXCEPT ![n] = "withdrawn"]
  /\ exec' = [exec EXCEPT ![n] = "interrupting"]
  /\ todo' = IF n \in Carriers THEN [todo EXCEPT ![n] = InFlight(n)] ELSE todo
  /\ UNCHANGED <<caused, fedTo, outcome, listed, live, losses, lateLaunch>>

\* 被撤回的节点收场：它自己派出去的都有了结局才算停下
ChildStops(n) ==
  /\ exec[n] = "interrupting" /\ n # "W"
  /\ (n \in Carriers => (live[n] /\ Settled(n)))
  /\ exec' = [exec EXCEPT ![n] = "ended_int"]
  /\ UNCHANGED <<disp, caused, fedTo, outcome, listed, live, todo, losses, lateLaunch>>

FeedWithdrawn(n) ==
  /\ disp[n] = "withdrawn" /\ exec[n] = "ended_int" /\ fedTo[n] = "none"
  /\ fedTo' = [fedTo EXCEPT ![n] = "withdrawn"]
  /\ UNCHANGED <<exec, disp, caused, outcome, listed, live, todo, losses, lateLaunch>>

CloseRoot ==
  /\ exec["W"] = "interrupting" /\ live["W"]
  /\ (BadNoCascade \/ Settled("W"))
  /\ exec' = [exec EXCEPT !["W"] = "ended_int"]
  /\ outcome' = "interrupted" /\ listed' = {c \in ChildrenOf("W") : fedTo[c] = "report"}
  /\ UNCHANGED <<disp, caused, fedTo, live, todo, losses, lateLaunch>>

Lose(p) ==
  /\ live[p] /\ losses < MaxLoss /\ ~Ended(p) /\ exec[p] # "none"
  /\ live' = [live EXCEPT ![p] = FALSE]
  /\ todo' = [todo EXCEPT ![p] = {}]
  /\ losses' = losses + 1
  /\ UNCHANGED <<exec, disp, caused, fedTo, outcome, listed, lateLaunch>>

Takeover(p) ==
  /\ ~live[p] /\ ~Ended(p)
  /\ live' = [live EXCEPT ![p] = TRUE]
  /\ UNCHANGED <<exec, disp, caused, fedTo, outcome, listed, todo, losses, lateLaunch>>

Next ==
  \/ \E n \in Kids : Launch(n) \/ Report(n) \/ FeedReport(n) \/ RecordCause(n) \/ Withdraw(n)
                     \/ ChildStops(n) \/ FeedWithdrawn(n)
  \/ FinishOk \/ Interrupt \/ CloseRoot
  \/ \E p \in Carriers : Lose(p) \/ Takeover(p)

Spec == Init /\ [][Next]_vars
        /\ \A n \in Kids : WF_vars(Report(n)) /\ WF_vars(FeedReport(n)) /\ WF_vars(RecordCause(n))
                           /\ WF_vars(Withdraw(n)) /\ WF_vars(ChildStops(n)) /\ WF_vars(FeedWithdrawn(n))
        /\ WF_vars(CloseRoot) /\ WF_vars(FinishOk \/ Interrupt)
        /\ \A p \in Carriers : WF_vars(Takeover(p))

\* ---------------- 性质 ----------------
TypeOK ==
  /\ \A n \in Nodes : exec[n] \in {"none", "running", "interrupting", "ended_ok", "ended_int"}
  /\ \A n \in Kids : disp[n] \in {"none", "started", "reported", "withdrawn"}
  /\ outcome \in {"none", "ok", "interrupted"}
\* 先记因果，再去停
CauseBeforeStop == \A n \in Kids : disp[n] = "withdrawn" => caused[n]
\* W 收场时，没有还在跑的后代
NoOrphanAfterEnd == Ended("W") => \A n \in Kids : exec[n] \in {"none", "ended_ok", "ended_int"}
\* 中断之后不再派新节点
NoLaunchAfterInterrupt == ~lateLaunch
\* 做完了的节点都在结局里
DoneIsListed == exec["W"] = "ended_int" => \A c \in ChildrenOf("W") : disp[c] = "reported" => c \in listed
\* 要停哪些节点从记录算得出：承载者在中断中、活着时，每个在途的孩子都在它要停的名单里
CascadeKnowsAll == \A p \in Carriers : (exec[p] = "interrupting" /\ live[p]) => InFlight(p) \subseteq ToStop(p)
\* 结局与 execution 的终结对得上，只有一个
OutcomeMatches ==
  /\ (outcome = "ok") = (exec["W"] = "ended_ok")
  /\ (outcome = "interrupted") = (exec["W"] = "ended_int")
\* 一份结局只交一处：报告与撤回不会同时成立
OneOutcomePerNode == \A n \in Kids : fedTo[n] = "report" => disp[n] = "reported"
\* 中断终究收场；整体终究收场
InterruptEnds == (exec["W"] = "interrupting") ~> (exec["W"] = "ended_int")
Ends == <>Ended("W")

\* 见证
NeverInterruptedEnd == exec["W"] # "ended_int"
NeverReportBeatsWithdraw == ~(exec["W"] = "interrupting" /\ \E c \in ChildrenOf("W") : disp[c] = "reported" /\ fedTo[c] = "none")
NeverGrandchildStopped == exec["G"] # "ended_int"
NeverOk == outcome # "ok"
=============================================================================
