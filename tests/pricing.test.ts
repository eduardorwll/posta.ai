import { describe, expect, it } from 'bun:test';

import {
  arredondarPrecoComercial,
  calcularCompetitividadePreco,
  calcularPrecoSugerido,
} from '@/domain/pricing';

declare const Bun: {
  file: (path: URL | string) => { text: () => Promise<string> };
};

describe('src/domain/pricing', () => {
  it('arredondarPrecoComercial aplica degraus comerciais amigáveis', () => {
    expect(arredondarPrecoComercial(14.6)).toBe(15);
    expect(arredondarPrecoComercial(127.4)).toBe(125);
    expect(arredondarPrecoComercial(128.2)).toBe(130);
    expect(arredondarPrecoComercial(424)).toBe(420);
    expect(arredondarPrecoComercial(426)).toBe(430);
    expect(arredondarPrecoComercial(-5)).toBe(0);
  });

  it('calcularPrecoSugerido aplica depreciação determinística por condição', () => {
    expect(calcularPrecoSugerido(200, 'novo')).toBe(190); // 200 * 0.95
    expect(calcularPrecoSugerido(200, 'como_novo')).toBe(170); // 200 * 0.85
    expect(calcularPrecoSugerido(200, 'seminovo')).toBe(140); // 200 * 0.70
    expect(calcularPrecoSugerido(200, 'usado')).toBe(110); // 200 * 0.55
    expect(calcularPrecoSugerido(null, 'usado')).toBeNull();
    expect(calcularPrecoSugerido(0, 'novo')).toBeNull();
  });

  it('calcularCompetitividadePreco classifica corretamente as 3 zonas e extremos do slider (0.6x–1.4x)', () => {
    const superComp = calcularCompetitividadePreco(85, 100);
    expect(superComp?.zona).toBe('super_competitivo');
    expect(superComp?.deltaPercent).toBe(-15);

    const minSlider = calcularCompetitividadePreco(60, 100);
    expect(minSlider?.zona).toBe('super_competitivo');
    expect(minSlider?.deltaPercent).toBe(-40);

    const justo = calcularCompetitividadePreco(100, 100);
    expect(justo?.zona).toBe('preco_justo');
    expect(justo?.deltaPercent).toBe(0);

    const acima = calcularCompetitividadePreco(140, 100);
    expect(acima?.zona).toBe('acima_media');
    expect(acima?.deltaPercent).toBe(40);

    expect(calcularCompetitividadePreco(100, undefined)).toBeNull();
  });

  it('MarketPriceGauge respeita regras RNGH v3 (sem minDistance+failOffsetY e sem mutação em onBegin)', async () => {
    const source = await Bun.file(
      new URL('../src/components/MarketPriceGauge.tsx', import.meta.url)
    ).text();
    expect(source).not.toContain('minDistance');
    expect(source).not.toContain('onBegin');
    expect(source).toContain('useTapGesture');
    expect(source).toContain('useExclusiveGestures');
  });
});
