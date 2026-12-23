import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { getBackground } from '../lib/backgrounds';

export default function ChatBackground({ id = 'default', url = null, style }) {
  // Если выбрано «своё фото», но ссылки нет, показываем стандартный фон
  const effectiveId = id === 'photo' && !url ? 'default' : id;
  const bg = getBackground(effectiveId);
  const isPhoto = effectiveId === 'photo';

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      {isPhoto ? (
        <>
          <Image
            source={{ uri: url }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={150}
          />
          <View style={[StyleSheet.absoluteFill, styles.photoShade]} />
        </>
      ) : (
        <LinearGradient
          colors={bg.colors}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.8, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      )}

      {bg.branded && !isPhoto && (
        <View style={styles.brand}>
          <Text style={styles.brandLogo}>W</Text>
          <Text style={styles.brandText}>Worldgram</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  photoShade: { backgroundColor: 'rgba(0,0,0,0.35)' },
  brand: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center',
    opacity: 0.07,
  },
  brandLogo: { fontSize: 120, fontWeight: 'bold', color: '#fff' },
  brandText: { fontSize: 28, fontWeight: 'bold', color: '#fff' },
});
