# Changelog

## v1.0.0

- Initial open-source release of **FavRelay** on Cloudflare Workers + D1 + Static Assets.
- Multi-user isolated bookmark sync API (`PBKDF2-SHA256` 100k iterations, SHA-256 hashed session tokens, `HttpOnly; SameSite=Strict` cookies, CSRF origin enforcement, D1 rate limiting, gzip compression with bomb protection, optimistic locking, and 20-version history rollback).
- Strict CSP (`script-src 'self'; style-src 'self'`) read-only web reader (`/web/`) with URL scheme allowlist (`http:`/`https:` only clickable) and zero `innerHTML`.
- Dynamic server-origin extension install guide (`/download/`).
- Universal MV3 browser extension (`Thorium` / `Chrome` / `Edge` / `Firefox`) with zero hardcoded server URLs and dynamic `optional_host_permissions`.
