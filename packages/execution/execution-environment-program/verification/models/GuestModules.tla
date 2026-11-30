---------------------------- MODULE GuestModules ----------------------------
(***************************************************************************)
(* guest-modules 的执行域：一个租户一个工作线程，调用经桥进入，到截止设中 *)
(* 断，中断不响应就终止整个线程；线程退出由域外的监督者记到；空闲收回；进 *)
(* 程停。每次调用带一个这一次的宿主口，落定时关上；已经借出去的一次口的调 *)
(* 用由出借的领域收口，结果只交回还在跑的调用。                            *)
(*                                                                         *)
(* 要回答的问题：一次受理的调用会不会落定两次或永远不落定；落定之后口还开 *)
(* 着没有；一个租户的终止会不会落定别的租户的调用；线程还没真的退出时会不 *)
(* 会已经报了终止、让同一个租户起了第二条线程；晚到的口调用结果会不会交回 *)
(* 已经落定的调用。                                                        *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Tenants,          \* 租户
  Calls,            \* 调用
  TenantOf,         \* TenantOf[c]：这次调用属于哪个租户
  KillScope,        \* "tenant"：线程退出只落定这个租户的调用；"process"：落定所有在跑的
  ReportRule,       \* "on-exit"：线程真的退出才回到「无」；"on-decide"：一决定终止就回到「无」
  PortRule,         \* "close"：落定时关口；"keep"：不关
  LateRule,         \* "drop"：落定之后到的答复丢弃；"overwrite"：改写结局
  DeliverRule,      \* "live-only"：借出的口调用结果只交回还在跑的调用；"always"
  KillUnresponsive  \* TRUE：中断不响应就终止线程；FALSE：一直等

VARIABLES
  cs,      \* cs[c]："idle" | "running" | "interrupting" | "settled"（代码的 CallState）
  adm,     \* adm[c]：受理了没有；受理了而 idle 是排着
  end,     \* end[c]：结局（代码的 CallEnd），"none" 是还没落定
  writes,  \* writes[c]：结局被写了几次
  port,    \* port[c]："unopened" | "open" | "closed"
  lent,    \* lent[c]："none" | "out" | "in" | "dropped"：借出去的一次口的调用
  lateHit, \* 有借出的结果交回了已经落定的调用
  killer,  \* killer[c]：落定「terminated」时是哪个租户的线程退出，"none" 是没有
  th,      \* th[t]："none" | "starting" | "serving" | "terminating"（代码的 ThreadState）
  dying,   \* dying[t]：已经不算这个租户的、还没真的退出的线程数
  fails,   \* fails[t]：起不来的次数（有界）
  crashes, \* crashes[t]：没被要求就退出的次数（有界）
  stopped  \* 进程在停

vars == <<cs, adm, end, writes, port, lent, lateHit, killer, th, dying, fails, crashes, stopped>>

CallsOf(t) == {c \in Calls : TenantOf[c] = t}
Live(c) == cs[c] \in {"running", "interrupting"}
Queued(c) == adm[c] /\ cs[c] = "idle"
Threads(t) == (IF th[t] # "none" THEN 1 ELSE 0) + dying[t]
Victims(t) == IF KillScope = "tenant" THEN {c \in CallsOf(t) : Live(c)} ELSE {c \in Calls : Live(c)}

\* 一组调用各自落定成给定的结局；k 是让它落定的线程属于哪个租户
SettleAll(E, k) ==
  /\ cs' = [c \in Calls |-> IF c \in DOMAIN E THEN "settled" ELSE cs[c]]
  /\ end' = [c \in Calls |-> IF c \in DOMAIN E THEN E[c] ELSE end[c]]
  /\ writes' = [c \in Calls |-> IF c \in DOMAIN E THEN writes[c] + 1 ELSE writes[c]]
  /\ port' = [c \in Calls |-> IF c \in DOMAIN E /\ PortRule = "close" THEN "closed" ELSE port[c]]
  /\ killer' = [c \in Calls |-> IF c \in DOMAIN E /\ E[c] = "terminated" THEN k ELSE killer[c]]
Same(S, e) == [c \in S |-> e]
Run(S) ==
  /\ cs' = [c \in Calls |-> IF c \in S THEN "running" ELSE cs[c]]
  /\ port' = [c \in Calls |-> IF c \in S THEN "open" ELSE port[c]]

Init ==
  /\ cs = [c \in Calls |-> "idle"]
  /\ adm = [c \in Calls |-> FALSE]
  /\ end = [c \in Calls |-> "none"]
  /\ writes = [c \in Calls |-> 0]
  /\ port = [c \in Calls |-> "unopened"]
  /\ lent = [c \in Calls |-> "none"]
  /\ lateHit = FALSE
  /\ killer = [c \in Calls |-> "none"]
  /\ th = [t \in Tenants |-> "none"]
  /\ dying = [t \in Tenants |-> 0]
  /\ fails = [t \in Tenants |-> 0]
  /\ crashes = [t \in Tenants |-> 0]
  /\ stopped = FALSE

\* 受理：线程在服务就交给那一份；没有线程就起一条，调用排着；起着或终止中也排着
Accept(c) ==
  /\ ~adm[c] /\ ~stopped
  /\ adm' = [adm EXCEPT ![c] = TRUE]
  /\ LET t == TenantOf[c] IN
       IF th[t] = "serving"
         THEN Run({c}) /\ UNCHANGED th
         ELSE /\ th' = IF th[t] = "none" THEN [th EXCEPT ![t] = "starting"] ELSE th
              /\ UNCHANGED <<cs, port>>
  /\ UNCHANGED <<end, writes, lent, lateHit, killer, dying, fails, crashes, stopped>>

Started(t) ==
  /\ th[t] = "starting"
  /\ th' = [th EXCEPT ![t] = "serving"]
  /\ Run({c \in CallsOf(t) : Queued(c)})
  /\ UNCHANGED <<adm, end, writes, lent, lateHit, killer, dying, fails, crashes, stopped>>

FailedToStart(t) ==
  /\ th[t] = "starting" /\ fails[t] < 1
  /\ th' = [th EXCEPT ![t] = "none"]
  /\ fails' = [fails EXCEPT ![t] = @ + 1]
  /\ SettleAll(Same({c \in CallsOf(t) : Queued(c)}, "unavailable"), "none")
  /\ UNCHANGED <<adm, lent, lateHit, dying, crashes, stopped>>

Answered(c) ==
  \/ /\ Live(c)
     /\ SettleAll(Same({c}, "answered"), "none")
     /\ UNCHANGED <<adm, lent, lateHit, th, dying, fails, crashes, stopped>>
  \/ /\ LateRule = "overwrite" /\ cs[c] = "settled" /\ end[c] # "answered" /\ writes[c] < 2
     /\ end' = [end EXCEPT ![c] = "answered"]
     /\ writes' = [writes EXCEPT ![c] = @ + 1]
     /\ UNCHANGED <<cs, adm, port, lent, lateHit, killer, th, dying, fails, crashes, stopped>>

Threw(c) ==
  /\ Live(c)
  /\ SettleAll(Same({c}, IF cs[c] = "running" THEN "threw" ELSE "timed-out"), "none")
  /\ UNCHANGED <<adm, lent, lateHit, th, dying, fails, crashes, stopped>>

Deadline(c) ==
  /\ cs[c] = "running"
  /\ cs' = [cs EXCEPT ![c] = "interrupting"]
  /\ UNCHANGED <<adm, end, writes, port, lent, lateHit, killer, th, dying, fails, crashes, stopped>>

\* 中断不响应：这一次落定「到时限」，终止这个租户的线程
Unresponsive(c) ==
  LET t == TenantOf[c] IN
  /\ KillUnresponsive /\ cs[c] = "interrupting" /\ th[t] = "serving"
  /\ IF ReportRule = "on-exit"
       THEN /\ th' = [th EXCEPT ![t] = "terminating"]
            /\ SettleAll(Same({c}, "timed-out"), "none")
            /\ UNCHANGED dying
       ELSE /\ th' = [th EXCEPT ![t] = "none"]
            /\ dying' = [dying EXCEPT ![t] = @ + 1]
            /\ SettleAll([x \in {c} \cup Victims(t) |-> IF x = c THEN "timed-out" ELSE "terminated"], t)
  /\ UNCHANGED <<adm, lent, lateHit, fails, crashes, stopped>>

\* 监督者记到终止中的线程真的退出：在跑的落定「terminated」；有排着的就再起一条
ExitedTerminating(t) ==
  /\ th[t] = "terminating"
  /\ th' = [th EXCEPT ![t] = IF \E c \in CallsOf(t) : Queued(c) THEN "starting" ELSE "none"]
  /\ SettleAll(Same(Victims(t), "terminated"), t)
  /\ UNCHANGED <<adm, lent, lateHit, dying, fails, crashes, stopped>>

\* 线程没被要求就退出（崩溃），有界
Crashed(t) ==
  /\ th[t] \in {"starting", "serving"} /\ crashes[t] < 1
  /\ th' = [th EXCEPT ![t] = "none"]
  /\ crashes' = [crashes EXCEPT ![t] = @ + 1]
  /\ IF th[t] = "starting"
       THEN SettleAll(Same({c \in CallsOf(t) : Queued(c)}, "unavailable"), "none")
       ELSE SettleAll(Same(Victims(t), "terminated"), t)
  /\ UNCHANGED <<adm, lent, lateHit, dying, fails, stopped>>

\* 已经不算这个租户的线程真的退出
DyingExited(t) ==
  /\ dying[t] > 0
  /\ dying' = [dying EXCEPT ![t] = @ - 1]
  /\ UNCHANGED <<cs, adm, end, writes, port, lent, lateHit, killer, th, fails, crashes, stopped>>

IdleExpired(t) ==
  /\ th[t] = "serving"
  /\ \A c \in CallsOf(t) : ~Live(c) /\ ~Queued(c)
  /\ th' = [th EXCEPT ![t] = "terminating"]
  /\ UNCHANGED <<cs, adm, end, writes, port, lent, lateHit, killer, dying, fails, crashes, stopped>>

ProcessStopped ==
  /\ ~stopped
  /\ stopped' = TRUE
  /\ th' = [t \in Tenants |-> IF th[t] \in {"starting", "serving"} THEN "terminating" ELSE th[t]]
  /\ UNCHANGED <<cs, adm, end, writes, port, lent, lateHit, killer, dying, fails, crashes>>

\* 客人经这一次的宿主口调宿主：口开着才借得出去
Lend(c) ==
  /\ Live(c) /\ port[c] = "open" /\ lent[c] = "none"
  /\ lent' = [lent EXCEPT ![c] = "out"]
  /\ UNCHANGED <<cs, adm, end, writes, port, lateHit, killer, th, dying, fails, crashes, stopped>>

\* 出借的领域收口，结果回来
Returned(c) ==
  /\ lent[c] = "out"
  /\ IF Live(c)
       THEN lent' = [lent EXCEPT ![c] = "in"] /\ UNCHANGED lateHit
       ELSE IF DeliverRule = "always"
              THEN lent' = [lent EXCEPT ![c] = "in"] /\ lateHit' = TRUE
              ELSE lent' = [lent EXCEPT ![c] = "dropped"] /\ UNCHANGED lateHit
  /\ UNCHANGED <<cs, adm, end, writes, port, killer, th, dying, fails, crashes, stopped>>

Next ==
  \/ ProcessStopped
  \/ \E c \in Calls : Accept(c) \/ Answered(c) \/ Threw(c) \/ Deadline(c) \/ Unresponsive(c) \/ Lend(c) \/ Returned(c)
  \/ \E t \in Tenants : Started(t) \/ FailedToStart(t) \/ ExitedTerminating(t) \/ Crashed(t) \/ DyingExited(t) \/ IdleExpired(t)

\* 客人答不答、何时受理、空闲、崩溃、进程停都不保证发生；截止、终止、线程退出与口的收口保证会来
Fair ==
  /\ \A c \in Calls : WF_vars(Deadline(c)) /\ WF_vars(Unresponsive(c)) /\ WF_vars(Returned(c))
  /\ \A t \in Tenants : WF_vars(Started(t)) /\ WF_vars(ExitedTerminating(t)) /\ WF_vars(DyingExited(t))

Spec == Init /\ [][Next]_vars /\ Fair

TypeOK ==
  /\ cs \in [Calls -> {"idle", "running", "interrupting", "settled"}]
  /\ end \in [Calls -> {"none", "answered", "threw", "timed-out", "terminated", "unavailable"}]
  /\ port \in [Calls -> {"unopened", "open", "closed"}]
  /\ th \in [Tenants -> {"none", "starting", "serving", "terminating"}]

\* 每次受理的调用至多落定一次（活性 Settles 给「至少一次」）
SettleOnce == \A c \in Calls : writes[c] <= 1
\* 落定之后这一次的宿主口不再开着
PortClosed == \A c \in Calls : cs[c] = "settled" => port[c] # "open"
\* 一个租户的线程终止只落定这个租户的调用
Isolation == \A c \in Calls : end[c] = "terminated" => killer[c] = TenantOf[c]
\* 一个租户至多一条活着的线程：终止只在线程真的退出之后报
OneThread == \A t \in Tenants : Threads(t) <= 1
\* 借出的口调用结果不交回已经落定的调用
NoLateDelivery == ~lateHit
\* 每次受理的调用终会落定
Settles == \A c \in Calls : adm[c] ~> (cs[c] = "settled")
=============================================================================
