import type { ProductCondition } from '@/types/product';

export const CONDITION_DEPRECIATION_FACTORS: Record<ProductCondition, number> = {
  novo: 0.95,
  como_novo: 0.85,
  seminovo: 0.7,
  usado: 0.55,
};

export type CompetitivenessZone = 'super_competitivo' | 'preco_justo' | 'acima_media';

export interface PriceCompetitiveness {
  zona: CompetitivenessZone;
  deltaPercent: number;
  label: string;
  hint: string;
}

/**
 * Arredondamento comercial amigável para anúncios C2C brasileiros.
 */
export function arredondarPrecoComercial(valor: number): number {
  if (!Number.isFinite(valor) || valor <= 0) return 0;
  if (valor < 20) return Math.max(1, Math.round(valor));
  if (valor < 200) return Math.round(valor / 5) * 5;
  return Math.round(valor / 10) * 10;
}

/**
 * Calcula preço sugerido determinístico a partir do preço médio de mercado
 * ponderado pela condição real do item (sem alucinação de LLM).
 */
export function calcularPrecoSugerido(
  precoMedioMercado: number | undefined | null,
  condicao: ProductCondition
): number | null {
  if (
    precoMedioMercado === null ||
    precoMedioMercado === undefined ||
    !Number.isFinite(precoMedioMercado) ||
    precoMedioMercado <= 0
  ) {
    return null;
  }

  const fator = CONDITION_DEPRECIATION_FACTORS[condicao];
  return arredondarPrecoComercial(precoMedioMercado * fator);
}

/**
 * Classifica o preço definido pelo vendedor frente ao preço sugerido de mercado.
 * - <= -10%: Super Competitivo (vende muito rápido)
 * - entre -10% e +15%: Preço Justo (alinhado ao mercado)
 * - > +15%: Acima da Média (pode demorar mais para vender)
 */
export function calcularCompetitividadePreco(
  precoUsuario: number,
  precoSugerido: number | undefined | null
): PriceCompetitiveness | null {
  if (
    !Number.isFinite(precoUsuario) ||
    precoUsuario <= 0 ||
    !precoSugerido ||
    !Number.isFinite(precoSugerido) ||
    precoSugerido <= 0
  ) {
    return null;
  }

  const deltaPercent = Math.round(((precoUsuario - precoSugerido) / precoSugerido) * 100);

  if (deltaPercent <= -10) {
    return {
      zona: 'super_competitivo',
      deltaPercent,
      label: 'Super Competitivo',
      hint: `${Math.abs(deltaPercent)}% abaixo do sugerido — alta chance de venda rápida.`,
    };
  }

  if (deltaPercent <= 15) {
    return {
      zona: 'preco_justo',
      deltaPercent,
      label: 'Preço Justo',
      hint: 'Alinhado à média de mercado para esta condição.',
    };
  }

  return {
    zona: 'acima_media',
    deltaPercent,
    label: 'Acima da Média',
    hint: `${deltaPercent}% acima do sugerido — pode levar mais tempo para vender.`,
  };
}

export function getCompetitivenessTone(
  zona?: PriceCompetitiveness['zona'] | null
): 'success' | 'mint' | 'peach' {
  if (zona === 'super_competitivo') return 'success';
  if (zona === 'preco_justo') return 'mint';
  return 'peach';
}
