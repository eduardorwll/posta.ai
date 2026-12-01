import { Alert02Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { CameraModal } from '@/components/CameraModal';
import { ChipSelector } from '@/components/ChipSelector';
import { PhotoGrid, type GridPhoto } from '@/components/PhotoGrid';
import { SwipeableTabScreen } from '@/components/SwipeableTabScreen';
import { SyncQueueSheet } from '@/components/SyncQueueSheet';
import { SyncStatusBar } from '@/components/SyncStatusBar';
import { AppButton, AppInput, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, Spacing, useAppTheme } from '@/constants/theme';
import { persistPhotoToMediaQueue } from '@/data/mediaQueue';
import {
  generateId,
  MAX_PRODUCT_PHOTOS,
  parsePrice,
  validateProductInput,
} from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { useDraftStore } from '@/store/useDraftStore';
import { useProductStore } from '@/store/useProductStore';
import { Radii } from '@/theme/tokens';
import { CATEGORY_LABELS, CONDITION_LABELS } from '@/types/product';

type PhotoSource = 'camera' | 'library';

export default function CapturaScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const cadastrarProduto = useProductStore((s) => s.cadastrarProduto);
  const isCreating = useProductStore((s) => s.pendingOps.creating > 0);
  const clearError = useProductStore((s) => s.clearError);
  const network = useProductStore((s) => s.networkSnapshot);

  const {
    nome,
    condicao,
    categoria,
    price,
    notes,
    photos,
    setNome,
    setCondicao,
    setCategoria,
    setPrice,
    setNotes,
    addPhotos,
    removePhoto,
    clearDraft,
  } = useDraftStore();

  const [pendingPhotoOps, setPendingPhotoOps] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isQueueOpen, setIsQueueOpen] = useState(false);

  const submittingRef = useRef(false);
  const draftGenerationRef = useRef(0);
  const isProcessing = pendingPhotoOps > 0;

  const remaining = MAX_PRODUCT_PHOTOS - photos.length;
  const priceValue = parsePrice(price);
  const validation = validateProductInput({
    nome,
    preco: priceValue,
    condicao,
    categoria,
    fotosCount: photos.length,
  });

  async function ensurePermission(source: PhotoSource): Promise<boolean> {
    const response =
      source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (response.granted) return true;

    const target = source === 'camera' ? 'à câmera' : 'às fotos';
    Alert.alert(
      'Permissão necessária',
      `Para catalogar produtos, permita o acesso ${target} nas configurações do seu celular.`,
      response.canAskAgain
        ? [{ text: 'OK' }]
        : [
            { text: 'Cancelar', style: 'cancel' },
            { text: 'Abrir configurações', onPress: () => Linking.openSettings() },
          ]
    );
    return false;
  }

  // Persiste imediatamente cada foto capturada/selecionada em `media_queue/` (imune a limpeza do cacheDir)
  const persistSelectedUris = useCallback(
    async (uris: string[]) => {
      const startGeneration = draftGenerationRef.current;
      setPendingPhotoOps((count) => count + 1);
      try {
        const persistedPhotos: GridPhoto[] = [];
        for (const rawUri of uris) {
          const saved = await persistPhotoToMediaQueue(rawUri, generateId());
          persistedPhotos.push({ id: saved.mediaId, uri: saved.localUri });
        }
        // Só anexa ao rascunho se o usuário não finalizou/limpou o formulário durante a cópia
        if (draftGenerationRef.current === startGeneration) {
          addPhotos(persistedPhotos);
        }
      } catch {
        if (draftGenerationRef.current === startGeneration) {
          setServerError('Não foi possível salvar a foto localmente. Tente novamente.');
        }
      } finally {
        setPendingPhotoOps((count) => Math.max(0, count - 1));
      }
    },
    [addPhotos]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const pending = await ImagePicker.getPendingResultAsync();
      if (!active || !pending || !('canceled' in pending)) return;
      if (!pending.canceled && pending.assets) {
        const uris = pending.assets.slice(0, MAX_PRODUCT_PHOTOS).map((a) => a.uri);
        await persistSelectedUris(uris);
      }
    })().catch(() => {});
    return () => {
      active = false;
    };
  }, [persistSelectedUris]);

  function handleCameraCapture(uri: string) {
    if (remaining <= 0) return;
    void persistSelectedUris([uri]);
  }

  async function pickPhotosFromLibrary() {
    if (remaining <= 0) return;
    setServerError(null);
    if (!(await ensurePermission('library'))) return;

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: remaining,
      orderedSelection: true,
      quality: 1,
    });

    if (result.canceled) return;
    const uris = result.assets.slice(0, remaining).map((a) => a.uri);
    await persistSelectedUris(uris);
  }

  function resetForm() {
    draftGenerationRef.current += 1;
    clearDraft();
    setSubmitted(false);
    setServerError(null);
    clearError();
  }

  async function onSubmit() {
    if (submittingRef.current || isCreating || isProcessing) {
      return;
    }

    Keyboard.dismiss();
    setSubmitted(true);
    setServerError(null);

    if (!validation.valid) {
      haptic.error();
      return;
    }

    submittingRef.current = true;
    try {
      await cadastrarProduto(
        {
          nome: nome.trim(),
          condicao,
          categoria,
          preco_usuario: priceValue,
          observacoes_usuario: notes.trim(),
          fotos: photos.map((p) => p.uri),
        },
        true
      );

      haptic.success();
      const offlineMsg = !network.isConnected
        ? 'Salvo no SQLite local! Será sincronizado automaticamente assim que houver conexão conforme sua política de rede.'
        : 'Salvo no catálogo local e colocado na fila de sincronização + IA multimodal.';

      // Limpa imediatamente para evitar envio duplicado caso o usuário feche o Alert pelo botão Voltar do Android
      resetForm();
      Alert.alert('Produto Cadastrado!', offlineMsg, [{ text: 'OK' }]);
    } catch (e: unknown) {
      haptic.error();
      const msg =
        e instanceof Error
          ? e.message
          : 'Não foi possível salvar o produto. Tente novamente.';
      setServerError(msg);
    } finally {
      submittingRef.current = false;
    }
  }

  return (
    <SwipeableTabScreen nextTab="/(tabs)/produtos">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.root, { backgroundColor: palette.background }]}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.scroll,
            {
              paddingTop: insets.top + Spacing.three,
              paddingBottom: insets.bottom + Spacing.five,
            },
          ]}
          showsVerticalScrollIndicator={false}>
          <AppHeader subtitle="Cadastre itens mesmo offline — sincroniza conforme sua rede" />

          <SyncStatusBar onOpenDiagnostics={() => setIsQueueOpen(true)} />

          <Surface variant="card" style={styles.sectionCard}>
            <PhotoGrid
              photos={photos}
              maxPhotos={MAX_PRODUCT_PHOTOS}
              isProcessing={isProcessing}
              onAddFromCamera={() => {
                if (remaining > 0) setIsCameraOpen(true);
              }}
              onAddFromLibrary={pickPhotosFromLibrary}
              onRemove={removePhoto}
            />
            {submitted && validation.errors.fotos ? (
              <Text style={[styles.inlineError, { color: palette.dangerText }]}>
                {validation.errors.fotos}
              </Text>
            ) : null}
          </Surface>

          <Surface variant="card" style={styles.sectionCard}>
            <AppInput
              label="Título do Item"
              required
              value={nome}
              onChangeText={setNome}
              placeholder="Ex.: Jaqueta Jeans Vintage Levi's Original"
              error={submitted ? validation.errors.nome : null}
              returnKeyType="next"
            />

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: palette.text }]}>
                Condição <Text style={{ color: palette.primary }}>*</Text>
              </Text>
              <ChipSelector options={CONDITION_LABELS} value={condicao} onChange={setCondicao} />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: palette.text }]}>
                Categoria Principal <Text style={{ color: palette.primary }}>*</Text>
              </Text>
              <ChipSelector options={CATEGORY_LABELS} value={categoria} onChange={setCategoria} />
            </View>

            <AppInput
              label="Preço Desejado (R$)"
              required
              value={price}
              onChangeText={setPrice}
              placeholder="0,00"
              keyboardType="decimal-pad"
              returnKeyType="done"
              error={submitted ? validation.errors.preco : null}
            />

            <AppInput
              label="Detalhes e Observações para a IA"
              value={notes}
              onChangeText={setNotes}
              placeholder="Ex.: Tamanho G, pequeno desgaste no bolso esquerdo, botões originais…"
              multiline
            />
          </Surface>

          {serverError ? (
            <View
              style={[
                styles.errorCard,
                { backgroundColor: palette.dangerBg, borderColor: palette.dangerText },
              ]}
              accessibilityRole="alert">
              <HugeiconsIcon
                icon={Alert02Icon}
                size={18}
                color={palette.dangerText}
                strokeWidth={2.2}
              />
              <Text style={[styles.errorCardText, { color: palette.dangerText }]}>
                {serverError}
              </Text>
            </View>
          ) : null}

          <AppButton
            label={
              isCreating
                ? 'Salvando no catálogo…'
                : isProcessing
                  ? 'Preparando fotos…'
                  : 'Salvar no Catálogo'
            }
            variant="primary"
            loading={isCreating}
            disabled={isProcessing || isCreating}
            onPress={onSubmit}
          />
        </ScrollView>

        <CameraModal
          visible={isCameraOpen}
          onClose={() => setIsCameraOpen(false)}
          onCapture={handleCameraCapture}
        />

        <SyncQueueSheet visible={isQueueOpen} onClose={() => setIsQueueOpen(false)} />
      </KeyboardAvoidingView>
    </SwipeableTabScreen>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    paddingHorizontal: Spacing.three,
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
    gap: Spacing.three,
  },
  sectionCard: {
    gap: 16,
  },
  fieldGroup: {
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
  },
  inlineError: {
    fontSize: 12,
    fontWeight: '600',
    includeFontPadding: false,
  },
  errorCard: {
    borderWidth: 1,
    borderRadius: Radii.lg,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  errorCardText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    includeFontPadding: false,
  },
});
