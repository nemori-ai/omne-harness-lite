---------------------------- MODULE WriterLine ----------------------------
(* The writers of the domains that several owners share (the system domain, the domains of the tenants), when they,
   and the readers, want more Workers than there are slots. The slots here are those beside the threads that the
   writers of one owner's domains live on.

   A domain has a writer or not. Several operations of one domain may be under way at once, so a domain that is always
   used never comes to rest. A reader works or rests. A domain that wants a writer while no slot is free waits in line.

   The rules under test:
     - Room = "wait": while a domain waits, a reader at rest gives its slot up; with none at rest, a writer with no
       operation under way; with none such, one writer at work is marked: it starts no new operation, and gives its
       slot up when those under way end. Room = "rest" never marks: it takes only what is at rest;
     - Order = "fifo": a free slot goes to the domain that has waited longest;
     - Cut = FALSE: no reader starts while a domain waits;
     - Kept: how many slots the readers never take;
     - Own = FALSE: an operation that already counts as under way and has not begun yet (it waits for its turn)
       begins at a writer told to leave as well. That writer goes only once such a one ended too, so an operation
       that waited for it to go would wait for itself.

   An operation holds one domain at a time, and waits for no domain while it holds one: so no two wait for each
   other here.

   Properties: no more slots are used than there are (Within); the readers leave the kept ones (Readers); one writer
   at a time is told to leave (OneLeaves); a domain that waits gets a writer in the end (Served). Every bad-*.cfg
   drops one rule and must end in a violation. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Domains, Slots, Kept, MaxOps, Room, Order, Cut, Own

ASSUME /\ Slots \in Nat \ {0} /\ Kept \in 0..Slots /\ MaxOps \in Nat \ {0}
       /\ Room \in {"wait", "rest"} /\ Order \in {"fifo", "any"} /\ Cut \in BOOLEAN
       /\ Own \in BOOLEAN

VARIABLES open,     \* the domains that have a writer
          ops,      \* how many operations of the domain are under way
          asked,    \* the domains one more operation counts as under way at, though it waits for its turn
          leaving,  \* the domains whose writer was told to leave
          line,     \* the domains waiting for a writer, longest first
          working,  \* readers at work
          resting   \* readers at rest

vars == <<open, ops, asked, leaving, line, working, resting>>

InLine == {line[i] : i \in 1..Len(line)}
Used == Cardinality(open) + working + resting
Full == Used >= Slots

Init == /\ open = {} /\ ops = [d \in Domains |-> 0] /\ asked = {} /\ leaving = {} /\ line = <<>>
        /\ working = 0 /\ resting = 0

Want(d) == /\ d \notin open /\ d \notin InLine /\ line' = Append(line, d)
           /\ UNCHANGED <<open, ops, asked, leaving, working, resting>>

Without(i) == [j \in 1..(Len(line) - 1) |-> IF j < i THEN line[j] ELSE line[j + 1]]

\* The operation that waited begins with the writer.
Grant == /\ line # <<>> /\ ~Full
         /\ \E i \in 1..Len(line) : /\ Order = "fifo" => i = 1
                                    /\ open' = open \cup {line[i]}
                                    /\ ops' = [ops EXCEPT ![line[i]] = 1]
                                    /\ line' = Without(i)
         /\ UNCHANGED <<asked, leaving, working, resting>>

Begin(d) == /\ d \in open /\ d \notin leaving /\ ops[d] < MaxOps /\ ops' = [ops EXCEPT ![d] = @ + 1]
            /\ UNCHANGED <<open, asked, leaving, line, working, resting>>

End(d) == /\ ops[d] > 0 /\ ops' = [ops EXCEPT ![d] = @ - 1]
          /\ UNCHANGED <<open, asked, leaving, line, working, resting>>

\* An operation comes and has to wait for its turn; it counts as under way from here on.
Ask(d) == /\ d \in open /\ d \notin leaving /\ d \notin asked /\ asked' = asked \cup {d}
          /\ UNCHANGED <<open, ops, leaving, line, working, resting>>

\* Its turn comes once an operation before it ended.
Turn(d) == /\ d \in asked /\ ops[d] < MaxOps /\ (Own => d \notin leaving)
           /\ asked' = asked \ {d} /\ ops' = [ops EXCEPT ![d] = @ + 1]
           /\ UNCHANGED <<open, leaving, line, working, resting>>

Quiet(d) == ops[d] = 0 /\ d \notin asked
Idle == {d \in open : Quiet(d) /\ d \notin leaving}

\* What a waiting domain has done at once whenever no slot is free and nobody was told to leave yet.
MakeRoom == /\ line # <<>> /\ Full /\ leaving = {}
            /\ IF resting > 0
               THEN resting' = resting - 1 /\ UNCHANGED <<open, leaving>>
               ELSE IF Idle # {}
                    THEN /\ \E d \in Idle : open' = open \ {d}
                         /\ UNCHANGED <<leaving, resting>>
                    ELSE /\ Room = "wait" /\ open # {}
                         /\ \E d \in open : leaving' = {d}
                         /\ UNCHANGED <<open, resting>>
            /\ UNCHANGED <<ops, asked, line, working>>

Leave(d) == /\ d \in leaving /\ Quiet(d) /\ open' = open \ {d} /\ leaving' = {}
            /\ UNCHANGED <<ops, asked, line, working, resting>>

ReaderStarts == /\ ~Full /\ working + resting < Slots - Kept /\ (Cut \/ line = <<>>)
                /\ working' = working + 1 /\ UNCHANGED <<open, ops, asked, leaving, line, resting>>
ReaderRests == /\ working > 0 /\ working' = working - 1 /\ resting' = resting + 1
               /\ UNCHANGED <<open, ops, asked, leaving, line>>
ReaderWorks == /\ resting > 0 /\ working' = working + 1 /\ resting' = resting - 1
               /\ UNCHANGED <<open, ops, asked, leaving, line>>

Next == \/ Grant \/ MakeRoom \/ ReaderStarts \/ ReaderRests \/ ReaderWorks
        \/ \E d \in Domains : Want(d) \/ Begin(d) \/ End(d) \/ Leave(d) \/ Ask(d) \/ Turn(d)

\* An operation ends, one that waited gets its turn, and what the line does at once is done; nothing makes a reader rest or a domain go quiet.
Fairness == /\ WF_vars(Grant) /\ WF_vars(MakeRoom)
            /\ \A d \in Domains : WF_vars(Leave(d)) /\ WF_vars(End(d)) /\ WF_vars(Turn(d))

Spec == Init /\ [][Next]_vars /\ Fairness

Within == Used <= Slots
Readers == working + resting <= Slots - Kept
OneLeaves == Cardinality(leaving) <= 1
Served == \A d \in Domains : (d \in InLine) ~> (d \in open)
=============================================================================
