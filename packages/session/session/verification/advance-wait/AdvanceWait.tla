-------------------------- MODULE AdvanceWait --------------------------
EXTENDS Naturals
CONSTANTS MaxRetries, Bugs
VARIABLES phase, stopped, retries, noticed, expired, falseElapsed, earlyRetry, operation
vars == <<phase, stopped, retries, noticed, expired, falseElapsed, earlyRetry, operation>>

Init == /\ phase = "sample" /\ stopped = FALSE /\ retries = 0
        /\ expired = FALSE /\ falseElapsed = FALSE /\ earlyRetry = FALSE
        /\ operation = "original" /\ noticed = FALSE

Stop == /\ ~stopped /\ stopped' = TRUE
        /\ UNCHANGED <<phase, retries, noticed, expired, falseElapsed, earlyRetry, operation>>

(* The slot the Agent refused may be free: the next try is made now, from the first delay again. *)
Notice == /\ phase \in {"sample", "waiting"} /\ ~stopped /\ ~noticed
          /\ noticed' = TRUE
          /\ UNCHANGED <<phase, stopped, retries, expired, falseElapsed, earlyRetry, operation>>

Sample == /\ phase = "sample" /\ ~stopped
          /\ phase' = "waiting"
          /\ UNCHANGED <<stopped, retries, noticed, expired, falseElapsed, earlyRetry, operation>>

Cancel == /\ stopped /\ phase # "done" /\ "ignore-abort" \notin Bugs
          /\ phase' = "done"
          /\ UNCHANGED <<stopped, retries, noticed, expired, falseElapsed, earlyRetry, operation>>

Refuse == /\ phase \in {"sample", "waiting"}
          /\ phase' = "done"
          /\ UNCHANGED <<stopped, retries, noticed, expired, falseElapsed, earlyRetry, operation>>

Elapsed == /\ phase = "waiting"
           /\ phase' = IF stopped /\ "ignore-abort" \notin Bugs THEN "done" ELSE "check"
           /\ expired' = TRUE
           /\ falseElapsed' = (falseElapsed \/ (stopped /\ "ignore-abort" \in Bugs))
           /\ UNCHANGED <<stopped, retries, noticed, earlyRetry, operation>>

Heard == phase \in {"sample", "waiting"} /\ noticed /\ "ignore-notice" \notin Bugs
Retry == /\ phase = "check" \/ Heard \/ (phase = "sample" /\ "skip-wait" \in Bugs)
         /\ ~stopped /\ (Heard \/ retries < MaxRetries)
         /\ phase' = "sample" /\ retries' = IF Heard THEN 0 ELSE retries + 1
         /\ earlyRetry' = (earlyRetry \/ ~(expired \/ noticed))
         /\ noticed' = FALSE
         /\ expired' = FALSE
         /\ operation' = IF "new-operation" \in Bugs THEN "replacement" ELSE operation
         /\ UNCHANGED <<stopped, falseElapsed>>

Exhaust == /\ phase = "check" /\ retries = MaxRetries
           /\ phase' = "done"
           /\ UNCHANGED <<stopped, retries, noticed, expired, falseElapsed, earlyRetry, operation>>

Next == Stop \/ Notice \/ Sample \/ Cancel \/ Refuse \/ Elapsed \/ Retry \/ Exhaust
Spec == Init /\ [][Next]_vars /\ WF_vars(Cancel) /\ WF_vars(Retry) /\ WF_vars(Exhaust)

TypeOK == /\ phase \in {"sample", "waiting", "check", "done"}
          /\ stopped \in BOOLEAN /\ retries \in 0..MaxRetries /\ noticed \in BOOLEAN
          /\ expired \in BOOLEAN /\ falseElapsed \in BOOLEAN /\ earlyRetry \in BOOLEAN
          /\ operation \in {"original", "replacement"}
NoFalseElapsed == ~falseElapsed
BackoffBeforeRetry == ~earlyRetry
OriginalOperation == operation = "original"
CancelProgress == stopped ~> (phase = "done")
NoticeProgress == noticed ~> (~noticed \/ phase = "done")
=============================================================================
