----------------------------- MODULE RefusedRuns -----------------------------
(***************************************************************************)
(* 一次调用的一段要跑之前被问到的各方怎样答，这次调用怎样收场。              *)
(*                                                                         *)
(* segment   first（首次启动）或 resume（等到答复之后的恢复段）              *)
(* phase     ready -> starting -> running -> suspended -> starting ...      *)
(*           -> settled；ready 与答复已到的 suspended 都还没写启动意图，      *)
(*           starting 是意图写了、受理没有。                                 *)
(* holds     这一段要跑所靠的东西还在：环境给得出，资格在，它要的那条命令    *)
(*           还像受理时那样供着。没了就不再回来                              *)
(* clear     被问的一方（环境、启动守卫、启动的权威）现在说得准              *)
(* differs   说不准时，手边那份看上去和受理时的不一样：来源重启后还没列过，   *)
(*           或者它要读的一样东西一时读不出                                  *)
(*           说得准与说不准来回变：说不准之后可以又说得准，反过来也一样      *)
(* Says      于是被问的一方现在怎样答：yes；no（确定拒绝）；none（答不出）；  *)
(*           differs（看上去不一样，说不准是不是真换了）                     *)
(* taken     启动的权威受理了这一段，账本还不知道                           *)
(* ran       已经受理过几段                                                 *)
(*                                                                         *)
(* 环境、守卫与权威合成一个 Says：它们拒绝时走同一条规则。名额一时不够算     *)
(* none。等待没被答复时什么也不问。首次启动按受理时的入口判，看上去不一样    *)
(* 就算拒绝：一段也没跑过，重来一次不丢东西。等过的只认确定的拒绝。          *)
(*                                                                         *)
(* Bad 打开一处故意的缺陷，用来确认不变式确实管得住：                         *)
(*   "refusedWaits"  恢复段被确定拒绝时保持暂停，过会儿再问（旧行为）        *)
(*   "asUnstarted"   恢复段被拒时按从未启动收场（旧行为）                    *)
(*   "noneEnds"      答不出也当成拒绝                                       *)
(*   "differsEnds"   等过的看上去不一样就当成换了（旧行为）                  *)
(*   "blindRefusal"  恢复段被拒时不问权威受理了没有就收场                   *)
(*   "answerDropped" 结局里不说答复没用上                                   *)
(*   "stopForgotten" 已受理的停止不算数，以拒绝收场                          *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT Bad

VARIABLES phase, segment, holds, clear, differs, taken, ran, answered, stopping, terminal, effect, told
vars == <<phase, segment, holds, clear, differs, taken, ran, answered, stopping, terminal, effect, told>>

asked == <<holds, clear, differs>>

Says ==
  IF clear THEN (IF holds THEN "yes" ELSE "no")
           ELSE (IF differs THEN "differs" ELSE "none")

TypeOK ==
  /\ phase \in {"ready", "starting", "running", "suspended", "settled"}
  /\ segment \in {"first", "resume"}
  /\ asked \in BOOLEAN \X BOOLEAN \X BOOLEAN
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
  /\ holds \in BOOLEAN
  /\ clear \in BOOLEAN
  /\ differs \in BOOLEAN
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
  /\ UNCHANGED <<segment, asked, taken, ran, answered, stopping>>

\* 被问的一方换了答法。重启、换版、撤资格、来源掉线又回来都落在这里。
Change ==
  /\ phase # "settled"
  /\ holds' \in {h \in BOOLEAN : h => holds}
  /\ clear' \in BOOLEAN
  /\ differs' \in BOOLEAN
  /\ UNCHANGED <<phase, segment, taken, ran, answered, stopping, terminal, effect, told>>

WantsToRun == phase = "ready" \/ (phase = "suspended" /\ answered)

\* 记下启动意图。停止生效的暂停调用不恢复。
Intend ==
  /\ WantsToRun
  /\ ~(phase = "suspended" /\ stopping)
  /\ Says = "yes"
  /\ phase' = "starting"
  /\ UNCHANGED <<segment, asked, taken, ran, answered, stopping, terminal, effect, told>>

\* 权威受理：启动的线性化点。收场之后的受理只在 blindRefusal 下才可能跑出来。
Accept ==
  /\ phase = "starting"
  /\ ~taken
  /\ Says = "yes"
  /\ taken' = TRUE
  /\ ran' = ran + 1
  /\ UNCHANGED <<phase, segment, asked, answered, stopping, terminal, effect, told>>

LearnStarted ==
  /\ phase = "starting"
  /\ taken
  /\ phase' = "running"
  /\ taken' = FALSE
  /\ UNCHANGED <<segment, asked, ran, answered, stopping, terminal, effect, told>>

Refused ==
  \/ Says = "no"
  \/ Says = "differs" /\ (segment = "first" \/ Bad = "differsEnds")
  \/ Says = "none" /\ Bad = "noneEnds"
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
  /\ UNCHANGED <<asked, taken, ran, answered, stopping, terminal, effect, told>>

Reply ==
  /\ phase = "suspended"
  /\ ~answered
  /\ answered' = TRUE
  /\ UNCHANGED <<phase, segment, asked, taken, ran, stopping, terminal, effect, told>>

Finish == phase = "running" /\ Settle("completed", "reported", FALSE)

Stop ==
  /\ phase \in {"starting", "running", "suspended"}
  /\ stopping' = TRUE
  /\ UNCHANGED <<phase, segment, asked, taken, ran, answered, terminal, effect, told>>

HonourStop ==
  /\ phase = "suspended"
  /\ stopping
  /\ Settle("stopped", "unknown", FALSE)

Next ==
  \/ Change
  \/ Intend \/ Accept \/ LearnStarted
  \/ RefuseFirst \/ RefuseResume
  \/ Suspend \/ Reply \/ Finish
  \/ Stop \/ HonourStop

Spec ==
  /\ Init
  /\ [][Next]_vars
  \* 一段要跑而跑不了时过会儿再问：总有一次问在说得准的时候。
  /\ SF_vars(RefuseFirst)
  /\ SF_vars(RefuseResume)
  /\ SF_vars(Intend)
  /\ SF_vars(Accept)
  /\ WF_vars(LearnStarted)
  /\ WF_vars(HonourStop)

(* 说「没有跑过」的，真的一段也没被受理过 *)
NothingRanIsTrue == (terminal = "unstarted" \/ effect = "nothing") => ran = 0

(* 等过的只在它要的东西真没了时以拒绝收场：说不准的照旧等 *)
OnlyTrueRefusalEnds == terminal = "refused" => ~holds

(* 首次启动答不出时也不收场 *)
NoAnswerEndsNothing == terminal \in {"unstarted", "refused"} => Says # "none"

(* 以拒绝收场的那一段没有被受理：受理了的照运行走到自己的结局 *)
RefusedWasNotTaken == phase = "settled" => ~taken

(* 答复到了而没用上，结局里说出来 *)
UnusedAnswerIsTold == terminal = "refused" => (answered /\ told)

(* 已受理的停止算数 *)
StopEndsByName == (phase = "settled" /\ stopping) => terminal \in {"stopped", "completed"}

WaitsToRun == WantsToRun \/ phase = "starting"

(* 真没了的不无限等：只要总还有说得准的时候，要跑而跑不了的调用一定收场，或者那一段其实已经跑了 *)
RefusalEnds ==
  []<>clear => ((~holds /\ WaitsToRun) ~> phase \in {"settled", "running"})

(* 说不准不把调用困住：要的东西一直在，只要总还有说得准的时候，等到答复的调用一定接着跑，停止了的除外 *)
UnclearGoesOn ==
  ([]<>clear /\ []holds) => ((phase = "suspended" /\ answered) ~> phase \in {"settled", "running"})
=============================================================================
