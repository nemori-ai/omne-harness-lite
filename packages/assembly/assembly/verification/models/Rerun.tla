------------------------------- MODULE Rerun --------------------------------
(***************************************************************************)
(* 换一行，结论是 rerun 时的执行。                                         *)
(*                                                                         *)
(* 预演先算出会重跑的行：被换的行加上依赖闭包，到不动点；闭包里有一行声明  *)
(* restart 就拒。执行时新的一代先在旧的旁边站稳，站不稳就拒、旧的照常；站  *)
(* 稳了才换上。旧的一代排空之后撤下，它提供的键随之撤回，Cordis 同步卸下注 *)
(* 入了它的行与它们的下游；新的一代交出键，卸下的行照依赖次序重跑。全部重  *)
(* 新站稳之后比预演与实际。                                                *)
(*                                                                         *)
(* 要回答的问题：旧的会不会在新的站稳之前离开服务；有没有一行还连着已经撤  *)
(* 下的那一代；实际重跑的行是不是就是预演的那些；闭包里有 restart 时会不会 *)
(* 照样执行。                                                              *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Rows,         \* 行
  Target,       \* 被换的那一行
  Injects,      \* Injects[r]：r 注入了哪些行提供的键
  Way,          \* Way[r]："implementation" | "rerun" | "restart"
  StandFails,   \* 新的一代站不稳
  PlanRule,     \* "closure"：依赖闭包到不动点；"direct"：只算直接注入它的行
  RefuseRule,   \* "refuse"：闭包里有 restart 就拒；"ignore"：照样执行
  StandRule,    \* "stand-first"：站稳了才换上；"swap-first"：先换上再站
  CascadeRule   \* "cascade"：键撤回时同步卸下下游；"none"：下游留着

VARIABLES
  phase,    \* "idle" | "standing" | "stood" | "swapped" | "settled" | "refused"
  plan,     \* 预演的会重跑的行
  oldSt,    \* 旧的一代："serving" | "retiring" | "gone"
  newSt,    \* 新的一代："absent" | "standing" | "stood" | "failed"
  busy,     \* 旧的一代名下还有在途的调用
  up,       \* up[r]：这一行有一个活着的实例
  pub,      \* pub[r]：这一行的键此刻由哪一代交出，0 是没交出
  bound,    \* bound[r][p]：r 的这个实例起来时拿到的 p 的那一代
  actual    \* 这次实际重跑了的行

vars == <<phase, plan, oldSt, newSt, busy, up, pub, bound, actual>>

Dependents(S) == {r \in Rows : Injects[r] \cap S # {}}
Closure ==
  LET F[n \in 0..Cardinality(Rows)] ==
        IF n = 0 THEN {Target} ELSE F[n - 1] \cup Dependents(F[n - 1])
  IN F[Cardinality(Rows)]
Planned == IF PlanRule = "closure" THEN Closure ELSE {Target} \cup Dependents({Target})
Others == Rows \ {Target}

Init ==
  /\ phase = "idle"
  /\ plan = {}
  /\ oldSt = "serving"
  /\ newSt = "absent"
  /\ busy = TRUE
  /\ up = [r \in Rows |-> TRUE]
  /\ pub = [r \in Rows |-> 1]
  /\ bound = [r \in Rows |-> [p \in Injects[r] |-> 1]]
  /\ actual = {}

Plan ==
  /\ phase = "idle"
  /\ plan' = Planned
  /\ IF RefuseRule = "refuse" /\ \E r \in Planned : Way[r] = "restart"
       THEN phase' = "refused" /\ UNCHANGED newSt
       ELSE phase' = "standing" /\ newSt' = "standing"
  /\ UNCHANGED <<oldSt, busy, up, pub, bound, actual>>

Stand ==
  /\ newSt = "standing" /\ phase \in {"standing", "swapped"}
  /\ IF StandFails
       THEN /\ newSt' = "failed"
            /\ phase' = IF phase = "standing" THEN "refused" ELSE phase
       ELSE /\ newSt' = "stood"
            /\ phase' = IF phase = "standing" THEN "stood" ELSE phase
  /\ UNCHANGED <<plan, oldSt, busy, up, pub, bound, actual>>

SwapIn ==
  /\ \/ StandRule = "stand-first" /\ phase = "stood"
     \/ StandRule = "swap-first" /\ phase = "standing"
  /\ oldSt' = "retiring"
  /\ phase' = "swapped"
  /\ UNCHANGED <<plan, newSt, busy, up, pub, bound, actual>>

Finish ==
  /\ busy
  /\ busy' = FALSE
  /\ UNCHANGED <<phase, plan, oldSt, newSt, up, pub, bound, actual>>

\* 旧的一代排空撤下：它的键撤回；Cordis 在同一步里卸下注入了它的行与它们的下游。
Drained ==
  /\ oldSt = "retiring" /\ ~busy
  /\ oldSt' = "gone"
  /\ LET down == IF CascadeRule = "cascade" THEN Closure \ {Target} ELSE {}
     IN /\ up' = [r \in Rows |-> IF r = Target \/ r \in down THEN FALSE ELSE up[r]]
        /\ pub' = [r \in Rows |-> IF r = Target \/ r \in down THEN 0 ELSE pub[r]]
  /\ UNCHANGED <<phase, plan, newSt, busy, bound, actual>>

\* 新的一代交出键。
Publish ==
  /\ oldSt = "gone" /\ newSt = "stood" /\ ~up[Target]
  /\ up' = [up EXCEPT ![Target] = TRUE]
  /\ pub' = [pub EXCEPT ![Target] = 2]
  /\ actual' = actual \cup {Target}
  /\ UNCHANGED <<phase, plan, oldSt, newSt, busy, bound>>

\* 一行注入的键都交出了，它重跑成新的一个实例。
Rerun(r) ==
  /\ r \in Others /\ ~up[r]
  /\ \A p \in Injects[r] : up[p] /\ pub[p] > 0
  /\ up' = [up EXCEPT ![r] = TRUE]
  /\ pub' = [pub EXCEPT ![r] = pub[r] + 2]
  /\ bound' = [bound EXCEPT ![r] = [p \in Injects[r] |-> pub[p]]]
  /\ actual' = actual \cup {r}
  /\ UNCHANGED <<phase, plan, oldSt, newSt, busy>>

Settle ==
  /\ phase = "swapped" /\ oldSt = "gone"
  /\ \A r \in Rows : up[r]
  /\ phase' = "settled"
  /\ UNCHANGED <<plan, oldSt, newSt, busy, up, pub, bound, actual>>

Next == Plan \/ Stand \/ SwapIn \/ Finish \/ Drained \/ Publish \/ Settle \/ \E r \in Rows : Rerun(r)

Fair ==
  /\ WF_vars(Plan) /\ WF_vars(Stand) /\ WF_vars(SwapIn) /\ WF_vars(Finish)
  /\ WF_vars(Drained) /\ WF_vars(Publish) /\ WF_vars(Settle)
  /\ \A r \in Rows : WF_vars(Rerun(r))

Spec == Init /\ [][Next]_vars /\ Fair

TypeOK ==
  /\ phase \in {"idle", "standing", "stood", "swapped", "settled", "refused"}
  /\ plan \subseteq Rows /\ actual \subseteq Rows
  /\ oldSt \in {"serving", "retiring", "gone"}
  /\ newSt \in {"absent", "standing", "stood", "failed"}
  /\ up \in [Rows -> BOOLEAN]

\* 旧的一代只在新的一代站稳之后才离开服务；站不稳，旧的照常
NoGap == oldSt # "serving" => newSt = "stood"
\* 活着的行拿到的每个键都是此刻交出它的那一代：没有一行连着撤下的一代
NoStale == \A r \in Others : up[r] => \A p \in Injects[r] : up[p] /\ bound[r][p] = pub[p]
\* 换完时实际重跑的行就是预演的那些
Faithful == phase = "settled" => actual = plan
\* 闭包里有 restart 的不执行
NoRestartExecuted == phase \in {"stood", "swapped", "settled"} => \A r \in plan : Way[r] # "restart"
\* 每一次换都有结局
Ends == <>(phase \in {"settled", "refused"})
=============================================================================
