---------------------------- MODULE TenantWrites ----------------------------
(* One tenant under the daemon. Several worker processes serve it; one of them holds the tenant unit. The holder opens
   the tenant's governance as its provider: it is the writer, and a commit of any process is fenced on its epoch. The
   other processes open the governance read only and keep views of the tenant's shared state (the assets they placed,
   the plugins they follow, the governance they read). A view catches up when a commit notice reaches its process,
   some time after the commit.

   A client calls the front door with calls that name the tenant and no session. A session run on one worker reads
   what its own process shows, and writes through its own process.

   The rules under test:
     - ClaimIsWriter: the process that claims the unit opens the scope as the writer at once, not at a later beat;
     - Fenced: a process that is not the holder commits a write fenced on the holder's epoch instead of refusing it;
     - Resync: the process that committed a write shows it at once in its own views;
     - Adopt: where a run starts, its process first catches its views up with the store;
     - Routing: where the front door sends a call of the client: round robin over the workers, one worker fixed by a
       hash of the tenant, or the holder.

   Properties: no write is refused for want of a writer (NoLostWrite); no read shows less than what its reader wrote
   or saw before (ReadYourWrites). Every bad-*.cfg drops one rule and must end in a violation. *)
EXTENDS Naturals

CONSTANTS Procs, Holder, Hashed, SessionProc, Routing, Fenced, Resync, Adopt, ClaimIsWriter, MaxV

ASSUME Holder \in Procs /\ Hashed \in Procs /\ SessionProc \in Procs
ASSUME Routing \in {"roundrobin", "hash", "holder"}
ASSUME Fenced \in BOOLEAN /\ Resync \in BOOLEAN /\ Adopt \in BOOLEAN /\ ClaimIsWriter \in BOOLEAN

VARIABLES store,      \* the version of the tenant's facts in the storage service
          view,       \* the version each process's views show
          clientSeen, \* the newest version the client was told of: its write answered, or a change it read
          runSeen,    \* the newest version the session run wrote, or was handed with its input
          lost,       \* a write was refused for want of a writer
          stale,      \* a read showed less than its reader had seen
          writer      \* the holder has opened the tenant's scope as the writer

vars == <<store, view, clientSeen, runSeen, lost, stale, writer>>

Init == /\ store = 0 /\ view = [p \in Procs |-> 0] /\ clientSeen = 0 /\ runSeen = 0
        /\ lost = FALSE /\ stale = FALSE
        /\ writer = ClaimIsWriter   \* the unit was just claimed: the writer at once, or only at a later beat

(* Where the front door sends a call of the client that names no session. *)
Targets == CASE Routing = "roundrobin" -> Procs
             [] Routing = "hash"       -> {Hashed}
             [] Routing = "holder"     -> {Holder}

(* A write that arrives at process p: committed while there is a writer, by the holder or fenced from p; else refused. *)
WriteAt(p) ==
  IF writer /\ (p = Holder \/ Fenced)
  THEN /\ store < MaxV
       /\ store' = store + 1
       /\ view' = [view EXCEPT ![Holder] = store + 1,
                               ![p] = IF Resync THEN store + 1 ELSE view[p]]
       /\ lost' = lost
  ELSE /\ lost' = TRUE /\ UNCHANGED <<store, view>>

ClientWrite ==
  \E p \in Targets : /\ WriteAt(p)
                     /\ clientSeen' = IF lost' THEN clientSeen ELSE store'
                     /\ UNCHANGED <<runSeen, stale, writer>>

RunWrite == /\ WriteAt(SessionProc)
            /\ runSeen' = IF lost' THEN runSeen ELSE store'
            /\ UNCHANGED <<clientSeen, stale, writer>>

(* A commit notice reaches a process: its views catch up with the store. *)
Notice == \E p \in Procs : /\ view[p] < store /\ view' = [view EXCEPT ![p] = store]
                           /\ UNCHANGED <<store, clientSeen, runSeen, lost, stale, writer>>

(* The client reads, or is told of a change by the process it reads from. *)
ClientRead == \E p \in Targets : /\ stale' = (stale \/ view[p] < clientSeen)
                                 /\ clientSeen' = IF view[p] > clientSeen THEN view[p] ELSE clientSeen
                                 /\ UNCHANGED <<store, view, runSeen, lost, writer>>

(* The client sends the run an input: what it had seen comes before the run. Where the run starts, its process adopts
   what is current: with Adopt it first catches up with the store. *)
RunStart == /\ runSeen' = IF clientSeen > runSeen THEN clientSeen ELSE runSeen
            /\ view' = IF Adopt THEN [view EXCEPT ![SessionProc] = store] ELSE view
            /\ UNCHANGED <<store, clientSeen, lost, stale, writer>>

(* The run reads what its own process shows. *)
RunRead == /\ stale' = (stale \/ view[SessionProc] < runSeen)
           /\ UNCHANGED <<store, view, clientSeen, runSeen, lost, writer>>

(* The next beat of the tenant's jobs makes the holder the writer. *)
Beat == /\ ~writer /\ writer' = TRUE /\ UNCHANGED <<store, view, clientSeen, runSeen, lost, stale>>

Next == ClientWrite \/ RunWrite \/ Notice \/ ClientRead \/ RunStart \/ RunRead \/ Beat

Spec == Init /\ [][Next]_vars

NoLostWrite == ~lost
ReadYourWrites == ~stale
=============================================================================
