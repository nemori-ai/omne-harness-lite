---------------------------- MODULE OpenFactsClose ----------------------------
(* 活体丢了之后，谁把开着的事实收场。
   一次 execution 的执行记录是耐久的；推进它的驱动是进程里的活体，会丢。
   Session 的一轮（Run）与执行记录各有自己的终结：
     - 取消生效时，Run 立刻成为终态，执行记录还要驱动做取消收束才结清。
     - 收尾写下时，Run 成为终态，执行记录还欠一次「收尾之后」的观察才结清。
   规则：执行记录没结清本身就是一条持久的待办理由，恢复扫描照它接手；接手不新增 attempt，只做收束或观察。
   同形的另一处：交给保管的调用结果，接收的提交结果不知道时，维护答了拒绝也不把它丢下。
   Bad* 开关各破坏一条规则，用来证明对应的性质真的会变红。 *)
EXTENDS Naturals

CONSTANTS MaxLoss,            \* 活体至多丢几次（给活性一个界）
          BadScanOnlyActive,  \* 改坏：扫描只接「这一轮还在跑」的
          BadDropOnDenied,    \* 改坏：接收维护遇到拒绝就丢下这个执行
          BadTakeoverAttempts \* 改坏：终态之后的接手也新增 attempt

VARIABLES run,      \* Session 的一轮："active"、"terminal"
          exec,     \* 执行记录："running"、"cancelling"（有取消、没收尾）、"observing"（已收尾、欠观察）、"settled"
          live,     \* 有没有活着的驱动
          recv,     \* 一份交给保管的调用结果："none"、"owed"（提交结果不知道）、"dropped"、"done"
          attempts, \* 这一轮的 attempt 数
          afterEnd, \* Run 成为终态之后新增的 attempt 数
          losses

vars == <<run, exec, live, recv, attempts, afterEnd, losses>>

Init ==
  /\ run = "active" /\ exec = "running" /\ live = TRUE
  /\ recv \in {"none", "owed"}
  /\ attempts = 1 /\ afterEnd = 0 /\ losses = 0

\* 驱动（活体）做的事
Finish  == /\ live /\ exec = "running" /\ exec' = "observing" /\ run' = "terminal"
           /\ UNCHANGED <<live, recv, attempts, afterEnd, losses>>
Observe == /\ live /\ exec = "observing" /\ recv \in {"none", "done"} /\ exec' = "settled"
           /\ UNCHANGED <<run, live, recv, attempts, afterEnd, losses>>
CancelClose == /\ live /\ exec = "cancelling" /\ recv \in {"none", "done"} /\ exec' = "settled"
               /\ UNCHANGED <<run, live, recv, attempts, afterEnd, losses>>

\* 人或派发方取消：Run 的取消终态在取消生效时成立
Cancel == /\ run = "active" /\ exec = "running" /\ exec' = "cancelling" /\ run' = "terminal"
          /\ UNCHANGED <<live, recv, attempts, afterEnd, losses>>

\* 活体丢了：进程退出、换代，或驱动误把一句「已终结」当成结束而退出
Lose == /\ live /\ losses < MaxLoss /\ exec # "settled"
        /\ live' = FALSE /\ losses' = losses + 1
        /\ UNCHANGED <<run, exec, recv, attempts, afterEnd>>

\* 接手：持久的待办理由决定扫描认不认它
Due == \/ run = "active"
       \/ (~BadScanOnlyActive /\ exec # "settled")
Takeover ==
  /\ ~live /\ Due
  /\ live' = TRUE
  /\ IF run = "active" THEN attempts' = attempts + 1 /\ UNCHANGED afterEnd
     ELSE IF BadTakeoverAttempts THEN attempts' = attempts + 1 /\ afterEnd' = afterEnd + 1
     ELSE UNCHANGED <<attempts, afterEnd>>
  /\ UNCHANGED <<run, exec, recv, losses>>

\* 结果接收的维护
Receive == /\ recv = "owed" /\ recv' = "done"
           /\ UNCHANGED <<run, exec, live, attempts, afterEnd, losses>>
Denied  == /\ recv = "owed" /\ exec # "settled"
           /\ recv' = IF BadDropOnDenied THEN "dropped" ELSE "owed"
           /\ UNCHANGED <<run, exec, live, attempts, afterEnd, losses>>

Next == Finish \/ Observe \/ CancelClose \/ Cancel \/ Lose \/ Takeover \/ Receive \/ Denied
Spec == Init /\ [][Next]_vars
        /\ WF_vars(Finish) /\ WF_vars(Observe) /\ WF_vars(CancelClose)
        /\ WF_vars(Takeover) /\ SF_vars(Receive)

\* ---------------- 性质 ----------------
TypeOK ==
  /\ run \in {"active", "terminal"}
  /\ exec \in {"running", "cancelling", "observing", "settled"}
  /\ recv \in {"none", "owed", "dropped", "done"}
\* 开着的事实终究收场
EventuallySettled == <>(exec = "settled")
\* Run 成为终态之后不新增 attempt（Session 的规则，接手不许破它）
NoAttemptAfterTerminal == afterEnd = 0
\* 结清的前提：欠着的结果收进来了
SettledMeansReceived == exec = "settled" => recv \in {"none", "done"}
\* 没结清就一定有人能接：要么有活体，要么待办理由成立
NeverAbandoned == exec # "settled" => (live \/ Due)

\* 见证
NeverCancelledThenLost == ~(exec = "cancelling" /\ ~live)
NeverObservingThenLost == ~(exec = "observing" /\ ~live)
NeverSettled == exec # "settled"
=============================================================================
