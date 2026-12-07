---------------------------- MODULE CacheMarks ----------------------------
(* Where one chain of requests puts its cache marks, against an upstream that caches by
   explicit marks (the Anthropic Messages semantics as measured through the gateway on
   2026-12-07).

   A request is a sequence of blocks. Block 1 is the tool declarations, block 2 the system
   prompt, the rest is the history. The upstream keeps entries; an entry is a prefix of some
   request, with a lifetime class and an expiry. A mark with class c at position m finds the
   longest live entry that ends in m, m-1, ..., m-Reach+1, equals the request up to there, and
   has a class that c may read: a short mark reads both classes, a long mark reads only long
   entries. The request reads the longest entry that any of its marks finds. Each mark beyond
   the part read writes an entry. A mark inside the part read creates an entry there too
   (measured). Whether it renews a live one is the constant InnerRenew.

   The sender is the engine: it knows the request, and it keeps a ledger of the positions it
   marked in this chain. Bugs names one defect at a time; each bad-*.cfg must end in a violation. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  MaxLen,     \* longest request, in blocks
  MaxAdd,     \* most blocks one step adds
  MaxIds,     \* how many different blocks the run may make
  MaxTime,    \* the clock stops here
  Reach,      \* a mark looks at this many positions, itself included
  Guard,      \* the sender marks the previous tail when more than Guard blocks came after it
  ShortTtl, LongTtl,
  Slots,      \* marks one request may carry
  TailClass,  \* the lifetime class this chain writes its history with: "short" or "long"
  InnerRenew, \* TRUE when a mark inside the part read renews the entry it stands on
  Bugs

Bug(b) == b \in Bugs
Classes == {"short", "long"}
Ttl(c) == IF c = "long" THEN LongTtl ELSE ShortTtl
Max(S) == CHOOSE x \in S : \A y \in S : y <= x
Min(S) == CHOOSE x \in S : \A y \in S : x <= y
Tools == 1
System == 2

VARIABLES
  blocks,    \* the request the chain would send now
  nextId,
  phase,     \* "ready": the request ends with new input; "sent": it waits for the reply
  prev,      \* the blocks of the request sent last (<< >> before the first)
  ledger,    \* what the sender marked: records [pos, cls, at], positions in prev
  entries,   \* the upstream: records [pre, cls, exp]
  now,
  read,      \* blocks the last request read
  best,      \* the longest live entry the last request could have read
  shared,    \* blocks the last request had in common with the one before it
  lastAt,    \* when the last request went out
  gap        \* the time between the last request and the one before it

vars == <<blocks, nextId, phase, prev, ledger, entries, now, read, best, shared, lastAt, gap>>

Prefix(s, n) == SubSeq(s, 1, n)
IsPrefix(p, s) == Len(p) <= Len(s) /\ Prefix(s, Len(p)) = p
Common(a, b) ==
  LET same == {n \in 0..(IF Len(a) < Len(b) THEN Len(a) ELSE Len(b)) : Prefix(a, n) = Prefix(b, n)}
  IN Max(same)

Live(e) == e.exp > now
Reads(c, e) == c = "short" \/ e.cls = "long"

(* The longest live entry a mark of class c at position m finds. 0 when it finds none. *)
Found(m, c) ==
  LET low == IF m > Reach THEN m - Reach + 1 ELSE 1
      hits == {p \in low..m : \E e \in entries : Live(e) /\ Reads(c, e) /\ e.pre = Prefix(blocks, p)}
  IN IF hits = {} THEN 0 ELSE Max(hits)

(* What the sender believes is still cached of the part it shares with the last request. *)
Believed(limit) ==
  {l \in ledger : l.pos <= limit /\ l.at + Ttl(l.cls) > now /\ Reads(TailClass, l)}

(* The marks of this request: a set of [pos, cls]. *)
Marks ==
  LET len == Len(blocks)
      keep == Common(prev, blocks)
      added == len - keep
      extends == prev # << >> /\ keep = Len(prev)
      tail == {[pos |-> len, cls |-> TailClass]}
      guard == IF extends /\ ~Bug("no-guard")
                  /\ added > (IF Bug("guard-too-wide") THEN Reach ELSE Guard)
               THEN {[pos |-> keep, cls |-> TailClass]} ELSE {}
      system == IF Bug("no-system-mark") THEN {} ELSE {[pos |-> System, cls |-> "long"]}
      tools == IF Bug("no-tools-mark") THEN {} ELSE {[pos |-> Tools, cls |-> "long"]}
      \* After a rewrite inside the history: stand on the last marked position that survived.
      known == {l \in Believed(keep) : l.pos > System}
      anchor == IF prev # << >> /\ keep < Len(prev) /\ known # {} /\ ~Bug("no-anchor")
                THEN LET at == Max({l.pos : l \in known})
                     IN {[pos |-> at, cls |-> TailClass]}
                ELSE {}
      wanted == tail \cup guard \cup system \cup anchor \cup tools
      \* Priority when the slots run out: tail, guard, system, anchor, tools.
      ranked == <<tail, guard, system, anchor, tools>>
      Take[i \in 0..5] ==
        IF i = 0 THEN {}
        ELSE LET got == Take[i - 1]
                 more == {m \in ranked[i] : \A g \in got : g.pos # m.pos}
             IN IF Cardinality(got) + Cardinality(more) <= Slots THEN got \cup more ELSE got
  IN IF Bug("no-priority") THEN wanted ELSE Take[5]

ReadOf(marks) == Max({Found(m.pos, m.cls) : m \in marks} \cup {0})

BestOf ==
  LET fits == {Len(e.pre) : e \in {x \in entries : Live(x) /\ Reads(TailClass, x) /\ IsPrefix(x.pre, blocks)}}
  IN Max(fits \cup {0})

Send ==
  /\ phase = "ready"
  /\ LET marks == Marks
         got == ReadOf(marks)
         inner == {m \in marks : m.pos <= got}
         outer == {m \in marks : m.pos > got}
         hit == {e \in entries : Live(e) /\ e.pre = Prefix(blocks, got)}
         renewed == {e \in entries : Live(e) /\ \E m \in inner : e.pre = Prefix(blocks, m.pos)}
         touch == hit \cup (IF InnerRenew THEN renewed ELSE {})
         kept == {e \in entries : e \notin touch}
         again == {[pre |-> e.pre, cls |-> e.cls, exp |-> now + Ttl(e.cls)] : e \in touch}
         made == {[pre |-> Prefix(blocks, m.pos), cls |-> m.cls, exp |-> now + Ttl(m.cls)] :
                    m \in {x \in inner \cup outer :
                             ~\E e \in entries : Live(e) /\ e.pre = Prefix(blocks, x.pos) /\ e.cls = x.cls}}
         keep == Common(prev, blocks)
         old == {l \in ledger : l.pos <= keep /\ ~\E m \in marks : m.pos = l.pos}
         \* The sender renews its belief only for what it knows the upstream renews.
         sure == {m \in marks : m.pos > got \/ m.pos = got \/ InnerRenew
                                \/ ~\E l \in ledger : l.pos = m.pos /\ l.pos <= keep}
         stale == {l \in ledger : l.pos <= keep /\ \E m \in marks \ sure : m.pos = l.pos}
     IN /\ read' = got
        /\ best' = BestOf
        /\ shared' = IF prev = << >> THEN 0 ELSE keep
        /\ entries' = {e \in kept \cup again \cup made : e.exp > now}
        /\ ledger' = old \cup stale \cup {[pos |-> m.pos, cls |-> m.cls, at |-> now] : m \in sure}
        /\ prev' = blocks
  /\ gap' = now - lastAt
  /\ lastAt' = now
  /\ phase' = "sent"
  /\ UNCHANGED <<blocks, nextId, now>>

Fresh(n) == [i \in 1..n |-> nextId + i - 1]

(* The reply and the new input arrive: the history only grows. *)
Grow(n) ==
  /\ phase = "sent"
  /\ Len(blocks) + n <= MaxLen
  /\ nextId + n <= MaxIds
  /\ blocks' = blocks \o Fresh(n)
  /\ nextId' = nextId + n
  /\ phase' = "ready"
  /\ UNCHANGED <<prev, ledger, entries, now, read, best, shared, lastAt, gap>>

(* Something rewrites the request from position p on: compaction (p = 3), an image cut or a
   dropped reasoning state (p inside the history), a changed system prompt (p = 2). *)
Rewrite(p) ==
  /\ phase = "sent"
  /\ p \in System..Len(blocks)
  /\ LET n == IF p = System THEN 2 ELSE 1
     IN /\ nextId + n <= MaxIds
        /\ blocks' = Prefix(blocks, p - 1) \o Fresh(n)
        /\ nextId' = nextId + n
  /\ phase' = "ready"
  /\ UNCHANGED <<prev, ledger, entries, now, read, best, shared, lastAt, gap>>

Tick ==
  /\ now < MaxTime
  /\ now' = now + 1
  /\ UNCHANGED <<blocks, nextId, phase, prev, ledger, entries, read, best, shared, lastAt, gap>>

Init ==
  /\ blocks = <<1, 2, 3>>
  /\ nextId = 4
  /\ phase = "ready"
  /\ prev = << >>
  /\ ledger = {}
  /\ entries = {}
  /\ now = 0
  /\ read = 0
  /\ best = 0
  /\ shared = 0
  /\ lastAt = 0
  /\ gap = 0

Next ==
  \/ Send
  \/ \E n \in 1..MaxAdd : Grow(n)
  \/ \E p \in System..MaxLen : Rewrite(p)
  \/ Tick

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ phase \in {"ready", "sent"}
  /\ Len(blocks) \in 3..MaxLen
  /\ now \in 0..MaxTime
  /\ read \in 0..MaxLen
  /\ best \in 0..MaxLen

(* A request never carries more marks than the upstream accepts, and long marks come first. *)
MarksLegal ==
  phase = "ready" =>
    LET marks == Marks
    IN /\ Cardinality(marks) <= Slots
       /\ \A a, b \in marks : a.pos < b.pos /\ a.cls = "short" => b.cls = "short"

(* Every request reads the longest live entry that is a prefix of it. *)
ReadsTheBest == phase = "sent" => read = best

(* The last request, when it is still cached, is read in full by the request that extends it. *)
ExtensionReadsAll ==
  phase = "sent" /\ shared > 0 /\ best >= shared => read >= shared

(* The tools and the system prompt outlive a rewrite of the history, and the tools outlive a
   rewrite of the system prompt, for as long as the chain keeps sending within the long lifetime. *)
StaticSurvives ==
  phase = "sent" /\ shared >= System /\ gap < LongTtl => read >= System

ToolsSurvive ==
  phase = "sent" /\ shared >= Tools /\ gap < LongTtl => read >= Tools

=============================================================================
