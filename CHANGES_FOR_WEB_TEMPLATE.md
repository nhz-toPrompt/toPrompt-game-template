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
7. *(Game-only, don't port)* dark theme by default, no-scroll/no-select/no-zoom viewport, `devIndicators: false`.
