/**
 * Design System — Botânico Pastel (posta.ai v2)
 * Estilo "Soft UI Evolution": superfícies suaves e acentos pastel combinados
 * com tintas profundas de alto contraste validadas matematicamente em WCAG AA/AAA
 * (tests/theme-contrast.test.ts) para Modo Claro e Modo Escuro.
 */

export const Spacing = {
  two: 8,
  three: 16,
  four: 24,
  five: 32,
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
  },
};

export type AppPalette = BotanicoPalette;
