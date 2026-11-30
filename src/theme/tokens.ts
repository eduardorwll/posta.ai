/**
 * Design System — Botânico Pastel (posta.ai v2)
 * Estilo "Soft UI Evolution": superfícies suaves e acentos pastel combinados
 * com tintas profundas de alto contraste validadas matematicamente em WCAG AA/AAA
 * (tests/theme-contrast.test.ts) para Modo Claro e Modo Escuro.
 */

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radii = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

export const MIN_TOUCH_TARGET = 48;
export const MaxContentWidth = 960;

export interface BotanicoPalette {
  // Superfícies & fundo
  background: string;
  surface: string;
  surfaceSubtle: string;
  border: string;
  borderSubtle: string;

  // Tipografia
  text: string;
  textMuted: string;

  // Ação primária (CTA)
  primary: string;
  onPrimary: string;

  // Acentos Pastel (chips, categorias, IA, destaque)
  pastelMint: string;
  onPastelMint: string;
  pastelPeach: string;
  onPastelPeach: string;
  pastelLavender: string;
  onPastelLavender: string;

  // Estados Semânticos (par fundo pastel + tinta de alto contraste)
  successBg: string;
  successText: string;
  warningBg: string;
  warningText: string;
  dangerBg: string;
  dangerText: string;

  // Aliases semânticos legados para compatibilidade limpa
  headline: string;
  paragraph: string;
  paragraphMuted: string;
  highlight: string;
  onHighlight: string;
  tertiary: string;
  success: string;
  warning: string;
  danger: string;
  badgeCover: string;
  onBadgeCover: string;
}

export const BotanicoPalettes: Record<'light' | 'dark', BotanicoPalette> = {
  light: {
    background: '#F6FAF7',
    surface: '#FFFFFF',
    surfaceSubtle: '#EAF4EE',
    border: '#CFE3D8',
    borderSubtle: '#E1EFE7',

    text: '#132A23',
    textMuted: '#3E5D53',

    primary: '#1F6F5B',
    onPrimary: '#FFFFFF',

    pastelMint: '#CBEAD9',
    onPastelMint: '#133A2E',
    pastelPeach: '#FDE2C8',
    onPastelPeach: '#5C2D0C',
    pastelLavender: '#E5DDFB',
    onPastelLavender: '#322066',

    successBg: '#D1F2E4',
    successText: '#0F5138',
    warningBg: '#FEF0C7',
    warningText: '#7A4100',
    dangerBg: '#FADBD8',
    dangerText: '#8E1B1B',

    headline: '#132A23',
    paragraph: '#3E5D53',
    paragraphMuted: '#3E5D53',
    highlight: '#1F6F5B',
    onHighlight: '#FFFFFF',
    tertiary: '#8E1B1B',
    success: '#0F5138',
    warning: '#7A4100',
    danger: '#8E1B1B',
    badgeCover: '#FDE2C8',
    onBadgeCover: '#5C2D0C',
  },
  dark: {
    background: '#111A18',
    surface: '#182421',
    surfaceSubtle: '#21312D',
    border: '#2E433D',
    borderSubtle: '#22332E',

    text: '#EDF5F1',
    textMuted: '#A5C0B6',

    primary: '#9BDAC1',
    onPrimary: '#0E241D',

    pastelMint: '#16352B',
    onPastelMint: '#9CE5C9',
    pastelPeach: '#F7C59F',
    onPastelPeach: '#2D1605',
    pastelLavender: '#CBBBF6',
    onPastelLavender: '#1E1240',

    successBg: '#16352B',
    successText: '#9CE5C9',
    warningBg: '#382914',
    warningText: '#F8D186',
    dangerBg: '#3D1D20',
    dangerText: '#F7B2B7',

    headline: '#EDF5F1',
    paragraph: '#A5C0B6',
    paragraphMuted: '#A5C0B6',
    highlight: '#9BDAC1',
    onHighlight: '#0E241D',
    tertiary: '#F7B2B7',
    success: '#9CE5C9',
    warning: '#F8D186',
    danger: '#F7B2B7',
    badgeCover: '#F7C59F',
    onBadgeCover: '#2D1605',
  },
};

export type AppPalette = BotanicoPalette;
