"""Money is stored as integer paise, never floats.

0.1 + 0.2 != 0.3 in floating point, and a balance-chain check that compares
amounts exactly can't tolerate that. Integers make the chain check exact.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal


def to_paise(value) -> int | None:
    """Convert rupees (float, str or Decimal) to integer paise. None stays None."""
    if value is None:
        return None
    rupees = Decimal(str(value))
    return int((rupees * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def format_inr(paise: int | None) -> str:
    """Format paise as ₹ with Indian digit grouping, e.g. ₹12,34,567.50."""
    if paise is None:
        return "n/a"
    sign = "-" if paise < 0 else ""
    rupees, ps = divmod(abs(paise), 100)
    digits = str(rupees)
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ",".join(groups + [tail])
    return f"{sign}₹{digits}.{ps:02d}"
