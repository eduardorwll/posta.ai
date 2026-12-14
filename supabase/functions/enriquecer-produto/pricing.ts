export const CATEGORIAS_CANONICAS = [
  'roupas_acessorios',
  'eletronicos',
  'livros',
  'instrumentos_musicais',
  'casa_decoracao',
  'diversos',
] as const;

export const CONDICOES_CANONICAS = ['novo', 'como_novo', 'seminovo', 'usado'] as const;

export const FATORES_DEPRECIACAO: Record<string, number> = {
  novo: 0.95,
  como_novo: 0.85,
  seminovo: 0.7,
  usado: 0.55,
};

export function sanitizarValorPositivo(valor: unknown): number | null {
  const num = typeof valor === 'number' ? valor : Number(valor);
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

export function arredondarComercial(valor: number): number {
  if (!Number.isFinite(valor) || valor <= 0) return 0;
  if (valor < 20) {
    return Math.max(1, Math.round(valor));
  }
  if (valor < 200) {
    return Math.round(valor / 5) * 5;
  }
  return Math.round(valor / 10) * 10;
}

export function calcularPrecoSugerido(
  precoMedioMercado: number | null | undefined,
  condicao: string
): number | null {
  if (
    precoMedioMercado === null ||
    precoMedioMercado === undefined ||
    !Number.isFinite(precoMedioMercado) ||
    precoMedioMercado <= 0
  ) {
    return null;
  }
  const fator = FATORES_DEPRECIACAO[condicao] ?? 0.65;
  return arredondarComercial(precoMedioMercado * fator);
}
