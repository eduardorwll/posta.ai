import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  type ProductCategory,
  type ProductCondition,
  type ProductStatus,
  type Produto,
  type SyncStatus,
} from '@/types/product';

export const MAX_PRODUCT_PHOTOS = 5;
export const MIN_PRODUCT_NAME_LENGTH = 3;
export const MIN_PASSWORD_LENGTH = 6;

export type ProductFilterStatus = 'todos' | 'pendentes_sync' | 'revisar_ia' | 'prontos';

export function isValidAuthEmail(rawEmail: string): boolean {
  const trimmed = rawEmail.trim();
  return Boolean(trimmed && trimmed.includes('@') && trimmed.includes('.'));
}

/**
 * Filtro puro de catálogo por status/sync e busca textual (testável fora da UI).
 */
export function filterProducts(
  produtos: readonly Produto[],
  statusFilter: ProductFilterStatus,
  searchQuery: string
): Produto[] {
  const query = searchQuery.trim().toLowerCase();

  return produtos.filter((p) => {
    if (statusFilter === 'pendentes_sync') {
      const isPending = p.sync_status !== 'synced' || (p.pending_media_count ?? 0) > 0;
      if (!isPending) return false;
    } else if (statusFilter === 'revisar_ia') {
      if (p.status !== 'aguardando_aprovacao' && p.status !== 'processando_ia') return false;
    } else if (statusFilter === 'prontos') {
      if (p.status !== 'pronto' && p.status !== 'publicado') return false;
    }

    if (!query) return true;
    return Boolean(
      p.nome?.toLowerCase().includes(query) ||
        p.descricao_curta?.toLowerCase().includes(query) ||
        p.observacoes_usuario?.toLowerCase().includes(query) ||
        CATEGORY_LABELS[p.categoria]?.toLowerCase().includes(query) ||
        CONDITION_LABELS[p.condicao]?.toLowerCase().includes(query)
    );
  });
}

/**
 * Tabela explícita de transições locais permitidas para o ciclo comercial (`ProductStatus`).
 * Governa apenas mutações originadas no app; o Delta Pull do servidor permanece autoritativo.
 */
const ALLOWED_LOCAL_STATUS_TRANSITIONS: Record<ProductStatus, readonly ProductStatus[]> = {
  pendente: ['pendente', 'processando_ia', 'aguardando_aprovacao', 'pronto', 'erro'],
  processando_ia: ['pendente', 'processando_ia', 'aguardando_aprovacao', 'pronto', 'erro'],
  aguardando_aprovacao: ['aguardando_aprovacao', 'processando_ia', 'pronto', 'erro'],
  pronto: ['pronto', 'processando_ia', 'aguardando_aprovacao', 'publicado', 'erro'],
  publicado: ['publicado', 'pronto'],
  erro: ['erro', 'pendente', 'processando_ia', 'aguardando_aprovacao', 'pronto'],
};

export function canTransitionProductStatus(from: ProductStatus, to: ProductStatus): boolean {
  return ALLOWED_LOCAL_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Valida elegibilidade de negócio para disparar/enfileirar enriquecimento de IA no produto.
 * Complementa `canTriggerAiEnrichment` (que checa rede e fotos enviadas no momento da execução).
 */
export function canTriggerProductAi(produto: {
  status: ProductStatus;
}): { allowed: boolean; reason: 'allowed' | 'already_processing' | 'already_published' } {
  if (produto.status === 'processando_ia') {
    return { allowed: false, reason: 'already_processing' };
  }
  if (produto.status === 'publicado') {
    return { allowed: false, reason: 'already_published' };
  }
  return { allowed: true, reason: 'allowed' };
}

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

/**
 * Converte entradas monetárias brasileiras ou internacionais ("1.250,90", "R$ 89,90", "45.5")
 * em número finito positivo ou NaN quando inválido.
 */
export function parsePrice(raw: string): number {
  const cleaned = raw.replace(/R\$/gi, '').replace(/\s+/g, '').trim();
  if (!cleaned) return Number.NaN;

  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function formatBrl(value: number): string {
  return brlFormatter.format(Number.isFinite(value) ? value : 0);
}

/**
 * Gera UUID v4 criptograficamente seguro via Web Crypto (Bun / Hermes / Browser).
 * Elimina o uso de Math.random() para IDs de produtos e mídia.
 */
export function generateId(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === 'function') {
    return webCrypto.randomUUID();
  }

  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    webCrypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  throw new Error('Web Crypto API indisponível para geração segura de UUID.');
}

/**
 * Caminho imutável por UUID no bucket `produtos`:
 * Previne cache poisoning de CDN ao reordenar/substituir a foto de capa.
 */
export function buildRemoteMediaPath(
  userId: string,
  produtoId: string,
  mediaId: string
): string {
  return `${userId}/${produtoId}/${mediaId}.jpg`;
}

export interface ProductInputToValidate {
  nome: string;
  preco: number;
  condicao: string;
  categoria: string;
  fotosCount: number;
  /** Quando `false` (edição de metadados), omite a obrigatoriedade de contagem de fotos. */
  requirePhotos?: boolean;
}

export interface ProductValidationResult {
  valid: boolean;
  errors: {
    nome?: string;
    preco?: string;
    condicao?: string;
    categoria?: string;
    fotos?: string;
  };
}

export function validateProductInput(input: ProductInputToValidate): ProductValidationResult {
  const errors: ProductValidationResult['errors'] = {};

  if (input.nome.trim().length < MIN_PRODUCT_NAME_LENGTH) {
    errors.nome = `O título precisa ter pelo menos ${MIN_PRODUCT_NAME_LENGTH} caracteres.`;
  }

  if (!Number.isFinite(input.preco) || input.preco <= 0) {
    errors.preco = 'Informe um valor numérico válido maior que zero.';
  }

  if (!(input.condicao in CONDITION_LABELS)) {
    errors.condicao = 'Selecione uma condição válida para o item.';
  }

  if (!(input.categoria in CATEGORY_LABELS)) {
    errors.categoria = 'Selecione uma categoria válida para o item.';
  }

  if (input.requirePhotos !== false) {
    if (input.fotosCount < 1) {
      errors.fotos = 'É obrigatório adicionar pelo menos 1 foto do produto.';
    } else if (input.fotosCount > MAX_PRODUCT_PHOTOS) {
      errors.fotos = `Máximo de ${MAX_PRODUCT_PHOTOS} fotos por produto.`;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

function toOptionalPositiveNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Mapeador canônico único de linhas do PostgreSQL ou SQLite local para `Produto`.
 * Substitui os 4 mapeadores duplicados anteriormente em `src/lib/api.ts`.
 */
export function mapRowToProduto(
  row: Record<string, unknown>,
  defaults?: { sync_status?: SyncStatus; pending_media_count?: number }
): Produto {
  const condicaoRaw = String(row.condicao ?? 'usado');
  const categoriaRaw = String(row.categoria ?? 'diversos');

  return {
    id: String(row.id),
    created_at: String(row.created_at ?? new Date().toISOString()),
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
    sync_rev: typeof row.sync_rev === 'number' ? row.sync_rev : row.sync_rev ? Number(row.sync_rev) : undefined,
    deleted_at: row.deleted_at ? String(row.deleted_at) : null,
    user_id: row.user_id ? String(row.user_id) : undefined,
    nome: row.nome ? String(row.nome) : undefined,
    condicao: (condicaoRaw in CONDITION_LABELS ? condicaoRaw : 'usado') as ProductCondition,
    categoria: (categoriaRaw in CATEGORY_LABELS ? categoriaRaw : 'diversos') as ProductCategory,
    observacoes_usuario: row.observacoes_usuario ? String(row.observacoes_usuario) : '',
    preco_usuario: Number(row.preco_usuario ?? 0),
    fotos: toStringArray(row.fotos),
    status: (row.status ? String(row.status) : 'pendente') as ProductStatus,
    descricao_curta: row.descricao_curta ? String(row.descricao_curta) : undefined,
    descricao_longa: row.descricao_longa ? String(row.descricao_longa) : undefined,
    preco_medio_mercado: toOptionalPositiveNumber(row.preco_medio_mercado),
    preco_minimo_mercado: toOptionalPositiveNumber(row.preco_minimo_mercado),
    preco_maximo_mercado: toOptionalPositiveNumber(row.preco_maximo_mercado),
    preco_sugerido: toOptionalPositiveNumber(row.preco_sugerido),
    justificativa_preco: row.justificativa_preco ? String(row.justificativa_preco) : undefined,
    tags: toStringArray(row.tags),
    sync_status: (row.sync_status as SyncStatus | undefined) ?? defaults?.sync_status ?? 'synced',
    pending_media_count:
      typeof row.pending_media_count === 'number'
        ? row.pending_media_count
        : (defaults?.pending_media_count ?? 0),
    sync_error: row.sync_error ? String(row.sync_error) : null,
  };
}
