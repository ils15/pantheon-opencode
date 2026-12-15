#!/usr/bin/env python3
"""Polyglot SWE-eval fixture: Python equivalent of swe-01-token-expiry-boundary.

Self-contained program with its own boundary assertions. Exit 0 means every
assertion held; any failure raises AssertionError and exits non-zero. The
harness (`runPolyglotTask`) is the only intended caller.
"""

def is_token_valid(raw, now_ms):
    parts = str(raw or "").split(":")
    if len(parts) != 2 or not parts[0]:
        return False
    try:
        expires_at = int(parts[1])
    except ValueError:
        return False
    return expires_at > now_ms


def main():
    assert is_token_valid("user1:1001", 1000) is True
    assert is_token_valid("user1:1000", 1000) is False, "expiry at the exact boundary must be rejected"
    assert is_token_valid("user1:999", 1000) is False
    assert is_token_valid("user1:-5", 0) is False, "negative TTL must be rejected"
    assert is_token_valid("user1:abc", 1000) is False, "malformed timestamp must be rejected"
    assert is_token_valid(":1001", 1000) is False, "empty subject must be rejected"
    assert is_token_valid("user1", 1000) is False, "missing expiry must be rejected"
    print("python token-expiry fixture OK")


if __name__ == "__main__":
    main()
