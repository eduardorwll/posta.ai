import { describe, expect, it } from 'bun:test';

import { CATEGORY_LABELS, CONDITION_LABELS } from '@/types/product';

describe('posta.ai test runner smoke check', () => {
  it('executa bun test com alias @/ funcional', () => {
    expect(Object.keys(CONDITION_LABELS)).toEqual([
      'novo',
      'como_novo',
      'seminovo',
      'usado',
    ]);
    expect(Object.keys(CATEGORY_LABELS)).toContain('roupas_acessorios');
  });
});
