import { describe, expect, it } from 'bun:test';

import { BotanicoPalettes, type BotanicoPalette } from '@/theme/tokens';

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const linearize = (c: number) =>
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const REQUIRED_TEXT_PAIRS: Array<[keyof BotanicoPalette, keyof BotanicoPalette]> = [
  ['text', 'background'],
  ['text', 'surface'],
  ['text', 'surfaceSubtle'],
  ['textMuted', 'background'],
  ['textMuted', 'surface'],
  ['onPrimary', 'primary'],
  ['onPastelMint', 'pastelMint'],
  ['onPastelPeach', 'pastelPeach'],
  ['onPastelLavender', 'pastelLavender'],
  ['successText', 'successBg'],
  ['warningText', 'warningBg'],
  ['dangerText', 'dangerBg'],
];

describe('Paleta Botânico Pastel — Guarda Automatizada de Contraste WCAG AA (>= 4.5:1)', () => {
  for (const mode of ['light', 'dark'] as const) {
    it(`todos os pares de texto/fundo no modo ${mode} atingem WCAG AA (>= 4.5:1)`, () => {
      const palette = BotanicoPalettes[mode];
      for (const [fgKey, bgKey] of REQUIRED_TEXT_PAIRS) {
        const ratio = contrastRatio(palette[fgKey], palette[bgKey]);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`bolinha do Switch no modo ${mode} (ON e OFF) e knob do slider atingem contraste de componente UI (>= 3.0:1)`, () => {
      const palette = BotanicoPalettes[mode];
      const thumbOn = palette.onPrimary;
      const offTrackBg = mode === 'dark' ? '#2B3F39' : '#D5E5DC';
      const offThumbBg = mode === 'dark' ? '#EDF5F1' : '#1F6F5B';

      expect(contrastRatio(thumbOn, palette.primary)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(offThumbBg, offTrackBg)).toBeGreaterThanOrEqual(3.0);

      // Knob do MarketPriceGauge sobre as 3 zonas da régua
      const knobBg = mode === 'dark' ? '#FFFFFF' : '#132A23';
      const zones =
        mode === 'dark'
          ? ['#237355', '#17533E', '#9A521D']
          : ['#94DFC0', '#56B28F', '#F7C297'];
      for (const zoneColor of zones) {
        expect(contrastRatio(knobBg, zoneColor)).toBeGreaterThanOrEqual(3.0);
      }
    });
  }
});
