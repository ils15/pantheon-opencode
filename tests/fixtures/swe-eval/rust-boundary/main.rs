// Polyglot SWE-eval fixture: Rust equivalent of the swe-01 token-expiry
// boundary rule (expiry must be strictly after `now`).
//
// Self-contained program with its own assertions: any failure panics and
// exits non-zero. The harness (`runPolyglotTask`) compiles this file with
// `rustc` into a temp binary and runs it. Stdlib only.

fn is_token_valid(raw: &str, now_ms: i64) -> bool {
    let parts: Vec<&str> = raw.split(':').collect();
    if parts.len() != 2 || parts[0].is_empty() {
        return false;
    }
    match parts[1].parse::<i64>() {
        Ok(expires_at) => expires_at > now_ms,
        Err(_) => false,
    }
}

fn main() {
    assert!(is_token_valid("user1:1001", 1000));
    assert!(!is_token_valid("user1:1000", 1000), "expiry at the exact boundary must be rejected");
    assert!(!is_token_valid("user1:999", 1000));
    assert!(!is_token_valid("user1:-5", 0), "negative TTL must be rejected");
    assert!(!is_token_valid("user1:abc", 1000), "malformed timestamp must be rejected");
    assert!(!is_token_valid(":1001", 1000), "empty subject must be rejected");
    assert!(!is_token_valid("user1", 1000), "missing expiry must be rejected");
    println!("rust boundary fixture OK");
}
