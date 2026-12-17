import { Camera01Icon, Edit02Icon, QrCodeIcon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import React, { useEffect, useReducer, useState } from 'react';
import { Alert, Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { ProbeResultBanner } from '@/components/settings/ProbeResultBanner';
import { AppButton, AppInput, Chip, ErrorBanner } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, Radii, Spacing, useAppTheme } from '@/constants/theme';
import { probeServerProfile, type ServerProbeReport } from '@/data/serverProbe';
import { describeServerProfileError, maskHost } from '@/domain/serverPairingRoute';
import {
  transitionServerPairing,
  type ServerPairingState,
} from '@/domain/serverPairingMachine';
import {
  parsePairingUri,
  validateServerProfile,
  type ServerMode,
  type ServerProfile,
} from '@/domain/serverProfile';
import { haptic } from '@/lib/haptics';
import { useServerProfileStore } from '@/store/useServerProfileStore';

export interface ServerPairingFormProps {
  /** URI `postaaiapp://pair?...` recebida por deep link (nunca aplicada sem confirmação). */
  initialPairUri?: string | null;
  /** Perfil ativo, usado para pré-preencher a edição. */
  currentProfile?: ServerProfile | null;
  onPaired: (switchedBackend: boolean) => void;
  onCancel?: () => void;
}

const CAMERA_SUPPORTED = Platform.OS !== 'web';

function createInitialState(
  initialPairUri: string | null | undefined,
  currentProfile: ServerProfile | null | undefined
): ServerPairingState {
  const parsed = initialPairUri ? parsePairingUri(initialPairUri) : null;
  if (parsed?.ok) return { phase: 'editing_manual', requestSeq: 0, draft: parsed.profile };
  if (currentProfile) return { phase: 'editing_manual', requestSeq: 0, draft: currentProfile };
  return CAMERA_SUPPORTED
    ? { phase: 'scanning', requestSeq: 0 }
    : { phase: 'editing_manual', requestSeq: 0, draft: null };
}

export function ServerPairingForm({
  initialPairUri,
  currentProfile,
  onPaired,
  onCancel,
}: ServerPairingFormProps) {
  const { palette } = useAppTheme();
  const applyProfile = useServerProfileStore((s) => s.applyProfile);
  const willSwitchBackend = useServerProfileStore((s) => s.willSwitchBackend);

  const [state, dispatch] = useReducer(
    transitionServerPairing,
    undefined,
    () => createInitialState(initialPairUri, currentProfile)
  );
  const [draftVersion, setDraftVersion] = useState(0);
  const [scanError, setScanError] = useState<string | null>(() => {
    const parsed = initialPairUri ? parsePairingUri(initialPairUri) : null;
    return parsed && !parsed.ok ? describeServerProfileError(parsed.code) : null;
  });
  const [report, setReport] = useState<ServerProbeReport | null>(null);
  const [applying, setApplying] = useState(false);

  const probingCandidate = state.phase === 'probing' ? state.candidate : null;
  const probingSeq = state.requestSeq;

  useEffect(() => {
    if (!probingCandidate) return;
    let cancelled = false;
    void probeServerProfile(probingCandidate).then((result) => {
      if (cancelled) return;
      setReport(result);
      dispatch({
        type: 'PROBE_RESOLVED',
        requestSeq: probingSeq,
        ok: result.ok,
        reason: result.ok ? undefined : 'probe_failed',
      });
    });
    return () => {
      cancelled = true;
    };
  }, [probingCandidate, probingSeq]);

  const isScanTab = state.phase === 'scanning';
  const isBusy = state.phase === 'probing';

  function openScan() {
    haptic.selection();
    setScanError(null);
    dispatch({ type: 'START_SCAN' });
  }

  function openManual() {
    haptic.selection();
    dispatch({ type: 'START_MANUAL', draft: currentProfile ?? undefined });
    setDraftVersion((v) => v + 1);
  }

  function handleScanned(data: string) {
    // A FSM controla o scanner: leituras fora da fase `scanning` são ignoradas.
    if (state.phase !== 'scanning') return;
    const parsed = parsePairingUri(data);
    if (!parsed.ok) {
      setScanError(describeServerProfileError(parsed.code));
      return;
    }
    haptic.success();
    setScanError(null);
    // Revisão obrigatória: o QR só preenche o formulário; conectar exige confirmação + probe.
    dispatch({ type: 'START_MANUAL', draft: parsed.profile });
    setDraftVersion((v) => v + 1);
  }

  function confirmAndApply(profile: ServerProfile) {
    const switched = willSwitchBackend(profile);
    const run = async () => {
      setApplying(true);
      try {
        await applyProfile(profile);
        haptic.success();
        onPaired(switched);
      } finally {
        setApplying(false);
      }
    };
    if (switched) {
      Alert.alert(
        'Trocar de servidor?',
        'Ao conectar outro backend, os dados locais (catálogo, fila de mídia, rascunhos) e os cookies dos canais serão apagados deste aparelho e você precisará entrar novamente.',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Trocar e apagar', style: 'destructive', onPress: () => void run() },
        ]
      );
      return;
    }
    void run();
  }

  function handleManualFieldChange() {
    if (state.phase === 'paired' || state.phase === 'probe_failed') {
      const currentDraft = state.phase === 'paired' ? state.profile : state.candidate;
      setReport(null);
      dispatch({ type: 'START_MANUAL', draft: currentDraft });
    }
  }

  return (
    <View style={styles.root}>
      <View style={styles.tabs} accessibilityRole="tablist">
        <Chip label="Escanear QR" selected={isScanTab} onPress={openScan} style={styles.tab} />
        <Chip label="Manual" selected={!isScanTab} onPress={openManual} style={styles.tab} />
      </View>

      {isScanTab ? (
        <QrTab scanError={scanError} onScanned={handleScanned} onManual={openManual} />
      ) : (
        <ManualTab
          key={draftVersion}
          draft={state.phase === 'editing_manual' || state.phase === 'probe_failed' ? draftOf(state) : null}
          busy={isBusy}
          onFieldChange={handleManualFieldChange}
          onSubmit={(profile) => {
            setReport(null);
            haptic.medium();
            dispatch({ type: 'SUBMIT', profile });
          }}
        />
      )}

      {report && !isScanTab ? (
        <View style={styles.reports}>
          <ProbeResultBanner
            result={report.backend}
            successTitle="Backend Supabase OK"
            failureTitle="Falha no backend"
          />
          {report.worker ? (
            <ProbeResultBanner
              result={report.worker}
              successTitle="Worker OK"
              failureTitle="Falha no worker"
            />
          ) : null}
        </View>
      ) : null}

      {state.phase === 'probe_failed' ? (
        <View style={styles.actions}>
          <AppButton label="Tentar novamente" variant="soft" onPress={() => dispatch({ type: 'RETRY' })} />
        </View>
      ) : null}

      {state.phase === 'paired' ? (
        <View style={styles.actions}>
          <Text style={[styles.hintText, { color: palette.text }]}>
            Pronto para conectar: {maskHost(state.profile.supabaseUrl)}
          </Text>
          <AppButton
            label="Conectar a este servidor"
            loading={applying}
            onPress={() => confirmAndApply(state.profile)}
          />
        </View>
      ) : null}

      {onCancel ? (
        <Text
          accessibilityRole="button"
          onPress={onCancel}
          style={[styles.cancel, { color: palette.textMuted }]}>
          Cancelar
        </Text>
      ) : null}
    </View>
  );
}

function draftOf(state: ServerPairingState): ServerProfile | null {
  if (state.phase === 'editing_manual') return state.draft;
  if (state.phase === 'probe_failed') return state.candidate;
  return null;
}

function QrTab({
  scanError,
  onScanned,
  onManual,
}: {
  scanError: string | null;
  onScanned: (data: string) => void;
  onManual: () => void;
}) {
  const { palette } = useAppTheme();

  return (
    <View style={styles.section}>
      <View style={styles.hint}>
        <HugeiconsIcon icon={QrCodeIcon} size={20} color={palette.primary} strokeWidth={2.1} />
        <Text style={[styles.hintText, { color: palette.textMuted }]}>
          Aponte para o QR Code exibido no terminal do worker (ou em http://127.0.0.1:PORTA/pair).
        </Text>
      </View>
      {CAMERA_SUPPORTED ? (
        <Scanner onScanned={onScanned} />
      ) : (
        <ErrorBanner message="Escaneamento indisponível na Web. Use a aba Manual." />
      )}
      {scanError ? <ErrorBanner message={scanError} /> : null}
      <AppButton label="Inserir manualmente" variant="soft" onPress={onManual} />
    </View>
  );
}

function Scanner({ onScanned }: { onScanned: (data: string) => void }) {
  const { palette } = useAppTheme();
  const [permission, requestPermission] = useCameraPermissions();

  if (!permission) {
    return <View style={[styles.camera, { backgroundColor: palette.surfaceSubtle }]} />;
  }

  if (!permission.granted) {
    return (
      <View style={[styles.camera, styles.permission, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}>
        <HugeiconsIcon icon={Camera01Icon} size={28} color={palette.textMuted} strokeWidth={2} />
        <Text style={[styles.hintText, { color: palette.text, textAlign: 'center' }]}>
          {permission.canAskAgain
            ? 'Permita o acesso à câmera para ler o QR Code.'
            : 'A câmera está bloqueada. Habilite nas configurações do aparelho ou use a aba Manual.'}
        </Text>
        <AppButton
          label={permission.canAskAgain ? 'Permitir câmera' : 'Abrir configurações'}
          compact
          onPress={() => {
            if (permission.canAskAgain) void requestPermission();
            else void Linking.openSettings();
          }}
        />
      </View>
    );
  }

  return (
    <CameraView
      style={[styles.camera, { borderColor: palette.border }]}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
      onBarcodeScanned={({ data }) => onScanned(data)}
    />
  );
}

function ManualTab({
  draft,
  busy,
  onFieldChange,
  onSubmit,
}: {
  draft: ServerProfile | null;
  busy: boolean;
  onFieldChange: () => void;
  onSubmit: (profile: ServerProfile) => void;
}) {
  const { palette } = useAppTheme();
  const [mode, setMode] = useState<ServerMode>(draft?.mode ?? 'supabase_cloud');
  const [supabaseUrl, setSupabaseUrl] = useState(draft?.supabaseUrl ?? '');
  const [anonKey, setAnonKey] = useState(draft?.supabaseAnonKey ?? '');
  const [workerUrl, setWorkerUrl] = useState(draft?.workerUrl ?? '');
  const [error, setError] = useState<string | null>(null);

  function submit() {
    const result = validateServerProfile({
      mode,
      supabaseUrl,
      supabaseAnonKey: anonKey,
      workerUrl: workerUrl.trim() || null,
    });
    if (!result.ok) {
      haptic.error();
      setError(describeServerProfileError(result.code));
      return;
    }
    setError(null);
    onSubmit(result.profile);
  }

  return (
    <View style={styles.section}>
      <View style={styles.tabs}>
        <Chip
          label="Nuvem"
          selected={mode === 'supabase_cloud'}
          onPress={() => {
            onFieldChange();
            setMode('supabase_cloud');
          }}
          style={styles.tab}
        />
        <Chip
          label="Local"
          selected={mode === 'supabase_local'}
          onPress={() => {
            onFieldChange();
            setMode('supabase_local');
          }}
          style={styles.tab}
        />
      </View>
      <AppInput
        label="URL do Supabase"
        required
        value={supabaseUrl}
        onChangeText={(value) => {
          onFieldChange();
          setSupabaseUrl(value);
        }}
        placeholder={mode === 'supabase_cloud' ? 'https://xxxx.supabase.co' : 'http://192.168.0.10:8000'}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      <AppInput
        label="Chave pública (anon / publishable)"
        required
        value={anonKey}
        onChangeText={(value) => {
          onFieldChange();
          setAnonKey(value);
        }}
        placeholder="sb_publishable_… ou eyJ…"
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <AppInput
        label="URL do worker (opcional)"
        value={workerUrl}
        onChangeText={(value) => {
          onFieldChange();
          setWorkerUrl(value);
        }}
        placeholder="https://worker.tailnet.ts.net"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      {error ? <ErrorBanner message={error} /> : null}
      <AppButton
        label={busy ? 'Testando conexão…' : 'Testar conexão'}
        loading={busy}
        disabled={busy}
        icon={<HugeiconsIcon icon={Edit02Icon} size={18} color={palette.onPrimary} strokeWidth={2.2} />}
        onPress={submit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.three },
  tabs: { flexDirection: 'row', gap: Spacing.two },
  tab: { flex: 1, minHeight: MIN_TOUCH_TARGET },
  section: { gap: Spacing.three },
  hint: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-start' },
  hintText: { flex: 1, fontSize: 13, lineHeight: 18, includeFontPadding: false },
  camera: {
    height: 280,
    borderRadius: Radii.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  permission: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
  },
  reports: { gap: Spacing.two },
  actions: { gap: Spacing.two },
  cancel: {
    minHeight: MIN_TOUCH_TARGET,
    textAlign: 'center',
    textAlignVertical: 'center',
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
  },
});
