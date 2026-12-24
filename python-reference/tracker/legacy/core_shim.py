"""Stand-ins for the two `core.*` imports used by the original parser module.

In the original project these lived in core/exceptions.py and core/error_handler.py.
Only what the parsers need is provided here:

* ParsingError: raised with a user-readable message when a statement can't be read.
* safe_execute: in the original it presumably wrapped errors for the web layer.
  Here it returns the function unchanged, so errors surface to the caller and the
  importer can show them (a wrong PDF password must never be swallowed).
"""

from __future__ import annotations


class ParsingError(Exception):
    """A statement could not be parsed. The message is safe to show to the user."""


def safe_execute(func):
    return func
