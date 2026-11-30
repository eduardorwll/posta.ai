import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  CloudIcon,
  RefreshIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppButton, Badge, Surface } from '@/components/ui/primitives';
import { useAppTheme } from '@/constants/theme';
import { useProductStore } from '@/store/useProductStore';
import { MIN_TOUCH_TARGET, Radii } from '@/theme/tokens';

interface SyncQueueSheetProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * Painel de Observabilidade da Fila de Sync:
 * Exibe cada foto e mutação pendente no SQLite local, o erro exato (se houver),
 * botão "Sincronizar Agora" e override "Forçar Envio no 4G/5G".
 */
export function SyncQueueSheet({ visible, onClose }: SyncQueueSheetProps) {
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();
  const items = useProductStore((s) => s.queueDiagnostics);
  const isSyncing = useProductStore((s) => s.isSyncing);
  const network = useProductStore((s) => s.networkSnapshot);
  const syncNow = useProductStore((s) => s.syncNow);

  const hasPendingMedia = items.some((i) => i.kind === 'media');

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <View
        style={[
          styles.root,
          {
            backgroundColor: palette.background,
            paddingTop: insets.top + 12,
            paddingBottom: insets.bottom + 16,
          },
        ]}>
        <View style={[styles.header, { borderBottomColor: palette.border }]}>
          <View style={styles.headerText}>
            <Text style={[styles.title, { color: palette.text }]}>Fila de Sincronização</Text>
            <Text style={[styles.subtitle, { color: palette.textMuted }]}>
              Rede atual: {network.isConnected ? network.transport.toUpperCase() : 'OFFLINE'}
              {network.isMetered ? ' (medida)' : ''}
            </Text>
          </View>

          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Fechar fila de sincronização"
            style={[styles.closeBtn, { backgroundColor: palette.surfaceSubtle }]}>
            <HugeiconsIcon icon={Cancel01Icon} size={20} color={palette.text} strokeWidth={2.2} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {items.length === 0 ? (
            <Surface variant="mint" style={styles.emptyCard}>
              <HugeiconsIcon
                icon={CheckmarkCircle02Icon}
                size={36}
                color={palette.onPastelMint}
                strokeWidth={2}
              />
              <Text style={[styles.emptyTitle, { color: palette.onPastelMint }]}>
                Tudo sincronizado!
              </Text>
              <Text style={[styles.emptySub, { color: palette.onPastelMint }]}>
                Nenhuma foto ou edição pendente na fila local do SQLite.
              </Text>
            </Surface>
          ) : (
            items.map((item) => (
              <Surface key={item.id} variant="card" style={styles.itemCard} padding={14}>
                <View style={styles.itemHeader}>
                  <Text numberOfLines={1} style={[styles.itemName, { color: palette.text }]}>
                    {item.produto_nome}
                  </Text>
                  <Badge
                    label={item.kind === 'media' ? 'Foto' : item.operation}
                    tone={item.last_error ? 'danger' : item.kind === 'media' ? 'peach' : 'mint'}
                  />
                </View>

                {item.last_error ? (
                  <View style={[styles.errBox, { backgroundColor: palette.dangerBg }]}>
                    <HugeiconsIcon
                      icon={Alert02Icon}
                      size={14}
                      color={palette.dangerText}
                      strokeWidth={2.2}
                    />
                    <Text style={[styles.errText, { color: palette.dangerText }]}>
                      {item.last_error}
                    </Text>
                  </View>
                ) : (
                  <Text style={[styles.itemMeta, { color: palette.textMuted }]}>
                    Tentativas: {item.attempts} • Pronto para envio
                  </Text>
                )}
              </Surface>
            ))
          )}
        </ScrollView>

        <View style={styles.actions}>
          <AppButton
            label={isSyncing ? 'Sincronizando…' : 'Sincronizar Agora'}
            variant="primary"
            loading={isSyncing}
            icon={
              <HugeiconsIcon
                icon={RefreshIcon}
                size={18}
                color={palette.onPrimary}
                strokeWidth={2.2}
              />
            }
            onPress={() => {
              void syncNow({ manualTrigger: true });
            }}
          />

          {hasPendingMedia && network.isMetered ? (
            <AppButton
              label="Forçar Upload de Fotos no 4G/5G"
              variant="peach"
              disabled={isSyncing}
              icon={
                <HugeiconsIcon
                  icon={CloudIcon}
                  size={18}
                  color={palette.onPastelPeach}
                  strokeWidth={2.2}
                />
              }
              onPress={() => {
                void syncNow({ manualTrigger: true, forceCellular: true });
              }}
            />
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    includeFontPadding: false,
  },
  subtitle: {
    fontSize: 12,
    includeFontPadding: false,
  },
  closeBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: MIN_TOUCH_TARGET / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: 20,
    gap: 10,
  },
  emptyCard: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 28,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    includeFontPadding: false,
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    includeFontPadding: false,
  },
  itemCard: {
    gap: 8,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemName: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    includeFontPadding: false,
  },
  itemMeta: {
    fontSize: 12,
    includeFontPadding: false,
  },
  errBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 8,
    borderRadius: Radii.sm,
  },
  errText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    includeFontPadding: false,
  },
  actions: {
    paddingHorizontal: 20,
    paddingTop: 10,
    gap: 10,
  },
});
