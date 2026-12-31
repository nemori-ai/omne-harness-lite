----------------------- MODULE RegistrationProtocol -----------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANT Bad
VARIABLES phase, cards, waits, result, observed, recoveredId, sealedEver, revoked, online
vars == <<phase,cards,waits,result,observed,recoveredId,sealedEver,revoked,online>>
Init == /\ phase = "new" /\ cards = {} /\ waits = {} /\ result = 0
        /\ observed = "unknown" /\ recoveredId = 0 /\ sealedEver = FALSE
        /\ revoked = FALSE /\ online = TRUE
Prepare == /\ online /\ phase = "new" /\ phase' = "prepared"
           /\ UNCHANGED <<cards,waits,result,observed,recoveredId,sealedEver,revoked,online>>
Commit == /\ online /\ (phase = "prepared" \/ (Bad = "late" /\ phase = "sealed"))
          /\ phase' = "committed" /\ cards' = {1}
          /\ waits' = IF Bad = "partial" THEN {} ELSE {1}
          /\ result' = 1
          /\ UNCHANGED <<observed,recoveredId,sealedEver,revoked,online>>
\* The storage refuses the command before it takes it: nothing is written, and the same command may come again.
Refuse == /\ online /\ phase = "prepared" /\ observed' = "unavailable" /\ recoveredId' = 0
          /\ phase' = IF Bad = "refused" THEN "sealed" ELSE phase
          /\ sealedEver' = (sealedEver \/ Bad = "refused")
          /\ UNCHANGED <<cards,waits,result,revoked,online>>
Revoke == /\ online /\ ~revoked /\ revoked' = TRUE
          /\ UNCHANGED <<phase,cards,waits,result,observed,recoveredId,sealedEver,online>>
\* A settlement closes the command: the change of the member's standing asks for it, or a command whose outcome was lost.
Seal == /\ online /\ phase \in {"new","prepared"} /\ (revoked \/ observed = "unknown")
        /\ phase' = "sealed" /\ result' = 2 /\ sealedEver' = TRUE
        /\ UNCHANGED <<cards,waits,observed,recoveredId,revoked,online>>
Retry == /\ online /\ phase = "committed"
         /\ cards' = IF Bad = "retry" THEN {1,2} ELSE cards
         /\ waits' = IF Bad = "retry" THEN {1,2} ELSE waits
         /\ UNCHANGED <<phase,result,observed,recoveredId,sealedEver,revoked,online>>
Inspect == /\ online
           /\ observed' = IF phase = "committed" THEN "registered"
                          ELSE IF phase = "sealed" \/ Bad = "notfound" THEN "not-committed"
                          ELSE "unknown"
           /\ recoveredId' = IF phase = "committed" /\ Bad # "receipt" THEN result ELSE 0
           /\ UNCHANGED <<phase,cards,waits,result,sealedEver,revoked,online>>
Crash == /\ online /\ online' = FALSE /\ observed' = "unknown" /\ recoveredId' = 0
         /\ UNCHANGED <<phase,cards,waits,result,sealedEver,revoked>>
Recover == /\ ~online /\ online' = TRUE
           /\ UNCHANGED <<phase,cards,waits,result,observed,recoveredId,sealedEver,revoked>>
Next == Prepare \/ Commit \/ Refuse \/ Revoke \/ Seal \/ Retry \/ Inspect \/ Crash \/ Recover \/ UNCHANGED vars
JointRegistration == cards = waits
OneOriginalRequest == Cardinality(cards) <= 1
SealedCannotCommit == sealedEver => phase = "sealed"
NoFalseNotCommitted == observed = "not-committed" => sealedEver
RecoverableResult == observed = "registered" => recoveredId = 1
RefusedStaysOpen == observed = "unavailable" /\ ~revoked => phase # "sealed"
Spec == Init /\ [][Next]_vars
=============================================================================
