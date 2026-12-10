---------------------------- MODULE OpenFactsClose ----------------------------
(* 活体丢了之后，谁把开着的事实收场。
   一次 execution 的执行记录是耐久的；推进它的驱动是进程里的活体，会丢。
   Session 的一轮（Run）与执行记录各有自己的终结：
     - 取消生效时，Run 立刻成为终态，执行记录还要驱动做取消收束才结清。
     - 收尾写下时，Run 成为终态，执行记录还欠一次「收尾之后」的观察才结清。
     - 接续被 Agent 确定拒绝时，Run 被有界收束为失败，执行记录原样开着，既没有取消也没有收尾。
   规则一：执行记录没结清本身就是一条持久的待办理由，恢复扫描照它接手；接手不新增 attempt，只做收口。
   规则二：放弃。Agent 不经引擎把一条记录结束，只在这一轮已有终态之后：
     - 记录原样开着（没有取消、没有收尾）：只做收口的接手问到它，这句问话就是协调者在说这一轮已经结束，直接放弃。
     - 记录在收口（有取消或已收尾）而引擎收不动（同一步停到上限）：放弃。
   同形的另一处：交给保管的调用结果，接收的提交结果不知道时，维护答了拒绝也不把它丢下。
   Bad* 开关各破坏一条规则，用来证明对应的性质真的会变红。 *)
EXTENDS Naturals

CONSTANTS MaxLoss,            \* 活体至多丢几次（给活性一个界）
          Limit,              \* 同一步停下几次算推不动
          Ables,              \* 引擎推不推得动这条记录："both"、"advance-only"（往前推得动、收口推不动）、"close-only"、"neither" 的子集
          BadScanOnlyActive,  \* 改坏：扫描只接「这一轮还在跑」的
          BadDropOnDenied,    \* 改坏：接收维护遇到拒绝就丢下这个执行
          BadTakeoverAttempts,\* 改坏：终态之后的接手也新增 attempt
          BadOpenIgnored,     \* 改坏（改之前的做法）：一轮已终态而记录原样开着时，接手什么都不做
          BadNoAbandon,       \* 改坏：收口收不动的记录没有人放弃
          BadAbandonActive    \* 改坏：这一轮还在跑就放弃

VARIABLES run,      \* Session 的一轮："active"、"terminal"
          exec,     \* 执行记录："running"、"cancelling"（有取消、没收尾）、"observing"（已收尾、欠观察）、"settled"
          live,     \* 有没有活着的驱动
          able,     \* 引擎推不推得动这条记录（一条记录一生不变）
          halts,    \* 宿主记的往前推时停下的次数（封顶 Limit）
          chalts,   \* 宿主记的收口时停下的次数（封顶 Limit）
          abandoned,\* 这条记录怎样被放弃的："no"、"open"（原样开着时）、"stuck"（收口收不动时）
          recv,     \* 一份交给保管的调用结果："none"、"owed"（提交结果不知道）、"dropped"、"done"
          attempts, \* 这一轮的 attempt 数
          afterEnd, \* Run 成为终态之后新增的 attempt 数
          losses

vars == <<run, exec, live, able, halts, chalts, abandoned, recv, attempts, afterEnd, losses>>
Adv == able \in {"both", "advance-only"}
Cls == able \in {"both", "close-only"}
Advancing == run = "active" /\ exec = "running"

Init ==
  /\ run = "active" /\ exec = "running" /\ live = TRUE
  /\ able \in Ables /\ halts = 0 /\ chalts = 0 /\ abandoned = "no"
  /\ recv \in {"none", "owed"}
  /\ attempts = 1 /\ afterEnd = 0 /\ losses = 0

\* 驱动（活体）做的事，都要引擎推得动
Finish  == /\ live /\ Adv /\ exec = "running" /\ run = "active" /\ exec' = "observing" /\ run' = "terminal"
           /\ UNCHANGED <<live, able, halts, chalts, abandoned, recv, attempts, afterEnd, losses>>
Observe == /\ live /\ Cls /\ exec = "observing" /\ recv \in {"none", "done"} /\ exec' = "settled"
           /\ UNCHANGED <<run, live, able, halts, chalts, abandoned, recv, attempts, afterEnd, losses>>
CancelClose == /\ live /\ Cls /\ exec = "cancelling" /\ recv \in {"none", "done"} /\ exec' = "settled"
               /\ UNCHANGED <<run, live, able, halts, chalts, abandoned, recv, attempts, afterEnd, losses>>

\* 引擎推不动：驱动在同一步停下，宿主记一次
Bump(n) == IF n < Limit THEN n + 1 ELSE n
Halt == /\ live /\ exec # "settled"
        /\ \/ Advancing /\ ~Adv /\ halts' = Bump(halts) /\ UNCHANGED chalts
           \/ ~Advancing /\ ~Cls /\ chalts' = Bump(chalts) /\ UNCHANGED halts
        /\ live' = FALSE
        /\ UNCHANGED <<run, exec, able, abandoned, recv, attempts, afterEnd, losses>>

\* 人或派发方取消：Run 的取消终态在取消生效时成立
Cancel == /\ run = "active" /\ exec = "running" /\ exec' = "cancelling" /\ run' = "terminal"
          /\ UNCHANGED <<live, able, halts, chalts, abandoned, recv, attempts, afterEnd, losses>>

\* 活体丢了：进程退出、换代。宿主的停下次数只记在进程里，一起丢
Lose == /\ live /\ losses < MaxLoss /\ exec # "settled"
        /\ live' = FALSE /\ losses' = losses + 1 /\ halts' = 0 /\ chalts' = 0
        /\ UNCHANGED <<run, exec, able, abandoned, recv, attempts, afterEnd>>

\* 接手：持久的待办理由决定扫描认不认它
Due == \/ run = "active"
       \/ (~BadScanOnlyActive /\ exec # "settled")
Stuck == halts >= Limit
CloseStuck == chalts >= Limit
\* 这一轮在跑：接续。宿主数到上限就拒绝，协调者把这一轮有界收束为失败，记录原样开着
Takeover ==
  /\ ~live /\ Due /\ run = "active" /\ ~Stuck
  /\ live' = TRUE /\ attempts' = attempts + 1
  /\ UNCHANGED <<run, exec, able, halts, chalts, abandoned, recv, afterEnd, losses>>
Bound ==
  /\ ~live /\ run = "active" /\ Stuck
  /\ run' = "terminal"
  /\ UNCHANGED <<exec, live, able, halts, chalts, abandoned, recv, attempts, afterEnd, losses>>
\* 这一轮已有终态、记录在收口：只做收口的接手
CloseOnly ==
  /\ ~live /\ Due /\ run = "terminal" /\ ~CloseStuck
  /\ exec \in {"cancelling", "observing"}
  /\ live' = TRUE
  /\ IF BadTakeoverAttempts THEN attempts' = attempts + 1 /\ afterEnd' = afterEnd + 1
     ELSE UNCHANGED <<attempts, afterEnd>>
  /\ UNCHANGED <<run, exec, able, halts, chalts, abandoned, recv, losses>>
\* 放弃：不经引擎把记录结束。只做收口的接手问到时做，所以也要待办理由成立
Abandon ==
  /\ ~live /\ Due /\ exec # "settled"
  /\ \/ run = "terminal" /\ exec = "running" /\ ~BadOpenIgnored /\ abandoned' = "open"
     \/ run = "terminal" /\ exec # "running" /\ CloseStuck /\ ~BadNoAbandon /\ abandoned' = "stuck"
     \/ BadAbandonActive /\ run = "active" /\ Stuck /\ abandoned' = "open"
  /\ recv \in {"none", "done"}
  /\ exec' = "settled"
  /\ UNCHANGED <<run, live, able, halts, chalts, recv, attempts, afterEnd, losses>>

\* 结果接收的维护
Receive == /\ recv = "owed" /\ recv' = "done"
           /\ UNCHANGED <<run, exec, live, able, halts, chalts, abandoned, attempts, afterEnd, losses>>
Denied  == /\ recv = "owed" /\ exec # "settled"
           /\ recv' = IF BadDropOnDenied THEN "dropped" ELSE "owed"
           /\ UNCHANGED <<run, exec, live, able, halts, chalts, abandoned, attempts, afterEnd, losses>>

Next == Finish \/ Observe \/ CancelClose \/ Halt \/ Cancel \/ Lose
        \/ Takeover \/ Bound \/ CloseOnly \/ Abandon \/ Receive \/ Denied
Spec == Init /\ [][Next]_vars
        /\ WF_vars(Finish) /\ WF_vars(Observe) /\ WF_vars(CancelClose)
        /\ WF_vars(Halt) /\ WF_vars(Takeover) /\ WF_vars(Bound) /\ WF_vars(CloseOnly)
        /\ WF_vars(Abandon) /\ SF_vars(Receive)

\* ---------------- 性质 ----------------
TypeOK ==
  /\ run \in {"active", "terminal"}
  /\ exec \in {"running", "cancelling", "observing", "settled"}
  /\ abandoned \in {"no", "open", "stuck"}
  /\ recv \in {"none", "owed", "dropped", "done"}
  /\ halts \in 0..Limit /\ chalts \in 0..Limit
\* 开着的事实终究收场
EventuallySettled == <>(exec = "settled")
\* Run 成为终态之后不新增 attempt（Session 的规则，接手不许破它）
NoAttemptAfterTerminal == afterEnd = 0
\* 结清的前提：欠着的结果收进来了
SettledMeansReceived == exec = "settled" => recv \in {"none", "done"}
\* 没结清就一定有人能接：要么有活体，要么待办理由成立
NeverAbandoned == exec # "settled" => (live \/ Due)
\* 记录结清时这一轮一定已有终态：还在跑的一轮不会被放弃
SettledMeansTerminal == exec = "settled" => run = "terminal"
\* 在收口的记录只有收不动才放弃：引擎收得动的都由引擎收
StuckOnlyUnclosable == abandoned = "stuck" => ~Cls

\* 见证
NeverCancelledThenLost == ~(exec = "cancelling" /\ ~live)
NeverObservingThenLost == ~(exec = "observing" /\ ~live)
NeverSettled == exec # "settled"
NeverBoundedOpen == ~(run = "terminal" /\ exec = "running")
NeverAbandonedOpen == abandoned # "open"
NeverAbandonedStuck == abandoned # "stuck"
=============================================================================
