# Changelog

## v1.0.0

- Initial open-source release of **FavRelay** on Cloudflare Workers + D1 + Static Assets with a Bitwarden-style decoupled architecture.
- **Decoupled Server (`worker/`)**: pure sync API + read-only Web Vault (`/web/`), root `/` redirects to `/web/`, `/healthz` health check, optional `EXTENSION_RELEASES_URL` external link only (no hosted extension archives).
- Security baseline: `PBKDF2-SHA256` 100k iterations + dummy timing protection, SHA-256 hashed session tokens, `HttpOnly; SameSite=Strict` cookies, CSRF origin enforcement, D1 parameterized queries + multi-user isolation, gzip compression with anti-bomb limits, optimistic locking, 20-version history rollback, IP-hash rate limiting, and strict CSP (`script-src 'self'; style-src 'self'`) with zero `innerHTML` and `http:`/`https:`-only clickable bookmarks.
- **Independent Universal Extension (`extension/`)**: zero hardcoded server URLs, `optional_host_permissions` only, self-hosted server URL input at the top of the auth form, compatible with Thorium / Chrome / Edge / Firefox.
