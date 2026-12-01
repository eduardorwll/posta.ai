export type ProductStatus =
  | 'pendente'
  | 'processando_ia'
  | 'aguardando_aprovacao'
  | 'pronto'
  | 'publicado'
  | 'erro';

export type SyncStatus =
  | 'synced'
  | 'dirty'
  | 'uploading_media'
  | 'syncing'
  | 'sync_error';

export interface DraftPhoto {
  id: string;
  uri: string;
}

export type NetworkPolicy =
  | 'hybrid'
  | 'wifi_only'
  | 'wifi_and_cellular'
  | 'manual';

export type AiVoiceTone = 'Direto' | 'Brechó' | 'Detalhado';

export type ProductCondition = 'novo' | 'como_novo' | 'seminovo' | 'usado';

export type ProductCategory =
  | 'roupas_acessorios'
  | 'eletronicos'
  | 'livros'
  | 'instrumentos_musicais'
  | 'casa_decoracao'
  | 'diversos';

export const CONDITION_LABELS: Record<ProductCondition, string> = {
  novo: 'Novo',
  como_novo: 'Como novo',
  seminovo: 'Seminovo',
  usado: 'Usado',
};

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  roupas_acessorios: 'Roupas e Acessórios',
  eletronicos: 'Eletrônicos',
  livros: 'Livros',
  instrumentos_musicais: 'Instrumentos',
  casa_decoracao: 'Casa e Decoração',
  diversos: 'Diversos',
};

export const NETWORK_POLICY_LABELS: Record<NetworkPolicy, { title: string; description: string }> = {
  hybrid: {
    title: 'Híbrido (Recomendado)',
    description: 'Textos e edições sincronizam no Wi-Fi ou 4G/5G; upload de fotos aguarda Wi-Fi.',
  },
  wifi_only: {
    title: 'Somente Wi-Fi',
    description: 'Economiza 100% dos dados móveis. Tudo sincroniza apenas em Wi-Fi não-medido.',
  },
  wifi_and_cellular: {
    title: 'Wi-Fi e Dados Móveis',
    description: 'Sincronização imediata de produtos e fotos em qualquer rede disponível.',
  },
  manual: {
    title: 'Manual',
    description: 'Mantém tudo salvo localmente até você tocar em "Sincronizar Agora".',
  },
};

export interface Produto {
  id: string;
  created_at: string;
  updated_at?: string;
  sync_rev?: number;
  deleted_at?: string | null;
  user_id?: string;
  fotos: string[];
  observacoes_usuario: string;
  preco_usuario: number;
  status: ProductStatus;
  condicao: ProductCondition;
  categoria: ProductCategory;
  nome?: string;
  descricao_curta?: string;
  descricao_longa?: string;
  preco_medio_mercado?: number;
  preco_minimo_mercado?: number;
  preco_maximo_mercado?: number;
  preco_sugerido?: number;
  justificativa_preco?: string;
  tags?: string[];
  /** Eixo local ortogonal de sincronização offline-first (não existe no PostgreSQL) */
  sync_status?: SyncStatus;
  pending_media_count?: number;
  sync_error?: string | null;
}
