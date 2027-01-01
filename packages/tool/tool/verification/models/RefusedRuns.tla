----------------------------- MODULE RefusedRuns -----------------------------
(***************************************************************************)
(* 一次调用的一段要跑之前被问到的各方怎样答，这次调用怎样收场。              *)
(*                                                                         *)
(* segment   first（首次启动）或 resume（等到答复之后的恢复段）              *)
(* phase     ready -> starting -> running -> suspended -> starting ...      *)
(*           -> settled；ready 与答复已到的 suspended 都还没写启动意图，      *)
(*           starting 是意图写了、受理没有。                                 *)
(* says      被问的一方（环境、启动守卫、启动的权威）现在怎样答：            *)
(*           yes；none（答不出：不可用、提交未知）；no（确定拒绝，不再变）    *)
(* taken     启动的权威受理了这一段，账本还不知道                           *)
(* ran       已经受理过几段                                                 *)
(*                                                                         *)
(* 环境、守卫与权威合成一个 says：它们拒绝时走同一条规则。名额一时不够算     *)
(* none。等待没被答复时什么也不问。                                         *)
(*                                                                         *)
(* Bad 打开一处故意的缺陷，用来确认不变式确实管得住：                         *)
(*   "refusedWaits"  恢复段被确定拒绝时保持暂停，过会儿再问（旧行为）        *)
(*   "asUnstarted"   恢复段被拒时按从未启动收场（旧行为）                    *)
(*   "noneEnds"      答不出也当成拒绝                                       *)
(*   "blindRefusal"  恢复段被拒时不问权威受理了没有就收场                   *)
(*   "answerDropped" 结局里不说答复没用上                                   *)
(*   "stopForgotten" 已受理的停止不算数，以拒绝收场                          *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT Bad

VARIABLES phase, segment, says, taken, ran, answered, stopping, terminal, effect, told
vars == <<phase, segment, says, taken, ran, answered, stopping, terminal, effect, told>>

TypeOK ==
  /\ phase \in {"ready", "starting", "running", "suspended", "settled"}
  /\ segment \in {"first", "resume"}
  /\ says \in {"yes", "none", "no"}
  /\ taken \in BOOLEAN
  /\ ran \in 0..2
  /\ answered \in BOOLEAN
  /\ stopping \in BOOLEAN
  /\ terminal \in {"none", "completed", "unstarted", "refused", "stopped"}
  /\ effect \in {"none", "nothing", "unknown", "reported"}
  /\ told \in BOOLEAN

Init ==
  /\ phase = "ready"
  /\ segment = "first"
  /\ says \in {"yes", "none", "no"}
  /\ taken = FALSE
  /\ ran = 0
  /\ answered = FALSE
  /\ stopping = FALSE
  /\ terminal = "none"
  /\ effect = "none"
  /\ told = FALSE

Settle(how, what, says_unused) ==
  /\ phase' = "settled"
  /\ terminal' = how
  /\ effect' = what
  /\ told' = says_unused
  /\ UNCHANGED <<segment, says, taken, ran, answered, stopping>>

\* 被问的一方换了答法；确定拒绝之后不再变。重启、换版、撤资格都落在这里。
Change(a) ==
  /\ phase # "settled"
  /\ says # "no"
  /\ says' = a
  /\ UNCHANGED <<phase, segment, taken, ran, answered, stopping, terminal, effect, told>>

WantsToRun == phase = "ready" \/ (phase = "suspended" /\ answered)

\* 记下启动意图。停止生效的暂停调用不恢复。
Intend ==
  /\ WantsToRun
  /\ ~(phase = "suspended" /\ stopping)
  /\ says = "yes"
  /\ phase' = "starting"
  /\ UNCHANGED <<segment, says, taken, ran, answered, stopping, terminal, effect, told>>

\* 权威受理：启动的线性化点。收场之后的受理只在 blindRefusal 下才可能跑出来。
Accept ==
  /\ phase = "starting"
  /\ ~taken
  /\ says = "yes"
  /\ taken' = TRUE
  /\ ran' = ran + 1
  /\ UNCHANGED <<phase, segment, says, answered, stopping, terminal, effect, told>>

LearnStarted ==
  /\ phase = "starting"
  /\ taken
  /\ phase' = "running"
  /\ taken' = FALSE
  /\ UNCHANGED <<segment, says, ran, answered, stopping, terminal, effect, told>>

Refused == says = "no" \/ (Bad = "noneEnds" /\ says = "none")
Excluded == ~taken \/ (Bad = "blindRefusal" /\ segment = "resume")

\* 首次启动被确定拒绝：没有跑过，按从未启动收场。
RefuseFirst ==
  /\ segment = "first"
  /\ phase \in {"ready", "starting"}
  /\ Refused
  /\ Excluded
  /\ Settle(IF stopping THEN "stopped" ELSE "unstarted", "nothing", FALSE)

\* 恢复段被确定拒绝：前面的段跑过，效果未知；答复到了而没用上，结局里说出来。
RefuseResume ==
  /\ segment = "resume"
  /\ (phase = "suspended" /\ answered) \/ phase = "starting"
  /\ Refused
  /\ Excluded
  /\ Bad # "refusedWaits"
  /\ IF stopping /\ Bad # "stopForgotten"
       THEN Settle("stopped", "unknown", FALSE)
       ELSE IF Bad = "asUnstarted"
         THEN Settle("unstarted", "nothing", TRUE)
         ELSE Settle("refused", "unknown", Bad # "answerDropped")

Suspend ==
  /\ phase = "running"
  /\ segment = "first"
  /\ phase' = "suspended"
  /\ segment' = "resume"
  /\ UNCHANGED <<says, taken, ran, answered, stopping, terminal, effect, told>>

Reply ==
  /\ phase = "suspended"
  /\ ~answered
  /\ answered' = TRUE
  /\ UNCHANGED <<phase, segment, says, taken, ran, stopping, terminal, effect, told>>

Finish == phase = "running" /\ Settle("completed", "reported", FALSE)

Stop ==
  /\ phase \in {"starting", "running", "suspended"}
  /\ stopping' = TRUE
  /\ UNCHANGED <<phase, segment, says, taken, ran, answered, terminal, effect, told>>

HonourStop ==
  /\ phase = "suspended"
  /\ stopping
  /\ Settle("stopped", "unknown", FALSE)

Next ==
  \/ \E a \in {"yes", "none", "no"} : Change(a)
  \/ Intend \/ Accept \/ LearnStarted
  \/ RefuseFirst \/ RefuseResume
  \/ Suspend \/ Reply \/ Finish
  \/ Stop \/ HonourStop

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(RefuseFirst)
  /\ WF_vars(RefuseResume)
  /\ WF_vars(LearnStarted)
  /\ WF_vars(HonourStop)

(* 说「没有跑过」的，真的一段也没被受理过 *)
NothingRanIsTrue == (terminal = "unstarted" \/ effect = "nothing") => ran = 0

(* 只有确定的拒绝才以拒绝收场：答不出的照旧等 *)
OnlyRefusalEnds == terminal \in {"unstarted", "refused"} => says = "no"

(* 以拒绝收场的那一段没有被受理：受理了的照运行走到自己的结局 *)
RefusedWasNotTaken == phase = "settled" => ~taken

(* 答复到了而没用上，结局里说出来 *)
UnusedAnswerIsTold == terminal = "refused" => (answered /\ told)

(* 已受理的停止算数 *)
StopEndsByName == (phase = "settled" /\ stopping) => terminal \in {"stopped", "completed"}

(* 确定的拒绝不无限等：要跑而跑不了的调用一定收场，或者那一段其实已经跑了 *)
RefusalEnds ==
  (says = "no" /\ (WantsToRun \/ phase = "starting")) ~> (phase \in {"settled", "running"})
=============================================================================
