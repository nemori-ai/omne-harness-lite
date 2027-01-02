"""The finite reference relation of permission evaluation (HJ0), never production conformance.

The oracle is a relation over candidates: it returns every result that set membership and the
dominance clauses permit. `oracle-cases.py` emits its expectations for the production evaluator.
"""
from dataclasses import dataclass

VALUES = ('deny', 'ask', 'auto')
SUBSETS = tuple(frozenset(v for i, v in enumerate(VALUES) if mask & (1 << i))
                for mask in range(8))
PICKS = (None,) + VALUES
# Fixtures declare both strictness and distances. No numeric enum distance exists.
UNIFORM = ((0, 1, 2), (1, 0, 1), (2, 1, 0))
NONUNIFORM = ((0, 1, 4), (1, 0, 3), (4, 3, 0))


@dataclass(frozen=True)
class Basis:
    external: frozenset | None = frozenset(VALUES)
    locks: tuple = ()
    picks: tuple = ('deny', None, None, None)  # default, organization, tenant, session
    prohibitions: tuple = (False, False, False)
    missing: tuple = ()
    distances: tuple | None = UNIFORM
    strict_order: tuple = VALUES
    valid: bool = True
    let_through: bool = False


def governed_relation(basis, governed):
    """What the four layers alone come to within their own locks; an external bound has no part here."""
    legal = frozenset(i for i in range(4) if basis.picks[i] in governed)
    if legal:
        return frozenset(value for value in governed
                         if any(basis.picks[i] == value and all(j <= i for j in legal)
                                for i in legal))
    selected = frozenset(i for i in range(4) if basis.picks[i] is not None)
    if not selected or basis.distances is None or basis.strict_order is None:
        return None
    # A candidate wins iff no governed candidate dominates it by declared distance
    # and, for equal distance, by declared strictness. This is not the scan below.
    anchors = {basis.picks[i] for i in selected if all(j <= i for j in selected)}
    return frozenset(value for value in governed for anchor in anchors
                     if not any(
                         basis.distances[VALUES.index(other)][VALUES.index(anchor)] <
                         basis.distances[VALUES.index(value)][VALUES.index(anchor)] or
                         (basis.distances[VALUES.index(other)][VALUES.index(anchor)] ==
                          basis.distances[VALUES.index(value)][VALUES.index(anchor)] and
                          basis.strict_order.index(other) < basis.strict_order.index(value))
                         for other in governed))


def permission_relation(basis):
    """Return all results permitted by set membership and dominance clauses.

    What a person let through for the one who acts turns an effective result into the least strict
    value, where every layer and bound admits that value and the session says nothing of its own.
    It never turns a denied, an unavailable or an invalid result into another.
    """
    results = layered_relation(basis)
    if not basis.let_through or basis.picks[3] is not None or basis.strict_order is None \
            or basis.distances is None:
        return results
    widest = frozenset(v for v in VALUES
                       if all(basis.strict_order.index(o) <= basis.strict_order.index(v) for o in VALUES))
    return frozenset(
        ('effective', value, result[2]) if result[0] == 'effective' and value in result[2] else result
        for result in results for value in widest)


def layered_relation(basis):
    if not basis.valid:
        return frozenset({('invalid-input',)})
    bounds = tuple(b for b in (basis.external,) + basis.locks if b is not None)
    allowed = frozenset(v for v in VALUES if all(v in bound for bound in bounds))
    if any(basis.prohibitions):
        return frozenset({('denied', 'active-prohibition')})
    if not allowed:
        return frozenset({('denied', 'empty-bound')})
    if basis.missing or basis.external is None or None in basis.locks:
        return frozenset({('unavailable', 'required-source')})
    governed = frozenset(v for v in VALUES if all(v in lock for lock in basis.locks))
    reached = governed_relation(basis, governed)
    if reached is None:
        return frozenset({('unavailable', 'comparison')})
    results = set()
    for value in reached:
        if value in allowed:
            results.add(('effective', value, tuple(sorted(allowed))))
            continue
        if basis.distances is None or basis.strict_order is None:
            results.add(('unavailable', 'comparison'))
            continue
        # An external bound only takes away: what it does not admit gives way to the
        # least strict value it admits that is stricter, never to a looser one.
        stricter = frozenset(v for v in allowed
                             if basis.strict_order.index(v) < basis.strict_order.index(value))
        kept = frozenset(v for v in stricter
                         if all(basis.strict_order.index(o) <= basis.strict_order.index(v)
                                for o in stricter))
        results |= {('effective', v, tuple(sorted(allowed))) for v in kept}
        if not stricter:
            results.add(('denied', 'empty-bound'))
    return frozenset(results)
