----------------------------- MODULE MC -----------------------------
EXTENDS CopyLanding
E(i, b, p) == [id |-> i, by |-> b, path |-> p]
TwoCopies == {"a", "b"}
OneCopy == {"a"}
TwoPaths == {"p", "q"}
Small == {E("a1", "a", "p"), E("a2", "a", "q"), E("m1", "person", "p"), E("a1x", "a", "p")}
Pair == {E("a1", "a", "p"), E("a2", "a", "q"), E("b1", "b", "p"), E("b1x", "b", "p"), E("a1x", "a", "p"), E("m1", "person", "q")}
PairQ == {E("a1", "a", "p"), E("b1", "b", "q"), E("b1x", "b", "q"), E("a1x", "a", "p"), E("m1", "person", "p")}
Tiny == {E("a1", "a", "p"), E("m1", "person", "p")}
TinyTwo == {E("a1", "a", "p"), E("a2", "a", "q"), E("m1", "person", "q")}
None == {}
AgentsClash == {{"a1", "b1"}}
PersonClash == {{"a1", "m1"}}
AgentsBreak == {{"a1", "b1"}}
AgainSmall == [i \in {"a1"} |-> "a1x"]
AgainPair == [i \in {"a1", "b1"} |-> IF i = "a1" THEN "a1x" ELSE "b1x"]
=====================================================================
