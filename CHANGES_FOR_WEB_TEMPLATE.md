# Changes to port back to `toPrompt-web-sandbox-template`

These were made in the game template but apply to the shared base.

1. **`src/lib/db.ts` no longer throws at import time.** The `MONGODB_URI` check moved inside `connectDB()`, so any
   file can import it (builds, tests, type generation) without the env var. A failed connect also clears the cached
   promise so the next call can retry. The `any` casts were replaced by a typed `globalThis` cache.
2. **`src/lib/auth.ts` has no hard-coded fallback secret.** `getSecret()` is resolved lazily: in production a missing
   `JWT_SECRET` throws; in development it uses a random per-process secret and `console.warn`s once.
3. **Package manager: pnpm.** `package-lock.json` removed, `pnpm-lock.yaml` committed; `pnpm.onlyBuiltDependencies`
   allows `esbuild` and `sharp` install scripts.
4. **Removed unused deps:** `daisyui` (clashes with shadcn styling) and `@toprompt/next-error-bridge` (the layout uses
   the inline error-bridge script).
5. **Lint passes.** The template failed `pnpm lint` out of the box (10 errors). Fixes:
   - `eslint.config.mjs` ignores `src/components/ui/**` (vendored shadcn, not edited by hand) and allows `_`-prefixed
     unused args/vars.
   - `src/hooks/use-mobile.ts` rewritten with `useSyncExternalStore` (no setState in an effect).
   - `src/app/api/health/route.ts`: `any` → `Record<string, unknown>`, unused catch binding removed.
6. **Favicon 404.** The template had no icon, so every page load logged a 404 `console.error` (which the error bridge
   forwards to the builder). Added `src/app/icon.svg`.
7. **Sandbox resilience: Turbopack persistent-cache panic.** Seen twice in this repo with Next 16.1.6:
   ```
   FATAL: An unexpected Turbopack error occurred. … Failed to write app endpoint /page
   thread 'tokio-runtime-worker' panicked at turbopack/crates/turbo-persistence/src/static_sorted_file.rs:586:26:
   slice index starts at 14654156 but ends at 5734769
   ```
   After it, every request to the dev server fails until the cache is cleared. Both times it happened inside a
   running session right after a dev server was killed mid-write or many files were rewritten at once (exactly what
   an AI generator does). It could not be reproduced on demand: Turbopack validates and resets a damaged cache at
   startup (a saved copy and deliberately truncated `.sst` files both started fine).

   **Manual recovery (verified):** stop the server, delete the dev cache, start again:
   ```bash
   rm -rf .next/dev && pnpm dev
   ```
   **Prevention (verified):** turn the persistent dev cache off in `next.config.ts` — with it off, no files are written
   under `.next/dev/cache/turbopack` and the banner shows `⨯ turbopackFileSystemCacheForDev`. Cost for this app:
   none measurable (first 200 on `/`: cache on 2.5 s cold / 1.9 s warm, cache off 1.8 s).
   ```ts
   experimental: { turbopackFileSystemCacheForDev: process.env.TP_TURBO_DEV_CACHE === "1" }, // opt-in
   ```
   **Automatic recovery (verified):** `pnpm dev:resilient [next dev args]` (`scripts/dev-resilient.mjs`, plain Node)
   runs `next dev`, watches its output for the panic signature (`An unexpected Turbopack error`,
   `panicked at … turbo`, `turbo-persistence`, `Failed to write app endpoint`), then stops the server, deletes
   `.next/dev` (cache and dev lock) and restarts — at most 5 times per 10 minutes. Verified with a stub dev command
   that prints the exact panic text above (detected → `.next/dev` deleted → restarted → serving), and with the real
   `next dev` (serves 200; SIGTERM stops wrapper and server together). Recommendation for the sandbox runner: start
   the app with `pnpm dev:resilient` (or keep the cache off), and after a bulk file write never kill/restart the dev
   server without deleting `.next/dev`.
8. **Script-run `next dev` must not overlap.** Next 16 holds `.next/dev/lock`; a second `next dev` in the same folder
   exits with "Unable to acquire lock". Scripts that start their own server (smoke, test:camera) need the previous
   one stopped first.
9. *(Game-only, don't port)* dark theme by default, no-scroll/no-select/no-zoom viewport, `devIndicators: false`.
