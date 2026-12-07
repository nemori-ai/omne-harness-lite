------------------------------ MODULE ClosedKeep ------------------------------
(* The closed items of one execution, and the copy a provider keeps of them across
   calls. The store never changes the body of a closed item. A publication can drop
   the content of an item, or reclaim the execution: then the store holds none of
   its items. Every publication advances the head of the session's records. The
   provider knows a head: its own publications confirm it, and at the start of a
   call it reads the head again when another writer may have published.

   The copy answers "held" for an item without a read. Within one call that answer
   stands for the head the call started at: a later publication of another writer
   is fenced by the head the call's publication names. So the property is stated
   at the moments the provider's head is the store's head. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Items,          \* the keys of the execution's items
          MaxHead,        \* bound of the head
          ClearOnForeign, \* control: a call that finds a later head drops the copy
          ForgetSettled,  \* control: the provider's own reclaim drops the copy of that execution
          KeepContent     \* negative control: the copy also keeps the content of an item

VARIABLES stored,   \* the closed items the store holds
          content,  \* the items whose content the store holds
          head,     \* the head of the store
          known,    \* the head the provider knows
          kept,     \* the items the copy holds
          keptContent \* the items whose content the copy holds

vars == <<stored, content, head, known, kept, keptContent>>

Init == /\ stored = {} /\ content = {} /\ head = 0 /\ known = 0
        /\ kept = {} /\ keptContent = {}

(* A publication of the provider is conditional on the head it knows. *)
Own == known = head /\ head < MaxHead

(* It closes an item, with or without content. *)
OwnClose(i, withContent) ==
  /\ Own /\ i \notin stored
  /\ stored' = stored \cup {i}
  /\ content' = IF withContent THEN content \cup {i} ELSE content
  /\ head' = head + 1 /\ known' = head + 1
  /\ UNCHANGED <<kept, keptContent>>

(* It drops the content of an item. *)
OwnRelease(i) ==
  /\ Own /\ i \in content
  /\ content' = content \ {i}
  /\ head' = head + 1 /\ known' = head + 1
  /\ UNCHANGED <<stored, kept, keptContent>>

(* It settles the execution: the store reclaims every item. *)
OwnSettle ==
  /\ Own
  /\ stored' = {} /\ content' = {}
  /\ head' = head + 1 /\ known' = head + 1
  /\ kept' = IF ForgetSettled THEN {} ELSE kept
  /\ keptContent' = IF ForgetSettled THEN {} ELSE keptContent

(* Another writer, or a publication of the provider whose answer was lost, lands. *)
ForeignClose(i) ==
  /\ head < MaxHead /\ i \notin stored
  /\ stored' = stored \cup {i} /\ head' = head + 1
  /\ UNCHANGED <<content, known, kept, keptContent>>

ForeignSettle ==
  /\ head < MaxHead
  /\ stored' = {} /\ content' = {} /\ head' = head + 1
  /\ UNCHANGED <<known, kept, keptContent>>

ForeignRelease(i) ==
  /\ head < MaxHead /\ i \in content
  /\ content' = content \ {i} /\ head' = head + 1
  /\ UNCHANGED <<stored, known, kept, keptContent>>

(* A call starts: the provider reads the head when it may have moved. *)
Sync == /\ known # head
        /\ known' = head
        /\ kept' = IF ClearOnForeign THEN {} ELSE kept
        /\ keptContent' = IF ClearOnForeign THEN {} ELSE keptContent
        /\ UNCHANGED <<stored, content, head>>

(* A call reads an item the store holds and keeps it, without its content. *)
Fetch(i) == /\ i \in stored
            /\ kept' = kept \cup {i}
            /\ keptContent' = IF KeepContent /\ i \in content THEN keptContent \cup {i}
                              ELSE keptContent
            /\ UNCHANGED <<stored, content, head, known>>

(* The copy is bounded: it may let any item go. *)
Evict(i) == /\ i \in kept
            /\ kept' = kept \ {i} /\ keptContent' = keptContent \ {i}
            /\ UNCHANGED <<stored, content, head, known>>

Next == \/ \E i \in Items, c \in BOOLEAN : OwnClose(i, c)
        \/ \E i \in Items : OwnRelease(i) \/ ForeignClose(i) \/ ForeignRelease(i) \/ Fetch(i) \/ Evict(i)
        \/ OwnSettle \/ ForeignSettle \/ Sync
Spec == Init /\ [][Next]_vars

TypeOK == /\ stored \subseteq Items /\ content \subseteq stored
          /\ kept \subseteq Items /\ keptContent \subseteq kept
          /\ head \in 0..MaxHead /\ known \in 0..MaxHead /\ known <= head

(* When the provider is at the store's head, every item the copy answers is held. *)
KeptIsHeld == known = head => kept \subseteq stored

(* ... and no content it lends was dropped. *)
LentContentIsHeld == known = head => keptContent \subseteq content
=============================================================================
