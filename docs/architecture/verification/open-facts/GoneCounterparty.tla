------------------------- MODULE GoneCounterparty -------------------------
(* 对方已经不在了：一次 execution 结束之后，别人为它留着的东西各自怎样放手。
   三方各留着一样东西：
     - 会话名下登记着这次执行发出去的一次调用，等它的结果；
     - 被调用方做完之后欠着一份交付，要送给这次执行；
     - Agent 的接收维护为这次执行排着，等它没有待办。
   规则：
     - 环自己收口时，被调用方手里没有的调用由引擎作废；手里有的可以留到结束之后，结果晚到照样收。
     - 放弃不问被调用方：它把名下还在外的调用作废，依据是等它的那个环已经没了。
     - 会话名下不再留着这次执行的调用，才确认到结束，记录才结清。
     - 结清的记录留下墓碑：晚到的交付认到结清而放手，维护读到已结清而摘掉。
     - 下一代写入者清掉墓碑。之后的读法不靠墓碑：记录里没有这次执行的行，而会话日志里它的那一轮
       已经结束，就是已结清。日志里的结束不随清扫消失。
     - 记录的行还在时不这样读：结束了还没结清的执行，交付照常收下。
   Bad* 开关各破坏一条规则。 *)
EXTENDS Naturals
CONSTANTS BadCallKept,     \* 改坏（改之前）：放弃不作废名下的调用
          BadVoidOnAnyEnd, \* 改坏（撤回的第一次尝试）：环自己收口时也把没结果的调用作废
          BadMaintKeeps,   \* 改坏（改之前）：维护读到已结清仍然排着
          BadSweepForgets, \* 改坏（改之前）：墓碑清掉之后，结清就认不出来了
          BadEndedAsSwept  \* 改坏：只看日志里那一轮结束了就当已结清，不看记录的行还在不在

VARIABLES exec,  \* "running"、"ended"（结束了，还没结清）、"settled"
          how,   \* 怎样结束的："none"、"closed"（环自己收的口）、"abandoned"
          has,   \* 被调用方手里有没有这次调用：有，它终究做完并交付；没有，它永远不答
          call,  \* 会话名下这次调用的登记："out"、"resulted"、"voided"
          deliv, \* 被调用方的交付："none"（没做完）、"owed"（做完了，欠着送）、"saved"（接下了，或认到结清而放手）
          tomb,  \* 结清之后的墓碑在不在；结清了而墓碑不在，是下一代写入者清掉了
          maint  \* 接收维护："driving"、"dropped"
vars == <<exec, how, has, call, deliv, tomb, maint>>

Init == /\ exec = "running" /\ how = "none" /\ has \in BOOLEAN /\ call = "out"
        /\ deliv = "none" /\ tomb = FALSE /\ maint = "driving"

CalleeFinishes == /\ has /\ deliv = "none" /\ deliv' = "owed"
                  /\ UNCHANGED <<exec, how, has, call, tomb, maint>>

\* 认得出已结清：墓碑在，或墓碑清掉之后从会话日志里那一轮的结束认
Known == tomb \/ ~BadSweepForgets
\* 结束了还没结清时被错当成已结清：交付被放手而没有收下
Dropped == BadEndedAsSwept /\ exec = "ended"
\* 交付送到：记录没结清就收下（作废了的调用不因此回来）；结清了，认到结清而放手。
Deliver == /\ deliv = "owed" /\ (exec # "settled" \/ Known)
           /\ deliv' = "saved"
           /\ call' = IF exec # "settled" /\ call = "out" /\ ~Dropped THEN "resulted" ELSE call
           /\ UNCHANGED <<exec, how, has, tomb, maint>>

\* 活着的环：被调用方权威地说没有这次调用，引擎把它作废
EngineVoids == /\ exec = "running" /\ call = "out" /\ ~has /\ call' = "voided"
               /\ UNCHANGED <<exec, how, has, deliv, tomb, maint>>
\* 环自己收口：被调用方手里有的调用可以还在外
LoopCloses == /\ exec = "running" /\ (call # "out" \/ has)
              /\ exec' = "ended" /\ how' = "closed"
              /\ call' = IF BadVoidOnAnyEnd /\ call = "out" THEN "voided" ELSE call
              /\ UNCHANGED <<has, deliv, tomb, maint>>
\* 放弃：不问被调用方
Abandon == /\ exec = "running"
           /\ exec' = "ended" /\ how' = "abandoned"
           /\ call' = IF call = "out" /\ ~BadCallKept THEN "voided" ELSE call
           /\ UNCHANGED <<has, deliv, tomb, maint>>
End == LoopCloses \/ Abandon

\* 会话名下不再留着它的调用，才确认到结束；确认到了，记录结清并留下墓碑
Settle == /\ exec = "ended" /\ call # "out"
          /\ exec' = "settled" /\ tomb' = TRUE
          /\ UNCHANGED <<how, has, call, deliv, maint>>

\* 下一代写入者清掉墓碑：什么时候来不由这次执行定，可以赶在交付与维护之前
Sweep == /\ exec = "settled" /\ tomb /\ tomb' = FALSE
         /\ UNCHANGED <<exec, how, has, call, deliv, maint>>

\* 维护读到已结清就摘掉
Maintain == /\ maint = "driving" /\ exec = "settled" /\ Known /\ ~BadMaintKeeps
            /\ maint' = "dropped"
            /\ UNCHANGED <<exec, how, has, call, deliv, tomb>>

Next == CalleeFinishes \/ Deliver \/ EngineVoids \/ End \/ Settle \/ Sweep \/ Maintain
Spec == Init /\ [][Next]_vars
        /\ WF_vars(CalleeFinishes) /\ WF_vars(Deliver) /\ WF_vars(End)
        /\ WF_vars(Settle) /\ WF_vars(Maintain)

TypeOK == /\ exec \in {"running", "ended", "settled"} /\ how \in {"none", "closed", "abandoned"}
          /\ call \in {"out", "resulted", "voided"} /\ deliv \in {"none", "owed", "saved"}
          /\ maint \in {"driving", "dropped"}
\* 结束了的执行终究结清，被调用方永远不答也一样
Settles == <>(exec = "settled")
\* 结清的执行，会话名下不留它的调用
SettledHoldsNothing == exec = "settled" => call # "out"
\* 环自己收的口，不作废被调用方手里还有的调用：它的结果晚到照样收
ClosedKeepsLive == (how = "closed" /\ has) => call # "voided"
\* 欠给它的交付终究放手
DeliveryReleased == <>[](deliv # "owed")
\* 维护终究摘掉
MaintenanceEnds == <>[](maint = "dropped")

\* 见证
NeverVoided == call # "voided"
NeverLateResult == ~(exec = "ended" /\ call = "resulted" /\ how = "closed")
NeverSavedOnTombstone == ~(exec = "settled" /\ deliv = "saved" /\ call = "voided")
NeverSweptWhileOwed == ~(exec = "settled" /\ ~tomb /\ deliv = "owed" /\ maint = "driving")
=============================================================================
