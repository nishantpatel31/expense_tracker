"""Parser registry. A parser is looked up by the key stored on the account."""

from __future__ import annotations

from tracker.parsers.base import StatementParser

_REGISTRY: dict[str, StatementParser] = {}


def register(parser: StatementParser) -> StatementParser:
    _REGISTRY[parser.key.upper()] = parser
    return parser


def get_parser(key: str) -> StatementParser:
    try:
        return _REGISTRY[key.strip().upper()]
    except KeyError:
        raise KeyError(
            f"No parser registered for '{key}'. Available: {', '.join(available()) or 'none'}"
        ) from None


def available() -> list[str]:
    return sorted(_REGISTRY)


# Importing the adapter registers the parsers that wrap the original code.
from tracker.parsers import legacy_adapter  # noqa: E402,F401
