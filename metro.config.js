const { getDefaultConfig } = require('expo/metro-config');
const fs = require('node:fs');
const path = require('node:path');

const config = getDefaultConfig(__dirname);

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toCrossPlatformPattern(filePath) {
  return filePath
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(escapeRegExp)
    .join('[\\\\/]');
}

function collectProjectRoots(candidates) {
  const uniqueRoots = new Set();
  for (const candidate of candidates) {
    if (!candidate) continue;
    const normalized = path.resolve(candidate).replace(/[\\/]+$/, '');
    if (normalized) {
      uniqueRoots.add(normalized);
    }
    try {
      const real = fs.realpathSync(normalized).replace(/[\\/]+$/, '');
      if (real) {
        uniqueRoots.add(real);
      }
    } catch {
      // Ignora caso o symlink ou caminho ainda não exista no disco.
    }
  }
  return Array.from(uniqueRoots);
}

// FallbackWatcher.recReaddir testa caminhos absolutos ao percorrer diretórios;
// incluir raízes reais e relativas evita EACCES em services/rpa-worker/profiles
// e desperdício de watchers inotify em services/rpa-worker/node_modules.
const excludedDirs = ['services', 'supabase'];
const rawDefaultBlockList = config.resolver.blockList;
const defaultBlockList = Array.isArray(rawDefaultBlockList)
  ? rawDefaultBlockList
  : rawDefaultBlockList
    ? [rawDefaultBlockList]
    : [];
const inheritedFlags = defaultBlockList[0]?.flags ?? '';

const roots = collectProjectRoots([config.projectRoot, __dirname]);
const extraBlockList = [];

for (const dir of excludedDirs) {
  const escapedDir = escapeRegExp(dir);
  extraBlockList.push(new RegExp(`^${escapedDir}(?:[\\\\/]|$)`, inheritedFlags));

  for (const root of roots) {
    const rootPattern = toCrossPlatformPattern(root);
    const leadingSep = root.startsWith('/') ? '[\\\\/]' : '';
    extraBlockList.push(
      new RegExp(`^${leadingSep}${rootPattern}[\\\\/]${escapedDir}(?:[\\\\/]|$)`, inheritedFlags)
    );
  }
}

config.resolver.blockList = [...defaultBlockList, ...extraBlockList];

module.exports = config;
