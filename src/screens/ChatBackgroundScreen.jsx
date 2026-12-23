import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Dimensions, Alert, ActivityIndicator
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from '../lib/supabase';
import { BACKGROUND_LIST, getBackground } from '../lib/backgrounds';
import { setCachedBackground } from '../lib/chatBackgroundStore';
import ChatBackground from '../components/ChatBackground';

const { width } = Dimensions.get('window');
const TILE = (width - 32 - 20) / 3;

export default function ChatBackgroundScreen({ route, navigation }) {
  const { chatId, currentBackground = 'default', currentUrl = null } = route.params || {};

  const [selected, setSelected] = useState(currentBackground);
  const [photoUrl, setPhotoUrl] = useState(currentUrl);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const theme = getBackground(selected);

  const pickPhoto = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Нет доступа', 'Разреши доступ к галерее в настройках телефона');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      allowsEditing: true,
      aspect: [9, 16],
    });
    if (result.canceled || !result.assets?.[0]) return;

    try {
      setUploading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Нужно войти в аккаунт');

      const uri = result.assets[0].uri;
      const ext = (uri.split('.').pop() || 'jpg').toLowerCase().split('?')[0];
      const fileName = `wallpaper_${user.id}_${Date.now()}.${ext}`;
      const contentType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;

      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
      const { decode } = require('base64-arraybuffer');

      const { error: uploadError } = await supabase.storage
        .from('chat-media')
        .upload(fileName, decode(base64), { contentType, upsert: true });
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage
        .from('chat-media').getPublicUrl(fileName);

      setPhotoUrl(urlData.publicUrl);
      setSelected('photo');
    } catch (e) {
      Alert.alert('Не удалось загрузить фото', e?.message || 'Попробуй ещё раз');
    } finally {
      setUploading(false);
    }
  };

  const apply = async () => {
    if (!chatId) {
      Alert.alert('Ошибка', 'Не найден чат. Открой этот экран из чата.');
      return;
    }
    if (selected === 'photo' && !photoUrl) {
      Alert.alert('Нет фото', 'Выбери фото или одну из тем');
      return;
    }

    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Нужно войти в аккаунт');

      const patch = selected === 'photo'
        ? { chat_background: 'photo', chat_background_url: photoUrl }
        : { chat_background: selected, chat_background_url: null };

      const { data, error } = await supabase
        .from('chat_members')
        .update(patch)
        .eq('chat_id', chatId)
        .eq('user_id', user.id)
        .select('chat_id');

      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error('База не приняла изменение (0 строк обновлено)');
      }

      setCachedBackground(chatId, { id: patch.chat_background, url: patch.chat_background_url });
      navigation.goBack();
    } catch (e) {
      Alert.alert('Фон не сохранился', e?.message || 'Неизвестная ошибка');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>🎨 Фон чата</Text>
        <TouchableOpacity
          style={[styles.applyBtn, (saving || uploading) && { opacity: 0.6 }]}
          onPress={apply}
          disabled={saving || uploading}
        >
          {saving
            ? <ActivityIndicator size="small" color="#fff" />
            : <Text style={styles.applyText}>Применить</Text>
          }
        </TouchableOpacity>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        {/* Предпросмотр */}
        <Text style={styles.label}>Так будет выглядеть чат</Text>
        <View style={styles.preview}>
          <ChatBackground id={selected} url={photoUrl} />
          <View style={styles.previewBody}>
            <View style={[styles.bubble, styles.bubbleLeft, { backgroundColor: theme.bubbleThem }]}>
              <Text style={styles.bubbleText}>Привет! Как дела? 👋</Text>
            </View>
            <View style={[styles.bubble, styles.bubbleRight, { backgroundColor: theme.bubbleMe }]}>
              <Text style={styles.bubbleText}>Отлично! Смотри, какой фон 😎</Text>
            </View>
            <View style={[styles.bubble, styles.bubbleLeft, { backgroundColor: theme.bubbleThem }]}>
              <Text style={styles.bubbleText}>Выглядит круто 🔥</Text>
            </View>
          </View>
        </View>

        {/* Темы */}
        <Text style={styles.label}>Темы</Text>
        <View style={styles.grid}>
          {/* Своё фото */}
          <TouchableOpacity
            style={[styles.tile, selected === 'photo' && styles.tileSelected]}
            onPress={pickPhoto}
            disabled={uploading}
            activeOpacity={0.8}
          >
            {photoUrl ? (
              <Image source={{ uri: photoUrl }} style={styles.swatch} contentFit="cover" />
            ) : (
              <View style={[styles.swatch, styles.photoSwatch]}>
                <Ionicons name="image-outline" size={26} color="#6C63FF" />
              </View>
            )}
            {uploading && (
              <View style={styles.uploadingOverlay}>
                <ActivityIndicator color="#fff" />
              </View>
            )}
            {selected === 'photo' && (
              <View style={styles.check}>
                <Ionicons name="checkmark" size={14} color="#fff" />
              </View>
            )}
            <Text style={styles.tileName} numberOfLines={1}>
              {photoUrl ? 'Сменить фото' : 'Своё фото'}
            </Text>
          </TouchableOpacity>

          {BACKGROUND_LIST.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={[styles.tile, selected === item.id && styles.tileSelected]}
              onPress={() => setSelected(item.id)}
              activeOpacity={0.8}
            >
              <LinearGradient
                colors={item.colors}
                start={{ x: 0.2, y: 0 }}
                end={{ x: 0.8, y: 1 }}
                style={styles.swatch}
              >
                <Text style={styles.swatchEmoji}>{item.emoji}</Text>
              </LinearGradient>
              {selected === item.id && (
                <View style={styles.check}>
                  <Ionicons name="checkmark" size={14} color="#fff" />
                </View>
              )}
              <Text style={styles.tileName} numberOfLines={1}>{item.name}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.hint}>
          Фон виден только тебе. У собеседника может быть свой.
        </Text>

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  header: {
    flexDirection: 'row', alignItems: 'center',
    padding: 20, paddingTop: 55, gap: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { flex: 1, fontSize: 20, fontWeight: 'bold', color: '#fff' },
  applyBtn: {
    backgroundColor: '#6C63FF', borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 9, minWidth: 100, alignItems: 'center',
  },
  applyText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  content: { padding: 16 },
  label: {
    color: '#666', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', marginBottom: 10, marginTop: 6,
  },
  preview: {
    height: 260, borderRadius: 20, overflow: 'hidden',
    borderWidth: 1, borderColor: '#1A1A2E', marginBottom: 14,
  },
  previewBody: { flex: 1, justifyContent: 'center', padding: 14, gap: 10 },
  bubble: { maxWidth: '75%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleLeft: { alignSelf: 'flex-start', borderBottomLeftRadius: 4 },
  bubbleRight: { alignSelf: 'flex-end', borderBottomRightRadius: 4 },
  bubbleText: { color: '#fff', fontSize: 15 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    width: TILE, borderRadius: 16, overflow: 'hidden',
    backgroundColor: '#111120', borderWidth: 2, borderColor: '#1A1A2E',
  },
  tileSelected: { borderColor: '#6C63FF' },
  swatch: { height: 84, alignItems: 'center', justifyContent: 'center' },
  photoSwatch: { backgroundColor: '#0D0D1A' },
  swatchEmoji: { fontSize: 28 },
  tileName: {
    color: '#fff', fontSize: 11, textAlign: 'center',
    paddingVertical: 7, paddingHorizontal: 4,
  },
  check: {
    position: 'absolute', top: 6, right: 6,
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: '#6C63FF', alignItems: 'center', justifyContent: 'center',
  },
  uploadingOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, height: 84,
    backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center',
  },
  hint: { color: '#555', fontSize: 12, textAlign: 'center', marginTop: 16 },
});
