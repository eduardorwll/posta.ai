# ADR-0001: Expo SDK 58 Limpo & Design System Botânico Pastel (Trilha 1A)

- **Status:** Aceito
- **Data:** 2026-12-09 (revisado 2026-12-14)
- **Contexto / Escopo:** Mobile (Expo SDK 58 / React Native 0.88.2 / React 19.3.0)

## Contexto e Problema
A base anterior utilizava Gluestack UI v5 e NativeWind v5 RC, exigindo `babel.config.js`, `metro.config.js` e override de `lightningcss`, gerando 14 warnings de lint com React Compiler e fricção com RNGH/Reanimated no upgrade do Expo SDK.

## Alternativas Consideradas
1. **Trilha 1A — Expo Limpo + Primitivos Compostos Nativos (`StyleSheet` + Tokens Semânticos) (Escolhida):** elimina NativeWind RC/Gluestack, remove `babel.config.js`/`metro.config.js` e usa `usePressScale` com Reanimated 4 + RNGH v3 (`usePanGesture`/`useTapGesture`/`useExclusiveGestures`).
2. **Manter NativeWind v5 RC + Gluestack:** dependência em Release Candidate, conflitos de CSS runtime e warnings recorrentes no React Compiler.

## Decisão & Invariantes
- Toda a UI usa os tokens de `src/theme/tokens.ts` (**Botânico Pastel**, modos Claro `#F6FAF7` e Escuro `#111A18`) e os 7 primitivos modulares em `src/components/ui/` (re-exportados em `primitives.tsx`).
- 100% dos pares `(texto, fundo)` mantêm contraste $\ge 4.5:1$ (WCAG AA) e componentes de UI (`AppSwitch`, knob de `MarketPriceGauge`) $\ge 3.0:1$, verificados automaticamente por `tests/theme-contrast.test.ts`.
- Alvos de toque $\ge 48\times48\text{dp}$ (`MIN_TOUCH_TARGET`) e respeito a `useReducedMotion()` + toggle manual `reduceMotion`.

## Consequências e Plano de Rollback
- **Positivas:** `expo-doctor` 20/20, builds Android/iOS limpos com New Architecture + React Compiler, zero warnings de lint.
- **Limitação aceita:** export estático Web com `expo-sqlite` WASM fica fora de escopo até configurar `metro.config.js` (`assetExts: ['wasm']`) e cabeçalhos COOP/COEP.
- **Rollback:** tag `backup/pre-refactor-expo` (`1c5e439`) ou `backup/pre-audit-refactor`.
