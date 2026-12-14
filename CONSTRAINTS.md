# Constraints — posta.ai

Last reviewed: 2026-12-14 by @eduardorwll

## Floor (always enforced, no setup required)

- No new suppression comments (`@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `# type: ignore`) without a dated row in **Exceptions**.
- No unimplemented stubs (`throw new Error("Not implemented")`) or silent empty `catch {}` swallowing domain errors.
- No skipped (`.skip`) or deleted tests without an explicit rationale in the commit message.
- No secrets, `.env` files, or `services/rpa-worker/profiles/` committed or tracked (`bun run check:secrets`).
- Never call `.catch()` on a Supabase `PostgrestFilterBuilder` (`PromiseLike` only — use `try { await ... } catch {}`).
- This file is never weakened to make a failing check pass.

## Enforced with numbers

| Dimension | Rule | Checked by | Runs at |
|---|---|---|---|
| Types (App) | Zero TypeScript strict errors | `bun run typecheck` | pre-commit, CI |
| Types (Worker RPA) | Zero TS strict + Node 22 strip-types errors | `bun run check:worker` | task end, CI |
| Types (Edge Functions) | Zero Deno check errors | `bun run check:functions` | task end, CI |
| Lint (App + Worker) | Zero ESLint errors and 0 warnings | `bun run lint` | pre-commit, CI |
| Unit & SQLite Tests | 100% pass (including WCAG AA >= 4.5:1) | `bun test` | pre-commit, CI |
| Secrets & Sensitive Paths | Zero secret leaks or tracked `.env`/`profiles` | `bun run check:secrets` | pre-commit, CI |
| Expo SDK Alignment | 20/20 checks passed | `bunx expo-doctor` | task end, release |

## Measured, not yet enforced (Ratchets by Layer — tolerance 0.5%)

> Baseline recorded on 2026-12-14 via `bun run test:coverage` (`92 pass`, `528 expect()` calls).
> Because Bun reports coverage only across imported modules, ratchets are tracked per layer rather than a single global ratio.

| Layer / Module | Baseline Lines | Baseline Funcs | Direction |
|---|---|---|---|
| `src/domain/` (`authDeepLink`, `authErrors`, `authState`, `pricing`, `product`, `rpaChannels`, `syncPolicy`) | 87.7% avg (61.8%–98.5%) | 88.6% avg | must not fall |
| `src/data/` (`catalogService`, `localDb`, `localSchema`, `rpaWorkerClient`) | 90.2% / 98.8% / 100% / 83.2% | 92.6% / 100% / 100% / 62.5% | must not fall |
| `src/lib/` (`defensiveFetch`, `secureChunkedStorage`) | 83.5% / 88.4% | 88.9% / 61.9% | must not fall |
| `services/rpa-worker/src/` (`channelDetectors`, `config`, `httpServer`, `sessionMachine`, `sessionTokens`, `vncTemplates`) | 85.6%–100% | 83.3%–100% | must not fall |
| `supabase/functions/` (`enriquecer-produto/{gemini,mediaFetch,pricing}`, `send-email/template`) | 82.4%–97.4% | 55.6%–100% | must not fall |

## Exceptions (Dependency Audit Triage — `bun audit`)

| ID | Package / Path | Severity & Advisory | Reachability & Rationale | Owner | Expires |
|---|---|---|---|---|---|
| A1 | `css-what@6.2.2` (`react-native-svg › css-select`) | Moderate (GHSA-4x64/2xp8/9j36) | Transitive via `react-native-svg`; app renders bundled Hugeicons SVGs only (no untrusted external CSS selectors). Track upstream `react-native-svg`. | @eduardorwll | 2027-03-14 |
| A2 | `terser@5.51.2` (`@expo/metro-config`) | Moderate (GHSA-6jpm) | Build-time minifier (`sourcesContent` in sourcemaps); do not publish public sourcemaps with production artifacts. | @eduardorwll | 2027-03-14 |
| A3 | `cross-spawn@7.0.6` (`eslint`, `@expo/spawn-async`) | 1 Critical, 2 High (GHSA-ghv9/m6qr/w3gc) | Windows batch-file injection only; dev/CLI only on Linux host and never bundled into Android/iOS runtime. | @eduardorwll | 2027-03-14 |
| A4 | `node-forge@1.4.0`, `ws@7.5/8.22`, `minimatch@3.1/10.2` (`@expo/cli`, `eslint`, `react-devtools-core`) | High / Moderate / Low | Dev/CLI tooling only; forcing overrides risks breaking `expo-doctor` SDK 58 alignment. Re-audit on Expo SDK minor bumps. | @eduardorwll | 2027-03-14 |
