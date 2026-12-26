------------------------------- MODULE Scope -------------------------------
(* One tool call pinned to several roots. Before it takes its environment every root is asked again, and one   *)
(* scope of files is made of the answers. The rule says what may be touched; the scope is written down the way *)
(* FilesScope is (sides, roots left out, what those give back) and has to say the same, for one path and for a *)
(* whole tree. Two layers judge with it: the guard, and the engine under it. Nothing moves here: every state   *)
(* is one choice of roots, marks and settings, and then of answers.                                            *)
(*                                                                                                             *)
(*   /w              A, and A2: a second member that names the same directory                                  *)
(*   /w/m            a plain directory                                                                         *)
(*   /w/m/pkg        B, another instance                                                                       *)
(*   /w/m/pkg/ref    E, one more inside that                                                                   *)
(*   /w/sub          D, a directory of A attached by itself                                                    *)
(*   /out            in no root                                                                                *)
EXTENDS Naturals, FiniteSets, TLC
CONSTANT Bad

Root == {"A", "A2", "B", "D", "E"}
W == "/w"  M == "/w/m"  P == "/w/m/pkg"  F == "/w/m/pkg/ref"  S == "/w/sub"  O == "/out"
Path == {W, M, P, F, S, O}
(* The directories over a path, itself with them. *)
Over == [p \in Path |-> CASE p = W -> {W} [] p = M -> {W, M} [] p = P -> {W, M, P} [] p = F -> {W, M, P, F}
                            [] p = S -> {W, S} [] p = O -> {O}]
Depth == [p \in Path |-> Cardinality(Over[p])]
DirOf == [r \in Root |-> CASE r \in {"A", "A2"} -> W [] r = "B" -> P [] r = "E" -> F [] r = "D" -> S]
Dir(r) == DirOf[r]
Below(d, p) == d \in Over[p]
Eff == {"read", "write"}

VARIABLES pinned, ro, open, stood, asked
vars == <<pinned, ro, open, stood, asked>>
(* open: what the setting for files outside lets this root do anywhere: nothing, read, or both. *)
Settings(R) ==
  LET has(r) == IF r \in R THEN {"none", "read", "both"} ELSE {"none"} IN
  {[A |-> a, A2 |-> "none", B |-> b, D |-> "none", E |-> e] : a \in has("A"), b \in has("B") , e \in has("E") \ {"read"}}
Init == /\ pinned \in SUBSET Root \ {{}} /\ ro \in SUBSET pinned /\ open \in Settings(pinned)
        /\ stood = pinned /\ asked = FALSE
Next == ~asked /\ asked' = TRUE /\ stood' \in SUBSET pinned /\ UNCHANGED <<pinned, ro, open>>
Spec == Init /\ [][Next]_vars

(* ---- The rule ---- *)
Holding(R, p) == {r \in R : Below(Dir(r), p)}
Home(p) == {r \in Holding(pinned, p) : \A q \in Holding(pinned, p) : Depth[Dir(q)] <= Depth[Dir(r)]}
Anywhere(r, e) == open[r] = "both" \/ (e = "read" /\ open[r] = "read")
Grants(r, p, e) == (e = "write" => r \notin ro) /\ (Anywhere(r, e) \/ Below(Dir(r), p))
Rule(R, p, e) == /\ \E r \in R : Grants(r, p, e)
                 /\ Home(p) = {} \/ Home(p) \cap R /= {}
                 /\ e = "write" => Home(p) \cap ro = {}
May(p, e) == Rule(stood, p, e)

(* ---- The scope, as one pure function of the roots and of which of them stand ---- *)
NoLimit == {"anywhere"}
Taking(R, e) == IF e = "write" THEN R \ ro ELSE R
Side(R, e) ==
  LET T == IF Bad = "keeps-its-setting" /\ R /= {} THEN Taking(pinned, e) ELSE Taking(R, e)
  IN IF \E r \in T : Anywhere(r, e) THEN NoLimit ELSE {Dir(r) : r \in T}
Out(R, e) ==
  (IF Bad = "reached-from-outside" THEN {} ELSE {Dir(r) : r \in pinned} \ {Dir(r) : r \in R})
  \cup (IF e = "write" /\ Bad /= "forget-readonly" THEN {Dir(r) : r \in ro} ELSE {})
(* A side with no limit lists no root, so what lies in a root left out and may be used after all is named. *)
Back(R, e) == IF Bad = "read-not-given-back" /\ e = "read" THEN {} ELSE {Dir(r) : r \in Taking(R, e)}
ScopeOf(R) == TLCEval([e \in Eff |-> [side |-> Side(R, e), out |-> Out(R, e), but |-> Back(R, e)]])
Asked == IF Bad = "asks-one-only" /\ Cardinality(pinned) > 1 THEN pinned ELSE stood
Narrow == ScopeOf(Asked)
Ceiling == ScopeOf(pinned)

(* ---- How a scope is read: scopeStanding and excludedBelow of the contract ---- *)
Most(D, p) == LET H == {Depth[d] : d \in D \cap Over[p]} IN IF H = {} THEN 0 ELSE CHOOSE n \in H : \A m \in H : m <= n
Allowed(s, e) == IF s[e].side = NoLimit
                 THEN {b \in s[e].but : \E x \in s[e].out : Below(x, b) /\ x /= b}
                 ELSE s[e].side
Inside(s, p, e) == LET a == Most(Allowed(s, e), p)
                       x == Most(s[e].out, p) IN
                   IF x > 0 /\ x >= a THEN FALSE ELSE a > 0 \/ s[e].side = NoLimit
Whole(s, p, e) == Inside(s, p, e) /\ \A x \in s[e].out : ~Below(p, x)

(* The guard judges the path that was named, one by one; the engine judges where it is when it is opened, and a *)
(* whole tree as one. Both hold the same scope.                                                                *)
Placed == IF Bad = "placed-by-ceiling" THEN Ceiling ELSE Narrow

(* ---- What has to hold: g is what the guard lets through, h the engine, c the ceiling, m what the rule says ---- *)
Said(s) == [p \in Path |-> [e \in Eff |-> Inside(s, p, e)]]
Judged == LET n == Narrow
              q == Placed IN
          TLCEval([g |-> TLCEval(Said(n)), h |-> TLCEval(Said(q)), c |-> TLCEval(Said(Ceiling)), n |-> n, q |-> q,
                   m |-> TLCEval([p \in Path |-> [e \in Eff |-> May(p, e)]])])
(* The scope says what the rule says: not more, and not less. *)
Says(j) == j.g = j.m
(* Also when a directory on the way was turned to somewhere else after the guard had judged. *)
Turned(j) == \A n, r \in Path, e \in Eff : j.g[n][e] /\ j.h[r][e] => j.m[r][e]
(* What takes a tree (remove, move, search) takes it only when all of it may be taken. *)
Trees(j) == \A p \in Path, e \in Eff : (j.g[p][e] /\ Whole(j.q, p, e)) <=> \A q \in Path : Below(p, q) => j.m[q][e]
Kept(j) == \A p \in Path : j.g[p]["write"] => Home(p) \cap ro = {}
Wider(j) == \E p \in Path, e \in Eff : j.g[p][e] /\ ~j.c[p][e]
(* With one root it is what it was: all that was pinned, or nothing at all. *)
OneRoot(j) == Cardinality(pinned) = 1 => j.g = IF stood = {} THEN [p \in Path |-> [e \in Eff |-> FALSE]] ELSE j.c

SaysTheRule == asked => Says(Judged)
TurnedInBetween == asked => Turned(Judged)
WholeTrees == asked => Trees(Judged)
ReadOnlyKept == asked => Kept(Judged)
AllHold == asked => LET j == Judged IN Says(j) /\ Turned(j) /\ Trees(j) /\ Kept(j) /\ ~Wider(j) /\ OneRoot(j)

(* Witness: a root is left out, one inside it stands, and what may be written is not nothing. *)
NoneInsideOneLeftOut == asked => ~("B" \in pinned \ stood /\ "E" \in stood /\ May(F, "write") /\ ~May(P, "read"))
=============================================================================
