# ADR-0002: Arquitetura Offline-First com SQLite WAL, Media Queue & Cursor `sync_rev`

- **Status:** Aceito
- **Data:** 2026-12-09 (revisado 2026-12-14)
- **Contexto / Escopo:** Mobile (`src/data/`, `src/domain/`) & PostgreSQL Supabase

## Contexto e Problema
Vendedores fotografam peças em locais sem sinal ou em Wi-Fi instável/portal cativo. Guardar apenas URIs temporárias do `cacheDir` ou sobrescrever `status` remoto durante edições offline causa perda de fotos, gasto inesperado de 4G e conflitos de estado.

## Alternativas Consideradas
1. **Módulo Profundo `CatalogSyncService` + SQLite WAL + Outbox Causal + `sync_rev` (Escolhida):** separação estrita entre estado comercial remoto (`ProductStatus`) e estado de sincronização local (`SyncStatus`), com persistência em `Paths.document/media_queue/`.
2. **Fila simples em `AsyncStorage` + timestamp `updated_at`:** vulnerável a clock skew, lacunas MVCC no delta pull e limpeza do cache pelo Android.

## Decisão & Invariantes
- **Dois Eixos Ortogonais:** `ProductStatus` (`pendente | processando_ia | aguardando_aprovacao | pronto | publicado | erro`) é independente de `SyncStatus` (`synced | dirty | uploading_media | syncing | sync_error`).
- **Mídia Imutável:** fotos são otimizadas (1920px, JPEG 0.85) e salvas em `Paths.document/media_queue/{media_uuid}.jpg` antes de confirmar o salvamento local; upload usa caminho UUID `{user_id}/{produto_id}/{media_uuid}.jpg`.
- **Política Padrão `hybrid`:** metadados trafegam em Wi-Fi ou 4G, enquanto fotos aguardam Wi-Fi não-medido; `canTriggerAiEnrichment` bloqueia IA até `pending_media_count === 0`.
- **Ordenação Causal & Delta Monotônico:** outbox ordena `create -> update -> enrich_ai -> delete` com merge de patches `update` consecutivos e validação RLS Echo (`.select().single()`), puxando deltas via sequence monotônica `sync_rev`.

## Consequências e Plano de Rollback
- **Positivas:** salvamento local instantâneo, zero perda de mídia em process kill, cobertura de `CatalogSyncService` >= 90% em `bun test`.
- **Rollback:** migração SQL aditiva `20261130000000_offline_sync_columns.sql` (Expand-and-Contract, não destrutiva).
