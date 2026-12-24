--------------------------- MODULE ProgramBackground ---------------------------
(***************************************************************************)
(* ProgramChildren 加上父调用自己的前后台关系。                              *)
(*                                                                         *)
(* 原模型里父调用总在前台（程序执行方不许后台）。这里放开：                   *)
(*   prel      父调用对它的消费者的关系：前台或后台；只从前台到后台。         *)
(*             初态两种都取：发起即后台与执行中转后台是同一个变量的两个初值。  *)
(*   asking[p] 位置 p 的嵌套准入在等人答卡。                                 *)
(*   cwait[p]  位置 p 的子调用暂停在等人的等待上（Ask）。                     *)
(*   host[p]   位置 p 的结论由谁给出：这一步的判断者（step），或不依附任何     *)
(*             一步的判断者（detached）。                                   *)
(*   said      发问方（程序的宿主）发问时带的关系。它只在被告知之后才从前台    *)
(*             改成后台，所以可能落后于 prel。                              *)
(*   run       发起父调用的那一步还在不在。父调用转了后台，那一轮就可以结束。  *)
(*                                                                         *)
(* 应然的三条新规则：                                                       *)
(*   R1 嵌套准入跟着父调用当前的等待者走：前台时由这一步判，可以等人；         *)
(*      后台时由不依附任何一步的判断者判，不等人。                            *)
(*   R2 名下有位置在等人时，父调用算在等待，不能转后台。                      *)
(*   R3 Run 取消（撤回前台与未受理）够不着已在后台的父调用。                  *)
(*   R4 父调用在后台时，带着「前台」发问的一方一定被告知改问，                *)
(*      发起的那一步在不在都一样。                                          *)
(* 结论仍然只在父调用域的位置表里提交一次。                                  *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Positions, Bad

VARIABLES phase, vm, accepting, fence, cause, outcome,
          pos, judged, live, child, rel, cut, starts, stopAsked,
          lateRegistration, lateStart,
          prel, closeRel, asking, cwait, host, wrongHost, verdicts, said, run
vars == <<phase, vm, accepting, fence, cause, outcome, pos, judged, live, child, rel, cut,
          starts, stopAsked, lateRegistration, lateStart,
          prel, closeRel, asking, cwait, host, wrongHost, verdicts, said, run>>
P == <<phase, vm, accepting, fence, cause, outcome>>
N == <<prel, closeRel>>
H == <<host, wrongHost, verdicts>>
K == <<said, run>>

Final == {"none", "excluded", "retained"}
Settled == \A p \in Positions : pos[p] \in Final

StartAllowed(p) == fence = "none" \/ (fence = "foreground" /\ cut[p] = "bg")
InReach(p) == fence = "all" \/ (fence = "foreground" /\ cut[p] # "bg")

Init == /\ phase = "running" /\ vm = TRUE /\ accepting = TRUE /\ fence = "none"
        /\ cause = "none" /\ outcome = "none"
        /\ pos = [p \in Positions |-> "none"]
        /\ judged = [p \in Positions |-> "none"]
        /\ live = [p \in Positions |-> FALSE]
        /\ child = [p \in Positions |-> "none"]
        /\ rel = [p \in Positions |-> "fg"]
        /\ cut = [p \in Positions |-> "none"]
        /\ starts = [p \in Positions |-> 0]
        /\ stopAsked = [p \in Positions |-> FALSE]
        /\ lateRegistration = FALSE
        /\ lateStart = [p \in Positions |-> FALSE]
        /\ prel \in {"fg", "bg"}
        /\ closeRel = "none"
        /\ asking = [p \in Positions |-> FALSE]
        /\ cwait = [p \in Positions |-> FALSE]
        /\ host = [p \in Positions |-> "none"]
        /\ wrongHost = FALSE
        /\ verdicts = [p \in Positions |-> 0]
        /\ said = prel /\ run = TRUE

Register(p) == /\ vm /\ pos[p] = "none"
               /\ accepting \/ Bad = "registerAfterClose"
               /\ pos' = [pos EXCEPT ![p] = "registered"]
               /\ lateRegistration' = (lateRegistration \/ ~accepting)
               /\ UNCHANGED <<P, judged, live, child, rel, cut, starts, stopAsked, lateStart,
                              N, asking, cwait, H, K>>

\* 准入答「要人决定」：只有这一步还在等父调用时才出卡。
AskPerson(p) == /\ pos[p] = "registered" /\ judged[p] = "none" /\ fence = "none" /\ ~asking[p]
                /\ prel = "fg" \/ Bad = "askInBackground"
                /\ asking' = [asking EXCEPT ![p] = TRUE]
                /\ UNCHANGED <<P, pos, judged, live, child, rel, cut, starts, stopAsked,
                               lateRegistration, lateStart, N, cwait, H, K>>

JudgeBy(p, who) ==
    /\ pos[p] = "registered" /\ fence = "none"
    /\ judged[p] = "none" \/ (Bad = "rejudge" /\ who = "detached")
    /\ \E verdict \in {"allowed", "denied"} :
         /\ judged' = [judged EXCEPT ![p] = verdict]
         /\ pos' = [pos EXCEPT ![p] = IF verdict = "denied" THEN "excluded" ELSE @]
    /\ asking' = [asking EXCEPT ![p] = FALSE]
    /\ host' = [host EXCEPT ![p] = who]
    /\ wrongHost' = (wrongHost \/ (who = "step" /\ prel # "fg") \/ (who = "detached" /\ prel # "bg"))
    /\ verdicts' = [verdicts EXCEPT ![p] = IF @ < 2 THEN @ + 1 ELSE @]
    /\ UNCHANGED <<P, live, child, rel, cut, starts, stopAsked, lateRegistration, lateStart,
                   N, cwait, K>>

\* 这一步的判断者：父调用还在前台。人答了卡，或不用问人。
JudgeStep(p) == /\ prel = "fg" \/ Bad = "stepJudgesBackground"
                /\ JudgeBy(p, "step")

\* 不依附任何一步的判断者：父调用在后台。不等人，要人决定的按拒绝。
\* 它只答带着「后台」的发问。
JudgeDetached(p) == /\ prel = "bg" /\ said = "bg" /\ ~asking[p]
                    /\ JudgeBy(p, "detached")

HandOff(p) == /\ pos[p] = "registered" /\ judged[p] = "allowed" /\ fence = "none"
              /\ pos' = [pos EXCEPT ![p] = "handed"]
              /\ live' = [live EXCEPT ![p] = TRUE]
              /\ UNCHANGED <<P, judged, child, rel, cut, starts, stopAsked, lateRegistration,
                             lateStart, N, asking, cwait, H, K>>

ChildAccept(p) == /\ live[p]
                  /\ child[p] = "none" \/ (Bad = "redeliver" /\ child[p] = "ended" /\ starts[p] < 2)
                  /\ child' = [child EXCEPT ![p] = "admitted"]
                  /\ UNCHANGED <<P, pos, judged, live, rel, cut, starts, stopAsked,
                                 lateRegistration, lateStart, N, asking, cwait, H, K>>

ChildStart(p) == /\ child[p] = "admitted"
                 /\ StartAllowed(p) \/ Bad = "startAfterClose"
                 /\ child' = [child EXCEPT ![p] = "running"]
                 /\ starts' = [starts EXCEPT ![p] = @ + 1]
                 /\ lateStart' = [lateStart EXCEPT ![p] = @ \/ ~StartAllowed(p)]
                 /\ UNCHANGED <<P, pos, judged, live, rel, cut, stopAsked, lateRegistration,
                                N, asking, cwait, H, K>>

ChildExclude(p) == /\ child[p] = "admitted" /\ ~StartAllowed(p)
                   /\ child' = [child EXCEPT ![p] = "ended"]
                   /\ UNCHANGED <<P, pos, judged, live, rel, cut, starts, stopAsked,
                                  lateRegistration, lateStart, N, asking, cwait, H, K>>

\* 子调用按自己的规则转后台；暂停在等人上的不转。
ChildBackground(p) == /\ child[p] \in {"admitted", "running"} /\ rel[p] = "fg" /\ ~cwait[p]
                      /\ rel' = [rel EXCEPT ![p] = "bg"]
                      /\ UNCHANGED <<P, pos, judged, live, child, cut, starts, stopAsked,
                                     lateRegistration, lateStart, N, asking, cwait, H, K>>

\* 子调用开一个等人的等待（Ask）：父调用在后台时开不了。
ChildAsk(p) == /\ child[p] = "running" /\ rel[p] = "fg" /\ ~cwait[p]
               /\ prel = "fg" \/ Bad = "childAsksInBackground"
               /\ cwait' = [cwait EXCEPT ![p] = TRUE]
               /\ UNCHANGED <<P, pos, judged, live, child, rel, cut, starts, stopAsked,
                              lateRegistration, lateStart, N, asking, H, K>>

ChildAnswered(p) == /\ cwait[p]
                    /\ cwait' = [cwait EXCEPT ![p] = FALSE]
                    /\ UNCHANGED <<P, pos, judged, live, child, rel, cut, starts, stopAsked,
                                   lateRegistration, lateStart, N, asking, H, K>>

\* 子调用真实收场：自己做完，或被停下；等人的只在被请求停止时收场。
ChildEnd(p) == /\ child[p] = "running"
               /\ ~cwait[p] \/ stopAsked[p]
               /\ child' = [child EXCEPT ![p] = "ended"]
               /\ cwait' = [cwait EXCEPT ![p] = FALSE]
               /\ UNCHANGED <<P, pos, judged, live, rel, cut, starts, stopAsked, lateRegistration,
                              lateStart, N, asking, H, K>>

Retain(p) == /\ pos[p] = "handed" /\ child[p] = "ended"
             /\ pos' = [pos EXCEPT ![p] = "retained"]
             /\ UNCHANGED <<P, judged, live, child, rel, cut, starts, stopAsked, lateRegistration,
                            lateStart, N, asking, cwait, H, K>>

\* 关闭之后：还没问完放行的位置排除，它开着的卡作废。
CloseExclude(p) == /\ Bad # "noCloseExclude"
                   /\ fence # "none" /\ pos[p] = "registered"
                   /\ pos' = [pos EXCEPT ![p] = "excluded"]
                   /\ asking' = [asking EXCEPT ![p] = FALSE]
                   /\ UNCHANGED <<P, judged, live, child, rel, cut, starts, stopAsked,
                                  lateRegistration, lateStart, N, cwait, H, K>>

ResolveUnaccepted(p) == /\ fence # "none" /\ pos[p] = "handed" /\ child[p] = "none"
                        /\ pos' = [pos EXCEPT ![p] = "excluded"]
                        /\ live' = [live EXCEPT ![p] = (Bad = "excludeWithoutFence")]
                        /\ UNCHANGED <<P, judged, child, rel, cut, starts, stopAsked,
                                       lateRegistration, lateStart, N, asking, cwait, H, K>>

RequestStop(p) == /\ fence # "none" /\ pos[p] = "handed" /\ child[p] = "running" /\ ~stopAsked[p]
                  /\ InReach(p) \/ Bad = "withdrawStopsBackground"
                  /\ stopAsked' = [stopAsked EXCEPT ![p] = TRUE]
                  /\ UNCHANGED <<P, pos, judged, live, child, rel, cut, starts, lateRegistration,
                                 lateStart, N, asking, cwait, H, K>>

Relations == [p \in Positions |-> IF child[p] = "none" THEN "none" ELSE rel[p]]

\* 父调用转后台：阈值、前台上限、用户操作或插队。名下有位置在等人时转不了。
ParentBackground == /\ phase \in {"running", "returned"} /\ prel = "fg" /\ fence = "none"
                    /\ (\A p \in Positions : ~asking[p] /\ ~cwait[p]) \/ Bad = "transferWhileAsking"
                    /\ prel' = "bg"
                    /\ UNCHANGED <<P, pos, judged, live, child, rel, cut, starts, stopAsked,
                                   lateRegistration, lateStart, closeRel, asking, cwait, H, K>>

\* 父调用有了后台的占位，发起它的那一轮不再等它，可以结束。
RunEnds == /\ run /\ prel = "bg"
           /\ run' = FALSE
           /\ UNCHANGED <<P, pos, judged, live, child, rel, cut, starts, stopAsked,
                          lateRegistration, lateStart, N, asking, cwait, H, said>>

\* 带着「前台」发问的一方被告知改问：那一步还在时由它答，不在时由入口凭后台的占位答。
Learn == /\ said = "fg" /\ prel = "bg"
         /\ run \/ Bad # "noAnswerAfterRun"
         /\ said' = "bg"
         /\ UNCHANGED <<P, pos, judged, live, child, rel, cut, starts, stopAsked,
                        lateRegistration, lateStart, N, asking, cwait, H, run>>

BodyReturn == /\ vm /\ phase = "running"
              /\ vm' = FALSE /\ phase' = "returned" /\ accepting' = FALSE
              /\ UNCHANGED <<fence, cause, outcome, pos, judged, live, child, rel, cut, starts,
                             stopAsked, lateRegistration, lateStart, N, asking, cwait, H, K>>

Fail == /\ vm /\ phase = "running"
        /\ vm' = FALSE /\ phase' = "closing" /\ accepting' = FALSE
        /\ fence' = "all" /\ cause' = "failed" /\ cut' = Relations /\ closeRel' = prel
        /\ UNCHANGED <<outcome, pos, judged, live, child, rel, starts, stopAsked,
                       lateRegistration, lateStart, prel, asking, cwait, H, K>>

\* 停下这次程序执行：前台时是用户停止，后台时是后台调用的终止。两种关系都够得着。
Stop == /\ phase \in {"running", "returned"}
        /\ phase' = "closing" /\ accepting' = FALSE
        /\ fence' = "all" /\ cause' = "stopped" /\ cut' = Relations /\ closeRel' = prel
        /\ UNCHANGED <<vm, outcome, pos, judged, live, child, rel, starts, stopAsked,
                       lateRegistration, lateStart, prel, asking, cwait, H, K>>

\* Run 取消：撤回前台与未受理。父调用已在后台时够不着。
Withdraw == /\ phase \in {"running", "returned"}
            /\ prel = "fg" \/ Bad = "withdrawReachesBackground"
            /\ phase' = "closing" /\ accepting' = FALSE
            /\ fence' = "foreground" /\ cause' = "withdrawn" /\ cut' = Relations /\ closeRel' = prel
            /\ UNCHANGED <<vm, outcome, pos, judged, live, child, rel, starts, stopAsked,
                           lateRegistration, lateStart, prel, asking, cwait, H, K>>

Escalate == /\ phase = "closing" /\ fence = "foreground"
            /\ fence' = "all"
            /\ UNCHANGED <<phase, vm, accepting, cause, outcome, pos, judged, live, child, rel,
                           cut, starts, stopAsked, lateRegistration, lateStart, N, asking, cwait, H, K>>

KillVm == /\ vm /\ phase = "closing"
          /\ vm' = FALSE
          /\ UNCHANGED <<phase, accepting, fence, cause, outcome, pos, judged, live, child, rel,
                         cut, starts, stopAsked, lateRegistration, lateStart, N, asking, cwait, H, K>>

Finish == /\ phase = "returned"
          /\ Settled \/ Bad = "finishEarly"
          /\ phase' = "ended" /\ outcome' = "completed"
          /\ UNCHANGED <<vm, accepting, fence, cause, pos, judged, live, child, rel, cut, starts,
                         stopAsked, lateRegistration, lateStart, N, asking, cwait, H, K>>

CloseEnd == /\ phase = "closing" /\ ~vm
            /\ phase' = "ended" /\ outcome' = cause
            /\ UNCHANGED <<vm, accepting, fence, cause, pos, judged, live, child, rel, cut, starts,
                           stopAsked, lateRegistration, lateStart, N, asking, cwait, H, K>>

Next == \/ BodyReturn \/ Fail \/ Stop \/ Withdraw \/ Escalate \/ KillVm \/ Finish \/ CloseEnd
        \/ ParentBackground \/ RunEnds \/ Learn
        \/ \E p \in Positions :
             \/ Register(p) \/ AskPerson(p) \/ JudgeStep(p) \/ JudgeDetached(p) \/ HandOff(p)
             \/ ChildAccept(p) \/ ChildStart(p) \/ ChildExclude(p) \/ ChildBackground(p)
             \/ ChildAsk(p) \/ ChildAnswered(p) \/ ChildEnd(p) \/ Retain(p)
             \/ CloseExclude(p) \/ ResolveUnaccepted(p) \/ RequestStop(p)

Spec == Init /\ [][Next]_vars

\* 系统自己会做完的步：不含人的答复（JudgeStep、ChildAnswered）。
Driver(p) == \/ ChildAccept(p) \/ ChildStart(p) \/ ChildExclude(p) \/ ChildEnd(p) \/ Retain(p)
             \/ CloseExclude(p) \/ ResolveUnaccepted(p)
FairSpec == /\ Spec /\ WF_vars(KillVm) /\ WF_vars(Finish) /\ WF_vars(CloseEnd) /\ WF_vars(Learn)
            /\ \A p \in Positions : /\ WF_vars(Driver(p))
                                    /\ WF_vars(RequestStop(p))
                                    /\ WF_vars(JudgeDetached(p))
                                    /\ WF_vars(HandOff(p))

TypeOK == /\ phase \in {"running", "returned", "closing", "ended"}
          /\ vm \in BOOLEAN /\ accepting \in BOOLEAN
          /\ fence \in {"none", "foreground", "all"}
          /\ cause \in {"none", "failed", "stopped", "withdrawn"}
          /\ outcome \in {"none", "completed", "failed", "stopped", "withdrawn"}
          /\ pos \in [Positions -> {"none", "registered", "handed", "excluded", "retained"}]
          /\ judged \in [Positions -> {"none", "allowed", "denied"}]
          /\ live \in [Positions -> BOOLEAN]
          /\ child \in [Positions -> {"none", "admitted", "running", "ended"}]
          /\ rel \in [Positions -> {"fg", "bg"}]
          /\ cut \in [Positions -> {"none", "fg", "bg"}]
          /\ starts \in [Positions -> 0..2]
          /\ stopAsked \in [Positions -> BOOLEAN]
          /\ prel \in {"fg", "bg"}
          /\ closeRel \in {"none", "fg", "bg"}
          /\ asking \in [Positions -> BOOLEAN]
          /\ cwait \in [Positions -> BOOLEAN]
          /\ host \in [Positions -> {"none", "step", "detached"}]
          /\ wrongHost \in BOOLEAN
          /\ verdicts \in [Positions -> 0..2]
          /\ said \in {"fg", "bg"} /\ run \in BOOLEAN

\* 原模型的不变式，原样保留。
StartAtMostOnce == \A p \in Positions : starts[p] <= 1
NoLateRegistration == ~lateRegistration
NoStartBehindFence == \A p \in Positions : ~lateStart[p]
CompletedMeansSettled == outcome = "completed" =>
                           \A p \in Positions : /\ pos[p] \in Final
                                                /\ child[p] \in {"none", "ended"}
ClosedKeepsCause == /\ fence # "none" => outcome \in {"none", cause}
                    /\ outcome \in {"failed", "stopped", "withdrawn"} => outcome = cause
NoOrphanChild == \A p \in Positions : child[p] # "none" => pos[p] \in {"handed", "retained"}
WithdrawSparesBackground == \A p \in Positions : (stopAsked[p] /\ fence = "foreground") => cut[p] # "bg"
AdmittedOnlyIfAllowed == \A p \in Positions : child[p] # "none" => judged[p] = "allowed"

\* 新的不变式。
\* 父调用在后台时，名下没有任何位置在等人。
BackgroundAsksNoOne == prel = "bg" => \A p \in Positions : ~asking[p] /\ ~cwait[p]
\* 结论由父调用当时的等待者给出：前台是这一步，后台是不依附任何一步的判断者。
HostFollowsRelation == ~wrongHost
\* 判断者换手不产生第二个结论。
OneConclusion == \A p \in Positions : verdicts[p] <= 1
\* Run 取消只关得掉当时还在前台的程序。
WithdrawOnlyForeground == cause = "withdrawn" => closeRel = "fg"

\* 发问方带的关系不抢在父调用前面：它说「后台」时父调用确实在后台。
SaidFollowsRelation == said = "bg" => prel = "bg"
\* 父调用还在前台时，发起它的那一步一定还在。
ForegroundHasItsStep == prel = "fg" => run

\* 进展。
ClosedSettles == (fence # "none") ~> Settled
\* 父调用在后台时，每个登记了的位置都会有结论或被排除：不依赖人。
BackgroundJudges == \A p \in Positions : (prel = "bg" /\ pos[p] = "registered") ~> (pos[p] # "registered")
\* 正文返回了的后台程序一定收场。
BackgroundEnds == (prel = "bg" /\ phase = "returned") ~> (phase = "ended")
\* 对照：前台没有这条进展，人可能永远不答。预期不成立。
ForegroundJudges == \A p \in Positions : (prel = "fg" /\ pos[p] = "registered") ~> (pos[p] # "registered")
=============================================================================
