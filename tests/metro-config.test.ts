import { describe, expect, test } from 'bun:test';

// @ts-check is off for CJS metro.config.js; treat default import via typed interface
import rawMetroConfig from '../metro.config.js';

interface MetroConfigLike {
  projectRoot: string;
  resolver: {
    blockList: RegExp | RegExp[];
  };
}

function combineMetroBlockList(blockList: RegExp[]): RegExp {
  if (blockList.length === 0) {
    return /.^/;
  }
  const baseFlags = blockList[0]?.flags ?? '';
  return new RegExp(blockList.map((regex) => `(${regex.source})`).join('|'), baseFlags);
}

describe('metro.config.js', () => {
  const config = rawMetroConfig as MetroConfigLike;
  const projectRoot = config.projectRoot;
  const blockList = Array.isArray(config.resolver.blockList)
    ? config.resolver.blockList
    : [config.resolver.blockList];
  const combined = combineMetroBlockList(blockList);

  test('mantém blockList como array não vazio com flags uniformes e projectRoot definido', () => {
    expect(typeof projectRoot).toBe('string');
    expect(projectRoot.length).toBeGreaterThan(0);
    expect(Array.isArray(config.resolver.blockList)).toBe(true);
    expect(blockList.length).toBeGreaterThan(0);

    const expectedFlags = blockList[0]?.flags ?? '';
    for (const pattern of blockList) {
      expect(pattern instanceof RegExp).toBe(true);
      expect(pattern.flags).toBe(expectedFlags);
    }
  });

  test('bloqueia services/, supabase/ e subdiretórios sensíveis em POSIX, Windows e relativos', () => {
    const blockedPaths = [
      `${projectRoot}/services`,
      `${projectRoot}/services/rpa-worker/profiles`,
      `${projectRoot}/services/rpa-worker/node_modules/foo`,
      `${projectRoot}/supabase/functions/enriquecer-produto/index.ts`,
      `${projectRoot.replaceAll('/', '\\')}\\services\\rpa-worker\\profiles`,
      `${projectRoot.replaceAll('/', '\\')}\\supabase\\migrations\\01.sql`,
      'services/rpa-worker/profiles',
      'supabase/migrations/01.sql',
    ];

    for (const target of blockedPaths) {
      expect(combined.test(target)).toBe(true);
    }
  });

  test('não bloqueia arquivos de código ou testes do app sob src/ e tests/', () => {
    const allowedPaths = [
      'src/services/api.ts',
      `${projectRoot}/src/services/api.ts`,
      `${projectRoot}/src/app/index.tsx`,
      `${projectRoot}/tests/product-domain.test.ts`,
    ];

    for (const target of allowedPaths) {
      expect(combined.test(target)).toBe(false);
    }
  });
});
