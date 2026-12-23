---------------------------- MODULE BatchFallback ----------------------------
(* 一次模型调用：先走批量，不成再走正常请求。只管次序、崩溃与账，不管内容。
   耐久的：batch, handle, given, direct, stop, winner, cost。活体只有「这一步做到一半」，崩溃即丢。
   up 是上游批量的真实状态，宿主只能经查询看到。 *)
EXTENDS Naturals
CONSTANTS MaxCrashes, Cancellable, Bugs
VARIABLES batch,   \* none | sending | sent | over    宿主记下的批量发出
          handle,  \* 句柄存下没有
          up,      \* absent | running | done | failed | cancelled   上游
          submits, \* 上游收到过几次提交
          given,   \* 宿主放弃批量没有（失败、到点、结果不明都算）
          direct,  \* none | sent | done | failed
          due, stop, winner, cost, crashes, early
vars == <<batch, handle, up, submits, given, direct, due, stop, winner, cost, crashes, early>>
Bug(b) == b \in Bugs

Init == /\ batch = "none" /\ handle = FALSE /\ up = "absent" /\ submits = 0 /\ given = FALSE
        /\ direct = "none" /\ due = FALSE /\ stop = FALSE /\ winner = "none" /\ cost = "none"
        /\ crashes = 0 /\ early = FALSE
Open == winner = "none"

\* 先把「可能已发出」记下，再发。
Mark == /\ Open /\ ~stop /\ batch = "none" /\ batch' = "sending" /\ cost' = "unknown"
        /\ UNCHANGED <<handle, up, submits, given, direct, due, stop, winner, crashes, early>>
Arrive == /\ batch = "sending" /\ submits = 0 /\ up' = "running" /\ submits' = submits + 1
          /\ UNCHANGED <<batch, handle, given, direct, due, stop, winner, cost, crashes, early>>
SaveHandle == /\ Open /\ batch = "sending" /\ submits > 0 /\ handle' = TRUE /\ batch' = "sent"
              /\ UNCHANGED <<up, submits, given, direct, due, stop, winner, cost, crashes, early>>
\* 上游明确拒收：没有作业，也没有费用。
Refuse == /\ Open /\ batch = "sending" /\ submits = 0 /\ batch' = "over" /\ given' = TRUE /\ cost' = "none"
          /\ UNCHANGED <<handle, up, submits, direct, due, stop, winner, crashes, early>>
\* 应答丢了，或发送途中活体丢了：不知道上游收没收到。不重交，放弃，费用留未知。
Unknown == /\ Open /\ batch = "sending" /\ batch' = "over" /\ given' = TRUE
           /\ cost' = IF Bug("zero-cost") THEN "none" ELSE cost
           /\ UNCHANGED <<handle, up, submits, direct, due, stop, winner, crashes, early>>
Crash == /\ crashes < MaxCrashes /\ Open /\ crashes' = crashes + 1
         /\ batch' = IF Bug("resubmit") /\ batch = "sending" THEN "again" ELSE batch
         /\ UNCHANGED <<handle, up, submits, given, direct, due, stop, winner, cost, early>>
Again == /\ batch = "again" /\ batch' = "sending" /\ submits' = submits + 1 /\ up' = "running"
         /\ UNCHANGED <<handle, given, direct, due, stop, winner, cost, crashes, early>>

UpEnds == /\ up = "running" /\ up' \in {"done", "failed"}
          /\ UNCHANGED <<batch, handle, submits, given, direct, due, stop, winner, cost, crashes, early>>
Tick == /\ Open /\ batch # "none" /\ ~due /\ due' = TRUE
        /\ UNCHANGED <<batch, handle, up, submits, given, direct, stop, winner, cost, crashes, early>>

\* 每次查询，到点那次也先看结果：好了就取。
Take == /\ Open /\ handle /\ ~given /\ up = "done" /\ ~(Bug("deadline-discards") /\ due)
        /\ winner' = "batch" /\ cost' = "known" /\ batch' = "over"
        /\ UNCHANGED <<handle, up, submits, given, direct, due, stop, crashes, early>>
SawFailed == /\ Open /\ handle /\ ~given /\ up \in {"failed", "cancelled"} /\ given' = TRUE /\ batch' = "over"
             /\ UNCHANGED <<handle, up, submits, direct, due, stop, winner, cost, crashes, early>>
GiveUp == /\ Open /\ handle /\ ~given /\ due /\ ~Bug("no-deadline")
          /\ (up = "running" \/ (Bug("deadline-discards") /\ up = "done"))
          /\ given' = TRUE /\ batch' = "over" /\ early' = (up = "done")
          /\ up' \in (IF Cancellable /\ up = "running" THEN {"running", "cancelled"} ELSE {up})
          /\ UNCHANGED <<handle, submits, direct, due, stop, winner, cost, crashes>>

Send == /\ Open /\ direct = "none" /\ (~stop \/ Bug("send-after-stop"))
        /\ (given \/ (Bug("race") /\ due))
        /\ direct' = "sent"
        /\ UNCHANGED <<batch, handle, up, submits, given, due, stop, winner, cost, crashes, early>>
DirectEnds == /\ Open /\ direct = "sent" /\ direct' \in {"done", "failed"}
              /\ winner' = IF direct' = "done" THEN "direct" ELSE "failed"
              /\ UNCHANGED <<batch, handle, up, submits, given, due, stop, cost, crashes, early>>
AskStop == /\ Open /\ ~stop /\ stop' = TRUE
           /\ UNCHANGED <<batch, handle, up, submits, given, direct, due, winner, cost, crashes, early>>
\* 停下：正常请求没发出就直接收场；批量有句柄的请上游取消。
Stopped == /\ Open /\ stop /\ direct = "none" /\ winner' = "stopped"
           /\ up' \in (IF Cancellable /\ handle /\ up = "running" THEN {"running", "cancelled"} ELSE {up})
           /\ UNCHANGED <<batch, handle, submits, given, direct, due, stop, cost, crashes, early>>
\* 收场之后放弃的那份出了终局：只补账。
Late == /\ ~Open /\ winner # "batch" /\ handle /\ up \in {"done", "failed", "cancelled"} /\ cost = "unknown"
        /\ cost' = "known"
        /\ winner' = IF Bug("late-wins") /\ up = "done" THEN "batch" ELSE winner
        /\ UNCHANGED <<batch, handle, up, submits, given, direct, due, stop, crashes, early>>

Next == Mark \/ Arrive \/ SaveHandle \/ Refuse \/ Unknown \/ Crash \/ Again \/ UpEnds \/ Tick \/ Take
        \/ SawFailed \/ GiveUp \/ Send \/ DirectEnds \/ AskStop \/ Stopped \/ Late
Host == Mark \/ SaveHandle \/ Refuse \/ Unknown \/ Take \/ SawFailed \/ GiveUp \/ Send \/ DirectEnds \/ Stopped
Spec == Init /\ [][Next]_vars /\ WF_vars(Host) /\ WF_vars(Tick) /\ WF_vars(Late)

OneBatch == submits <= 1
DirectOnlyAfterGiveUp == direct # "none" => given
NoSendAfterStop == [][(direct = "none" /\ direct' = "sent") => ~stop]_vars
TookFinished == ~early
CostHonest == (submits > 0 /\ ~(winner = "batch")) => cost # "none"
WinnerStable == [][winner # "none" => winner' = winner]_vars
Settles == <>(winner # "none")
NeverBatch == winner # "batch"
NeverDirect == winner # "direct"
NeverBothBilled == ~(winner = "direct" /\ up = "done" /\ cost = "known")
NeverDirectAfterCrash == ~(winner = "direct" /\ crashes > 0 /\ submits = 1 /\ ~handle)
=============================================================================
