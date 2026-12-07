---------------------------- MODULE SnapshotCache ----------------------------
(* One ledger domain in a store with conditional commits. The keeper is the
   entry of every commit of one process. It holds the whole snapshot of its last
   read or commit. A write is decided on that snapshot without a read, and the
   store applies the write only at the revision the snapshot has. A read answers
   from the snapshot, so it answers a content the domain had. A deed that cannot
   be undone is done only after a conditional commit decided on the same snapshot.

   A commit is applied by the store first, and its answer reaches the keeper
   later: other readers of the store can see the write in between. A commit
   answered unknown may still be queued in the store and land at any later time.
   The keeper answers "absent" from its snapshot only when no commit of the
   domain is in flight and no commit of the domain was ever answered unknown.
   Every commit of the process goes through the keeper, and one process writes
   the database, so that answer is the content of the store at that moment.
   With OtherWriter another writer bypasses the keeper: the answer "absent" can
   then be stale, and the model shows that no write or deed depends on the premise.

   The store content is abstracted to the sequence of writes applied so far:
   the content at a revision is a function of that sequence, and revision 0 holds
   nothing. One late write is queued at a time. *)
EXTENDS Naturals, Sequences

CONSTANTS MaxRev,         \* bound of the domain revision
          OtherWriter,    \* environment: a writer that does not go through the keeper
          AssumeApplied,  \* negative control: after an unknown commit answer, advance the snapshot as if applied
          ActOnRead,      \* negative control: a deed is done on what a pure read answered, without a commit
          AbsentInFlight, \* negative control: the snapshot answers "absent" while a commit is in flight
          ForgetDoubt     \* negative control: the snapshot answers "absent" after a commit answered unknown

VARIABLES store,      \* the writes applied, in order; Len(store) is the domain revision
          cache,      \* the whole snapshot of the keeper: a sequence of writes, or <<"none">>
          flight,     \* the keeper's commit: "none", "sent", or "applied" (the store applied it; the answer is on its way)
          queued,     \* a write answered unknown is still queued in the store
          queuedAt,   \* the revision that queued write expects
          doubt,      \* a commit of the domain was answered unknown
          answered,   \* the content the last pure read answered
          deed,       \* the content the last deed was decided on, and the store content it met
          absent      \* the content the last answer "absent" was taken from, and the store content then

vars == <<store, cache, flight, queued, queuedAt, doubt, answered, deed, absent>>
None == <<"none">>
Rev(s) == Len(s)

Init == /\ store = <<>> /\ cache = None /\ flight = "none"
        /\ queued = FALSE /\ queuedAt = 0 /\ doubt = FALSE
        /\ answered = None /\ deed = None /\ absent = None

OtherCommit == /\ OtherWriter /\ Rev(store) < MaxRev
               /\ store' = Append(store, "other")
               /\ UNCHANGED <<cache, flight, queued, queuedAt, doubt, answered, deed, absent>>

(* The keeper reads the whole domain when it has no snapshot. A read that crosses
   a commit of the domain is answered but not kept. *)
FullRead == /\ cache = None /\ flight = "none"
            /\ cache' = store
            /\ UNCHANGED <<store, flight, queued, queuedAt, doubt, answered, deed, absent>>

(* It decides a write on its snapshot and sends the commit; no read. *)
Send == /\ cache # None /\ flight = "none" /\ Rev(cache) < MaxRev
        /\ flight' = "sent"
        /\ UNCHANGED <<store, cache, queued, queuedAt, doubt, answered, deed, absent>>

(* The store applies the write at the expected revision. The deed the write is the
   fence of was decided on `cache`; it meets the content the write was applied to. *)
Apply == /\ flight = "sent" /\ Rev(cache) = Rev(store)
         /\ store' = Append(store, "mine")
         /\ flight' = "applied"
         /\ deed' = <<cache, store>>
         /\ UNCHANGED <<cache, queued, queuedAt, doubt, answered, absent>>

(* The answer committed reaches the keeper: the snapshot advances by the same write. *)
Committed == /\ flight = "applied"
             /\ cache' = Append(cache, "mine")
             /\ flight' = "none"
             /\ UNCHANGED <<store, queued, queuedAt, doubt, answered, deed, absent>>

(* The store refuses at another revision; the answer conflict drops the snapshot. *)
Conflict == /\ flight = "sent" /\ Rev(cache) # Rev(store)
            /\ cache' = None /\ flight' = "none"
            /\ UNCHANGED <<store, queued, queuedAt, doubt, answered, deed, absent>>

(* The answer is unknown. A write not yet applied stays queued and may land later. *)
Unknown == /\ flight # "none" /\ ~queued
           /\ queued' = (flight = "sent")
           /\ queuedAt' = IF flight = "sent" THEN Rev(cache) ELSE queuedAt
           /\ cache' = IF AssumeApplied THEN Append(cache, "mine") ELSE None
           /\ flight' = "none"
           /\ doubt' = TRUE
           /\ UNCHANGED <<store, answered, deed, absent>>

(* The queued write lands at its revision, or it is refused or withdrawn. *)
LateLand == /\ queued /\ queuedAt = Rev(store) /\ Rev(store) < MaxRev
            /\ store' = Append(store, "mine")
            /\ queued' = FALSE
            /\ UNCHANGED <<cache, flight, queuedAt, doubt, answered, deed, absent>>

LateDrop == /\ queued
            /\ queued' = FALSE
            /\ UNCHANGED <<store, cache, flight, queuedAt, doubt, answered, deed, absent>>

(* A pure read answers the snapshot as it is, also while a commit is in flight. *)
PureRead == /\ cache # None
            /\ answered' = cache
            /\ UNCHANGED <<store, cache, flight, queued, queuedAt, doubt, deed, absent>>

(* The answer that a record is absent, or that the domain holds nothing, taken from
   the whole snapshot. *)
AbsentRead == /\ cache # None
              /\ (flight = "none" \/ AbsentInFlight)
              /\ (~doubt \/ ForgetDoubt)
              /\ absent' = <<cache, store>>
              /\ UNCHANGED <<store, cache, flight, queued, queuedAt, doubt, answered, deed>>

(* Negative control only: a deed done on what a pure read answered. *)
DeedOnRead == /\ ActOnRead /\ answered # None
              /\ deed' = <<answered, store>>
              /\ UNCHANGED <<store, cache, flight, queued, queuedAt, doubt, answered, absent>>

Next == \/ OtherCommit \/ FullRead \/ Send \/ Apply \/ Committed \/ Conflict \/ Unknown
        \/ LateLand \/ LateDrop \/ PureRead \/ AbsentRead \/ DeedOnRead
Spec == Init /\ [][Next]_vars

(* A snapshot at the revision of the store is the content of the store. *)
SnapshotIsStoreAtItsRevision ==
  (cache # None /\ Rev(cache) = Rev(store)) => cache = store

(* A snapshot is always a content the store had: a prefix of what it has now. *)
SnapshotIsAPastContent ==
  cache # None => (Rev(cache) <= Rev(store) /\ cache = SubSeq(store, 1, Rev(cache)))

(* A pure read answers a content the store had. *)
ReadIsAPastContent ==
  answered # None => (Rev(answered) <= Rev(store) /\ answered = SubSeq(store, 1, Rev(answered)))

(* A deed is done only on the content the store had when its commit was applied. *)
DeedOnCurrentContent == deed # None => deed[1] = deed[2]

(* The answer "absent" is the content the store has at that moment. *)
AbsenceIsCurrent == absent # None => absent[1] = absent[2]
=============================================================================
