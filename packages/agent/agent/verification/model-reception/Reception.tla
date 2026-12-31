---------------------------- MODULE Reception ----------------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Tenants, Deliveries, Capacity, SplitPublish, Operations, EarlySuccessor
Keys == Tenants \X Deliveries
NoIdentity == <<>>
\* The operations one delivery may be saved under, in order.
Identity(k, n) == <<k[1], "execution", k[2], n>>
Fresh == [commit |-> "absent", material |-> FALSE, entry |-> FALSE,
          at |-> 0, operation |-> NoIdentity, inflight |-> {},
          receipt |-> NoIdentity, saved |-> NoIdentity,
          known |-> "none", publications |-> 0, excluded |-> {}]
VARIABLES records, attached, receiverGeneration,
          identityOK, isolationOK, detachOK, validationOK
vars == <<records, attached, receiverGeneration,
          identityOK, isolationOK, detachOK, validationOK>>

Init == /\ records = [k \in Keys |-> Fresh]
        /\ attached = [t \in Tenants |-> TRUE]
        /\ receiverGeneration = 0
        /\ identityOK = TRUE /\ isolationOK = TRUE
        /\ detachOK = TRUE /\ validationOK = TRUE

Held(t) == Cardinality({k \in Keys : k[1] = t /\
                          records[k].commit \in {"pending", "committed"}})

\* Monitor a local transition, including forbidden cross-tenant attempts.
\* These monitors inspect the actual next record values, not a claimed action result.
Local(k, authorized, returned, access, authority) ==
  /\ attached' = attached
  /\ receiverGeneration' = receiverGeneration
  /\ isolationOK' = (isolationOK /\
       (\A j \in Keys \ {k} : records'[j] = records[j]) /\
       (~authorized => records' = records))
  /\ identityOK' = (identityOK /\
       (records[k].operation # NoIdentity /\ records[k].at \notin records[k].excluded =>
         records'[k].operation = records[k].operation) /\
       (returned = "saved" =>
         records'[k].saved = records[k].receipt))
  /\ validationOK' = (validationOK /\
       (returned = "saved" => access = "allowed" /\ authority = "valid"))
  /\ detachOK' = detachOK

\* Inputs abstract current AccessCheck and Model inspect/dispatches results.
\* Every invocation executes this order, including all cached returns.
Push(k, actor, access, authority, sameContent) ==
 LET r == records[k]
     authorized == actor = k[1] /\ access = "allowed"
     result == IF ~authorized THEN "rejected-before-model"
               ELSE IF authority # "valid" THEN "unavailable-or-invalid"
               ELSE IF ~sameContent /\ r.commit # "absent" THEN "conflict"
               ELSE IF r.commit = "committed" THEN "saved"
               ELSE IF r.commit = "excluded" /\ r.at + 1 >= Operations THEN "excluded"
               ELSE IF r.commit = "pending" /\ ~(EarlySuccessor /\ r.at + 1 < Operations)
                 THEN "unknown"
               ELSE IF r.commit # "pending" /\ Held(k[1]) >= Capacity THEN "backpressured"
               ELSE IF r.commit = "absent" THEN "begin" ELSE "next"
     Under(n) == [records EXCEPT ![k] =
                   [@ EXCEPT !.commit = "pending", !.known = "unknown", !.at = n,
                             !.operation = Identity(k, n), !.inflight = @ \cup {n}]]
 IN /\ CASE result = "begin" -> records' = Under(0)
         [] result = "next" -> records' = Under(r.at + 1)
         [] result = "saved" ->
               records' = [records EXCEPT ![k] =
                 [@ EXCEPT !.saved = r.receipt, !.known = "committed"]]
         [] result = "excluded" ->
               records' = [records EXCEPT ![k].known = "excluded"]
         [] OTHER -> records' = records
    /\ Local(k, authorized, result, access, authority)

\* Publication is one authoritative step. The bad switch exposes its first half.
\* A write on its way publishes whenever it lands, whatever operation the host is at by then.
Publish(k, n, responseKnown) ==
 /\ n \in records[k].inflight
 /\ records' = [records EXCEPT ![k] =
      [@ EXCEPT !.commit = IF SplitPublish THEN "pending" ELSE "committed",
                !.material = TRUE, !.entry = ~SplitPublish,
                !.receipt = IF SplitPublish THEN NoIdentity ELSE Identity(k, n),
                !.inflight = @ \ {n},
                !.publications = @ + 1,
                !.known = IF ~SplitPublish /\ responseKnown
                           THEN "committed" ELSE "unknown"]]
 /\ Local(k, TRUE, "none", "none", "none")

FinishSplit(k) ==
 /\ SplitPublish /\ records[k].material /\ ~records[k].entry
 /\ records' = [records EXCEPT ![k] =
      [@ EXCEPT !.commit = "committed", !.entry = TRUE,
                !.receipt = Identity(k, records[k].at)]]
 /\ Local(k, TRUE, "none", "none", "none")

\* A fence is the positive exclusion evidence; a query never creates it.
Exclude(k) ==
 /\ records[k].commit = "pending" /\ records[k].at \in records[k].inflight
 /\ records' = [records EXCEPT ![k] =
      [@ EXCEPT !.commit = "excluded", !.excluded = @ \cup {records[k].at},
                !.inflight = @ \ {records[k].at}]]
 /\ Local(k, TRUE, "none", "none", "none")

Query(k, actor, access, readable) ==
 LET allowed == actor = k[1] /\ access = "allowed"
 IN /\ IF allowed /\ readable /\ records[k].commit \in {"committed", "excluded"}
          THEN records' = [records EXCEPT ![k].known = records[k].commit]
          ELSE records' = records
    /\ Local(k, allowed, "none", access, "none")

Detach(t) ==
 /\ attached[t]
 /\ attached' = [attached EXCEPT ![t] = FALSE]
 /\ records' = records
 /\ receiverGeneration' = receiverGeneration
 /\ detachOK' = (detachOK /\ records' = records)
 /\ UNCHANGED <<identityOK, isolationOK, validationOK>>

Attach(t) ==
 /\ ~attached[t]
 /\ attached' = [attached EXCEPT ![t] = TRUE]
 /\ UNCHANGED <<records, receiverGeneration, identityOK, isolationOK,
                 detachOK, validationOK>>

Rebuild ==
 /\ receiverGeneration' = 1 - receiverGeneration
 /\ records' = records
 /\ UNCHANGED <<attached, identityOK, isolationOK, detachOK, validationOK>>

\* Enumerate response classes, omitting combinations that have the same
\* terminal rejection and unchanged state (for example cross-tenant+invalid).
Next == (\E k \in Keys :
          Push(k, k[1], "allowed", "valid", TRUE)
          \/ Push(k, k[1], "allowed", "valid", FALSE)
          \/ Push(k, k[1], "denied", "valid", TRUE)
          \/ Push(k, k[1], "unavailable", "valid", TRUE)
          \/ Push(k, k[1], "allowed", "invalid", TRUE)
          \/ Push(k, k[1], "allowed", "unavailable", TRUE)
          \/ (\E actor \in Tenants \ {k[1]} : Push(k, actor, "allowed", "valid", TRUE))
          \/ (\E responseKnown \in BOOLEAN, n \in 0..Operations - 1 :
                Publish(k, n, responseKnown))
          \/ FinishSplit(k) \/ Exclude(k)
          \/ Query(k, k[1], "allowed", TRUE)
          \/ Query(k, k[1], "allowed", FALSE)
          \/ Query(k, k[1], "denied", TRUE)
          \/ Query(k, k[1], "unavailable", TRUE)
          \/ (\E actor \in Tenants \ {k[1]} : Query(k, actor, "allowed", TRUE)))
        \/ (\E t \in Tenants : Detach(t) \/ Attach(t)) \/ Rebuild
Spec == Init /\ [][Next]_vars

TypeOK ==
 /\ attached \in [Tenants -> BOOLEAN] /\ receiverGeneration \in {0, 1}
 /\ \A k \in Keys :
      /\ records[k].commit \in {"absent", "pending", "committed", "excluded"}
      /\ records[k].known \in {"none", "unknown", "committed", "excluded"}
      /\ records[k].publications \in 0..2
      /\ records[k].at \in 0..Operations - 1
      /\ records[k].inflight \subseteq 0..Operations - 1
      /\ records[k].excluded \subseteq 0..Operations - 1
AtomicVisibility == \A k \in Keys :
 /\ records[k].material = records[k].entry
 /\ (records[k].entry => records[k].commit = "committed" /\
        records[k].receipt = records[k].operation /\ records[k].publications = 1)
 /\ (records[k].commit = "committed" => records[k].entry)
ExcludedNeverRevives == \A k \in Keys :
 /\ \A n \in records[k].excluded :
      n \notin records[k].inflight /\ records[k].receipt # Identity(k, n)
 /\ (records[k].commit = "excluded" => ~records[k].material /\ ~records[k].entry)
\* A later operation is taken only once every one before it is excluded.
SuccessorAfterExclusion == \A k \in Keys :
 records[k].operation # NoIdentity => 0..(records[k].at - 1) \subseteq records[k].excluded
IdentityStable == identityOK /\ \A k \in Keys :
 /\ (records[k].operation # NoIdentity => records[k].operation = Identity(k, records[k].at))
 /\ (records[k].saved # NoIdentity => records[k].saved = records[k].receipt /\
       records[k].receipt = records[k].operation)
TenantIsolation == isolationOK /\ \A k \in Keys :
 /\ (records[k].operation # NoIdentity => records[k].operation[1] = k[1])
 /\ (records[k].receipt # NoIdentity => records[k].receipt[1] = k[1])
DetachPreservesSaved == detachOK
FreshValidationBeforeSaved == validationOK
CapacityBound == \A t \in Tenants : Held(t) <= Capacity
=============================================================================
