import { describe, expect, it } from 'bun:test';

import {
  buildRemoteMediaPath,
  filterProducts,
  formatBrl,
  generateId,
  isValidAuthEmail,
  mapRowToProduto,
  parsePrice,
  validateProductInput,
} from '@/domain/product';

describe('src/domain/product', () => {
  it('parsePrice converte formatos monetários brasileiros e internacionais', () => {
    expect(parsePrice('120,50')).toBe(120.5);
    expect(parsePrice('1.250,90')).toBe(1250.9);
    expect(parsePrice('R$ 89,90')).toBe(89.9);
    expect(parsePrice('45.5')).toBe(45.5);
    expect(Number.isNaN(parsePrice(''))).toBe(true);
    expect(Number.isNaN(parsePrice('abc'))).toBe(true);
  });

  it('formatBrl formata valores em moeda brasileira', () => {
    expect(formatBrl(150)).toContain('150,00');
    expect(formatBrl(Number.NaN)).toContain('0,00');
  });

  it('generateId produz UUID v4 válido e único via Web Crypto', () => {
    const a = generateId();
    const b = generateId();
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(a).toMatch(uuidRegex);
    expect(b).toMatch(uuidRegex);
    expect(a).not.toBe(b);
  });

  it('buildRemoteMediaPath gera caminho imutável por UUID', () => {
    expect(buildRemoteMediaPath('user-1', 'prod-2', 'media-3')).toBe('user-1/prod-2/media-3.jpg');
  });

  it('validateProductInput bloqueia título curto, preço zero/negativo e fotos fora do intervalo', () => {
    const invalid = validateProductInput({
      nome: 'Oi',
      preco: 0,
      condicao: 'invalida',
      categoria: 'inexistente',
      fotosCount: 0,
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.nome).toBeDefined();
    expect(invalid.errors.preco).toBeDefined();
    expect(invalid.errors.condicao).toBeDefined();
    expect(invalid.errors.categoria).toBeDefined();
    expect(invalid.errors.fotos).toBeDefined();

    const tooManyPhotos = validateProductInput({
      nome: 'Jaqueta Vintage',
      preco: 150,
      condicao: 'seminovo',
      categoria: 'roupas_acessorios',
      fotosCount: 6,
    });
    expect(tooManyPhotos.valid).toBe(false);
    expect(tooManyPhotos.errors.fotos).toContain('5');

    const ok = validateProductInput({
      nome: 'Jaqueta Vintage',
      preco: 150,
      condicao: 'seminovo',
      categoria: 'roupas_acessorios',
      fotosCount: 2,
    });
    expect(ok.valid).toBe(true);
    expect(ok.errors).toEqual({});
  });

  it('mapRowToProduto converte linhas tanto do PostgreSQL (arrays) quanto do SQLite (JSON strings)', () => {
    const prod = mapRowToProduto(
      {
        id: 'p-1',
        created_at: '2026-11-30T10:00:00Z',
        updated_at: '2026-11-30T11:00:00Z',
        sync_rev: 42,
        user_id: 'u-1',
        nome: 'Câmera 35mm',
        condicao: 'como_novo',
        categoria: 'eletronicos',
        preco_usuario: '350.00',
        fotos: '["https://cdn/a.jpg","https://cdn/b.jpg"]',
        tags: '["vintage","analogica"]',
        status: 'aguardando_aprovacao',
        preco_medio_mercado: '500',
        preco_sugerido: '425',
      },
      { sync_status: 'dirty', pending_media_count: 1 }
    );

    expect(prod.id).toBe('p-1');
    expect(prod.sync_rev).toBe(42);
    expect(prod.preco_usuario).toBe(350);
    expect(prod.fotos).toEqual(['https://cdn/a.jpg', 'https://cdn/b.jpg']);
    expect(prod.tags).toEqual(['vintage', 'analogica']);
    expect(prod.status).toBe('aguardando_aprovacao');
    expect(prod.sync_status).toBe('dirty');
    expect(prod.pending_media_count).toBe(1);
    expect(prod.preco_sugerido).toBe(425);
  });

  it('filterProducts filtra por status/sync e busca textual; validateProductInput suporta modo edição sem fotos', () => {
    const items = [
      mapRowToProduto(
        {
          id: '1',
          nome: 'Jaqueta Jeans',
          condicao: 'seminovo',
          categoria: 'roupas_acessorios',
          preco_usuario: 120,
          status: 'aguardando_aprovacao',
        },
        { sync_status: 'synced', pending_media_count: 0 }
      ),
      mapRowToProduto(
        {
          id: '2',
          nome: 'Teclado Mecânico',
          condicao: 'novo',
          categoria: 'eletronicos',
          preco_usuario: 350,
          status: 'pronto',
        },
        { sync_status: 'dirty', pending_media_count: 1 }
      ),
    ];

    expect(filterProducts(items, 'pendentes_sync', '').map((p) => p.id)).toEqual(['2']);
    expect(filterProducts(items, 'revisar_ia', '').map((p) => p.id)).toEqual(['1']);
    expect(filterProducts(items, 'prontos', 'eletrônicos').map((p) => p.id)).toEqual(['2']);

    expect(
      validateProductInput({
        nome: 'Jaqueta Jeans',
        preco: 120,
        condicao: 'seminovo',
        categoria: 'roupas_acessorios',
        fotosCount: 0,
        requirePhotos: false,
      }).valid
    ).toBe(true);

    expect(isValidAuthEmail('vendedor@posta.ai')).toBe(true);
    expect(isValidAuthEmail('invalido')).toBe(false);
  });
});
