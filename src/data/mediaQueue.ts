import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';

import { generateId } from '@/domain/product';

const MEDIA_QUEUE_DIR_NAME = 'media_queue';
const MAX_IMAGE_DIMENSION = 1920;
const JPEG_QUALITY = 0.85;

function normalizeUri(rawUri: string): string {
  if (
    Platform.OS === 'android' &&
    !rawUri.startsWith('file://') &&
    !rawUri.startsWith('content://') &&
    !rawUri.startsWith('http')
  ) {
    return `file://${rawUri}`;
  }
  return rawUri;
}

function getMediaQueueDirectory(): Directory {
  const dir = new Directory(Paths.document, MEDIA_QUEUE_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

async function optimizeImageToTempUri(rawUri: string): Promise<string> {
  const safeUri = normalizeUri(rawUri);

  try {
    const context = ImageManipulator.manipulate(safeUri);
    const initialRef = await context.renderAsync();

    if (initialRef.width > MAX_IMAGE_DIMENSION || initialRef.height > MAX_IMAGE_DIMENSION) {
      if (initialRef.width >= initialRef.height) {
        context.resize({ width: MAX_IMAGE_DIMENSION });
      } else {
        context.resize({ height: MAX_IMAGE_DIMENSION });
      }
      const rendered = await context.renderAsync();
      const saved = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: JPEG_QUALITY,
      });
      return saved.uri;
    }

    const saved = await initialRef.saveAsync({
      format: SaveFormat.JPEG,
      compress: JPEG_QUALITY,
    });
    return saved.uri;
  } catch {
    try {
      const fallback = await manipulateAsync(
        safeUri,
        [{ resize: { width: MAX_IMAGE_DIMENSION } }],
        { format: SaveFormat.JPEG, compress: JPEG_QUALITY }
      );
      return fallback.uri;
    } catch {
      return safeUri;
    }
  }
}

export interface PersistedMediaFile {
  mediaId: string;
  localUri: string;
}

/**
 * Redimensiona (máx 1920px, JPEG 0.85) e copia imediatamente a foto para a pasta privada
 * persistente `Paths.document/media_queue/{media_uuid}.jpg`, eliminando perda de arquivos
 * quando o Android limpa `cacheDir` ou encerra o processo em background.
 */
export async function persistPhotoToMediaQueue(
  rawUri: string,
  mediaId: string = generateId()
): Promise<PersistedMediaFile> {
  if (rawUri.startsWith('http://') || rawUri.startsWith('https://')) {
    return { mediaId, localUri: rawUri };
  }

  const optimizedUri = await optimizeImageToTempUri(rawUri);

  try {
    const queueDir = getMediaQueueDirectory();
    const destFile = new File(queueDir, `${mediaId}.jpg`);

    if (destFile.exists) {
      destFile.delete();
    }

    const sourceFile = new File(optimizedUri);
    if (sourceFile.exists) {
      sourceFile.copySync(destFile);
      return { mediaId, localUri: destFile.uri };
    }

    // Fallback para URIs `content://` que precisem leitura via fetch
    const response = await fetch(optimizedUri);
    const buffer = await response.arrayBuffer();
    destFile.write(new Uint8Array(buffer));
    return { mediaId, localUri: destFile.uri };
  } catch {
    // Última rede de segurança: preserva a URI otimizada caso o FS não suporte cópia (ex: web)
    return { mediaId, localUri: optimizedUri };
  }
}

/**
 * Lê os bytes de uma foto local diretamente em ArrayBuffer sem conversão Base64 na heap JS.
 */
export async function readLocalPhotoBytes(localUri: string): Promise<ArrayBuffer> {
  try {
    const file = new File(localUri);
    if (file.exists) {
      return await file.arrayBuffer();
    }
  } catch {
    // Fallback para fetch
  }

  const response = await fetch(localUri);
  if (!response.ok) {
    throw new Error(`Não foi possível ler a foto local (${response.status}).`);
  }
  return response.arrayBuffer();
}

export function deleteLocalMediaFile(localUri: string): void {
  if (!localUri || localUri.startsWith('http')) return;
  try {
    const file = new File(localUri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Guarda defensiva se o arquivo já tiver sido removido
  }
}

/**
 * Remove recursivamente toda a pasta `media_queue/` no logout explícito.
 */
export function purgeMediaQueueDirectory(): void {
  try {
    const dir = new Directory(Paths.document, MEDIA_QUEUE_DIR_NAME);
    if (dir.exists) {
      dir.delete();
    }
  } catch {
    // Guarda defensiva
  }
}
