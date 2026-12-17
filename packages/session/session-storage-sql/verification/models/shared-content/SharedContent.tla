--------------------------- MODULE SharedContent ---------------------------
(* The shared content of one tenant domain of the Session storage, on a store
   whose commands have a bounded size. A content has no bound, so it is cut into
   pieces. A piece is a blob keyed by its own digest, so two contents can share a
   piece. The pieces go to the store in several commits before the commit of the
   record that names the content. The rule under check:

     A piece is stored once per digest; storing a piece that is present changes
     nothing. A stored piece carries a pending mark and the writer generation
     that stored it. The record commit is one transaction: it names the content
     only when every piece of the content is present, and it clears the pending
     mark of those pieces. An attempt whose record commit is refused deletes its
     pieces that are still pending. The first open of the tenant domain by a new
     writer generation deletes the pending pieces of earlier generations.

   Several writers (sessions, commits) of one writer generation write at the same
   time, also while the sweep runs. A crash ends the writer generation and every
   attempt in flight; the store stays. *)
EXTENDS Naturals, Sequences

CONSTANTS Writers,           \* writers of one writer generation, for example {"w1", "w2"}
          MaxCrashes,        \* writer generations after the first
          MaxRefusals,       \* record commits refused for a reason other than a missing piece
          NameEarly,         \* negative control: the record commit does not wait for the last piece
          SweepIgnoresClaim, \* negative control: the sweep does not look at the pending mark
          SweepIgnoresGeneration, \* negative control: the sweep also deletes the pending pieces of
                                  \* the current generation
          CopyPerWriter      \* negative control: each writer keeps its own copy of a piece

\* Two contents that share the piece p2.
Layout == [c1 |-> <<"p1", "p2">>, c2 |-> <<"p3", "p2">>]
Contents == DOMAIN Layout
PiecesOf(c) == {Layout[c][i] : i \in DOMAIN Layout[c]}
Pieces == UNION {PiecesOf(c) : c \in Contents}
\* The pieces the record commit looks for.
Required(c) == IF NameEarly THEN {Layout[c][i] : i \in 1..(Len(Layout[c]) - 1)} ELSE PiecesOf(c)

VARIABLES blobs,      \* set of [owner, digest, generation, pending]: the stored pieces
          named,      \* the contents that a committed record names
          writer,     \* writer -> [phase, content]: the attempt in flight
          generation, \* the current writer generation
          swept,      \* whether the current writer generation finished its sweep
          refusals

vars == <<blobs, named, writer, generation, swept, refusals>>

Idle == [phase |-> "idle", content |-> "c1"]
Owner(w) == IF CopyPerWriter THEN w ELSE "domain"
Stored(w, p) == \E b \in blobs : b.owner = Owner(w) /\ b.digest = p
Present(p) == \E b \in blobs : b.digest = p

Init == /\ blobs = {} /\ named = {} /\ writer = [w \in Writers |-> Idle]
        /\ generation = 0 /\ swept = FALSE /\ refusals = 0

(* A writer begins an attempt to name a content. *)
Begin(w) ==
  /\ writer[w].phase = "idle"
  /\ \E c \in Contents : writer' = [writer EXCEPT ![w] = [phase |-> "writing", content |-> c]]
  /\ UNCHANGED <<blobs, named, generation, swept, refusals>>

(* One commit stores one piece that is not present. Storing a piece that is present changes
   nothing, so it is a stuttering step. *)
StoreBlob(w, p) ==
  /\ writer[w].phase = "writing"
  /\ p \in PiecesOf(writer[w].content)
  /\ ~Stored(w, p)
  /\ blobs' = blobs \cup {[owner |-> Owner(w), digest |-> p, generation |-> generation, pending |-> TRUE]}
  /\ UNCHANGED <<named, writer, generation, swept, refusals>>

(* The record commit: one transaction. When a piece is missing the commit stops with a named
   answer and changes nothing; the writer stores the piece again. *)
Publish(w) ==
  LET c == writer[w].content IN
  /\ writer[w].phase = "writing"
  /\ \A p \in Required(c) : Stored(w, p)
  /\ named' = named \cup {c}
  /\ blobs' = {IF b.owner = Owner(w) /\ b.digest \in PiecesOf(c) THEN [b EXCEPT !.pending = FALSE] ELSE b
                : b \in blobs}
  /\ writer' = [writer EXCEPT ![w] = Idle]
  /\ UNCHANGED <<generation, swept, refusals>>

(* The record commit is refused for good, for a reason of the session. *)
Refused(w) ==
  /\ writer[w].phase = "writing" /\ refusals < MaxRefusals
  /\ refusals' = refusals + 1
  /\ writer' = [writer EXCEPT ![w].phase = "discarding"]
  /\ UNCHANGED <<blobs, named, generation, swept>>

(* The refused attempt deletes its pieces that are still pending. *)
Discard(w) ==
  /\ writer[w].phase = "discarding"
  /\ blobs' = {b \in blobs : ~(b.owner = Owner(w) /\ b.digest \in PiecesOf(writer[w].content) /\ b.pending)}
  /\ writer' = [writer EXCEPT ![w] = Idle]
  /\ UNCHANGED <<named, generation, swept, refusals>>

(* An open of the tenant domain by the current writer generation. The sweep can run again in the
   same generation, for example when an earlier one did not finish. *)
Sweep ==
  /\ blobs' = {b \in blobs : ~(/\ b.generation < generation \/ SweepIgnoresGeneration
                               /\ b.pending \/ SweepIgnoresClaim)}
  /\ swept' = TRUE
  /\ UNCHANGED <<named, writer, generation, refusals>>

(* The process crashes: the next writer generation starts, every attempt in flight is forgotten. *)
Crash ==
  /\ generation < MaxCrashes
  /\ generation' = generation + 1
  /\ writer' = [w \in Writers |-> Idle]
  /\ swept' = FALSE
  /\ UNCHANGED <<blobs, named, refusals>>

Next == \/ Sweep \/ Crash
        \/ \E w \in Writers : \/ Begin(w) \/ Publish(w) \/ Refused(w) \/ Discard(w)
                              \/ \E p \in Pieces : StoreBlob(w, p)

Spec == Init /\ [][Next]_vars
        /\ \A w \in Writers : /\ WF_vars(Publish(w)) /\ WF_vars(Discard(w))
                              /\ \A p \in Pieces : WF_vars(StoreBlob(w, p))

(* Safety. *)
\* Every piece of a content that a record names is present.
NamedComplete == \A c \in named : \A p \in PiecesOf(c) : Present(p)
\* While no attempt is in flight and the sweep of the generation is done, no piece is pending.
NoOrphanAtRest ==
  (swept /\ \A w \in Writers : writer[w].phase = "idle") => \A b \in blobs : ~b.pending
\* A piece is stored once, whoever stores it and however often.
OneCopy == \A a, b \in blobs : a.digest = b.digest => a = b
\* No step deletes a piece of a content that a record names.
NamedKept == [][\A c \in named : \A p \in PiecesOf(c) : Present(p) => Present(p)']_vars

(* Liveness: every attempt ends, named or discarded. *)
Decided == \A w \in Writers : writer[w].phase # "idle" ~> writer[w].phase = "idle"
=============================================================================
