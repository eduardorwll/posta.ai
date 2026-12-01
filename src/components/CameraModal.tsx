import {
  CameraRotated01Icon,
  Cancel01Icon,
  FlashIcon,
  FlashOffIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { CameraView, useCameraPermissions, type CameraType, type FlashMode } from 'expo-camera';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text as RNText,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppButton } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, Spacing, useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

interface CameraModalProps {
  visible: boolean;
  onClose: () => void;
  onCapture: (uri: string) => void;
}

export function CameraModal({ visible, onClose, onCapture }: CameraModalProps) {
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();
  const [permission, requestPermission] = useCameraPermissions();

  const cameraRef = useRef<CameraView>(null);
  const [facing, setFacing] = useState<CameraType>('back');
  const [flash, setFlash] = useState<FlashMode>('off');
  const [isCapturing, setIsCapturing] = useState(false);

  function toggleCameraFacing() {
    haptic.selection();
    setFacing((current) => (current === 'back' ? 'front' : 'back'));
  }

  function toggleFlash() {
    haptic.selection();
    setFlash((current) => (current === 'off' ? 'on' : 'off'));
  }

  async function handleTakePicture() {
    if (!cameraRef.current || isCapturing) return;

    try {
      setIsCapturing(true);
      haptic.medium();

      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        shutterSound: false,
        skipProcessing: false,
      });

      if (photo?.uri) {
        haptic.success();
        onCapture(photo.uri);
        onClose();
      }
    } catch (error) {
      console.error('Falha ao capturar foto pela câmera in-app:', error);
      haptic.error();
    } finally {
      setIsCapturing(false);
    }
  }

  const canAskAgain = permission?.canAskAgain ?? true;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}>
      <View style={styles.container}>
        {!permission?.granted ? (
          <View
            style={[
              styles.permissionContainer,
              { paddingTop: insets.top + 20, backgroundColor: palette.background },
            ]}>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Fechar câmera"
              style={[
                styles.permissionCloseBtn,
                { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
              ]}>
              <HugeiconsIcon icon={Cancel01Icon} size={22} color={palette.text} strokeWidth={2} />
            </Pressable>

            <View style={styles.permissionContent}>
              <RNText style={[styles.permissionTitle, { color: palette.text }]}>
                Permissão de Câmera
              </RNText>
              <RNText style={[styles.permissionDescription, { color: palette.textMuted }]}>
                O posta.ai precisa de acesso à câmera para fotografar seus produtos com alta
                qualidade sem sair do app.
              </RNText>
              <AppButton
                label={canAskAgain ? 'Permitir Acesso à Câmera' : 'Abrir Configurações'}
                variant="primary"
                onPress={() => {
                  if (canAskAgain) {
                    void requestPermission();
                  } else {
                    void Linking.openSettings();
                  }
                }}
              />
            </View>
          </View>
        ) : (
          <View style={StyleSheet.absoluteFill}>
            <CameraView
              ref={cameraRef}
              style={StyleSheet.absoluteFill}
              facing={facing}
              flash={flash}
              mode="picture"
            />

            <View style={styles.viewfinderContainer} pointerEvents="none">
              <View style={styles.viewfinder}>
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />
              </View>
            </View>

            <View style={[styles.topBar, { paddingTop: insets.top + 12 }]}>
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Fechar câmera"
                style={styles.iconButton}>
                <HugeiconsIcon icon={Cancel01Icon} size={24} color="#ffffff" strokeWidth={2} />
              </Pressable>

              <Pressable
                onPress={toggleFlash}
                accessibilityRole="button"
                accessibilityLabel={flash === 'on' ? 'Desligar flash' : 'Ligar flash'}
                style={styles.iconButton}>
                <HugeiconsIcon
                  icon={flash === 'on' ? FlashIcon : FlashOffIcon}
                  size={24}
                  color={flash === 'on' ? palette.pastelPeach : '#ffffff'}
                  strokeWidth={2}
                />
              </Pressable>
            </View>

            <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 20 }]}>
              <Pressable
                onPress={toggleCameraFacing}
                accessibilityRole="button"
                accessibilityLabel="Alternar câmera"
                style={styles.iconButton}>
                <HugeiconsIcon
                  icon={CameraRotated01Icon}
                  size={26}
                  color="#ffffff"
                  strokeWidth={2}
                />
              </Pressable>

              <Pressable
                onPress={handleTakePicture}
                disabled={isCapturing}
                accessibilityRole="button"
                accessibilityLabel="Capturar foto"
                style={[
                  styles.shutterRing,
                  { borderColor: palette.primary },
                  isCapturing && { opacity: 0.6 },
                ]}>
                {isCapturing ? (
                  <ActivityIndicator size="small" color={palette.primary} />
                ) : (
                  <View style={styles.shutterInner} />
                )}
              </Pressable>

              <View style={styles.balanceSpacer} />
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  permissionContainer: {
    flex: 1,
    justifyContent: 'space-between',
    paddingBottom: 40,
  },
  permissionCloseBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginLeft: Spacing.three,
  },
  permissionContent: {
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
    gap: Spacing.three,
  },
  permissionTitle: {
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
  },
  permissionDescription: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    includeFontPadding: false,
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 16,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  iconButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  balanceSpacer: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
  },
  shutterRing: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  shutterInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#ffffff',
  },
  viewfinderContainer: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewfinder: {
    width: '84%',
    aspectRatio: 1,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderColor: 'rgba(255, 255, 255, 0.75)',
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: 6,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: 6,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: 6,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: 6,
  },
});
