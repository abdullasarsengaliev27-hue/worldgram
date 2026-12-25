import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView,
  Alert, ActivityIndicator, KeyboardAvoidingView, Platform
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { updateMyProfile } from '../lib/profile';

const EMOJIS = ['😊', '😎', '🤩', '🥳', '🦊', '🐼', '🦁', '🐯', '🚀', '🌟', '🔥', '🎧', '🎮', '🍀', '🌈', '💎'];
const COLORS = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#FFC107', '#A29BFE', '#E94560'];

const USERNAME_RE = /^[a-z][a-z0-9_]{2,23}$/;
const normalizeUsername = (t) =>
  t.toLowerCase().replace(/^@+/, '').replace(/[^a-z0-9_]/g, '').slice(0, 24);

const phoneDigits = (t) => t.replace(/\D/g, '');
const isPhoneValid = (t) => {
  const v = t.trim();
  if (!v) return true;
  const d = phoneDigits(v).length;
  return d >= 6 && d <= 15;
};

const fileNameFromUrl = (url) => {
  try {
    const clean = String(url).split('?')[0];
    const part = clean.split('/chat-media/')[1];
    return part ? decodeURIComponent(part) : null;
  } catch (e) {
    return null;
  }
};

export default function EditProfileScreen({ navigation }) {
  const insets = useSafeAreaInsets();

  const [myId, setMyId] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [phone, setPhone] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [avatarEmoji, setAvatarEmoji] = useState('😊');
  const [avatarColor, setAvatarColor] = useState('#6C63FF');
  const [avail, setAvail] = useState('idle');

  const initialRef = useRef(null);
  const dirtyRef = useRef(false);
  const bypassRef = useRef(false);
  const checkToken = useRef(0);

  // ───── Загрузка ─────
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setMyId(user.id);

      const [profileRes, privateRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
        supabase.from('profile_private').select('phone_number').eq('user_id', user.id).maybeSingle(),
      ]);
      const data = profileRes.data;

      const snap = {
        fullName: data?.full_name || user.user_metadata?.full_name || '',
        username: data?.custom_username || '',
        bio: data?.bio || '',
        phone: privateRes.data?.phone_number || '',
        avatarEmoji: data?.avatar_emoji || '😊',
        avatarColor: data?.avatar_color || '#6C63FF',
      };
      initialRef.current = snap;

      setFullName(snap.fullName);
      setUsername(snap.username);
      setBio(snap.bio);
      setPhone(snap.phone);
      setAvatarEmoji(snap.avatarEmoji);
      setAvatarColor(snap.avatarColor);
      setAvatarUrl(data?.avatar_url || null);
      setLoaded(true);
    })();
  }, []);

  const initial = initialRef.current;
  const dirty = !!initial && (
    fullName.trim() !== initial.fullName ||
    username !== initial.username ||
    bio.trim() !== initial.bio ||
    phone.trim() !== initial.phone ||
    avatarEmoji !== initial.avatarEmoji ||
    avatarColor !== initial.avatarColor
  );
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  // Предупреждение о несохранённых изменениях
  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', (e) => {
      if (!dirtyRef.current || bypassRef.current) return;
      e.preventDefault();
      Alert.alert('Выйти без сохранения?', 'Изменения будут потеряны', [
        { text: 'Остаться', style: 'cancel' },
        {
          text: 'Выйти', style: 'destructive',
          onPress: () => navigation.dispatch(e.data.action),
        },
      ]);
    });
    return unsub;
  }, [navigation]);

  // ───── Проверка @username ─────
  useEffect(() => {
    if (!loaded || !myId) return;

    if (!username) { setAvail('idle'); return; }
    if (!USERNAME_RE.test(username)) { setAvail('invalid'); return; }
    if (username === initialRef.current?.username) { setAvail('same'); return; }

    setAvail('checking');
    const token = ++checkToken.current;
    const timer = setTimeout(async () => {
      const { data } = await supabase
        .from('profiles')
        .select('id')
        .eq('custom_username', username)
        .neq('id', myId)
        .limit(1);
      if (token !== checkToken.current) return;
      setAvail(data && data.length ? 'taken' : 'ok');
    }, 500);

    return () => clearTimeout(timer);
  }, [username, loaded, myId]);

  // ───── Фото ─────
  const removeOldFile = async (url) => {
    const name = fileNameFromUrl(url);
    if (name && myId && name.startsWith(`avatar_${myId}`)) {
      try { await supabase.storage.from('chat-media').remove([name]); } catch (e) { }
    }
  };

  const uploadAvatar = async (uri) => {
    try {
      setUploading(true);
      const ext = (uri.split('.').pop() || 'jpg').toLowerCase().split('?')[0];
      const fileName = `avatar_${myId}_${Date.now()}.${ext}`;
      const contentType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;

      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
      const { decode } = require('base64-arraybuffer');

      const { error: upErr } = await supabase.storage
        .from('chat-media')
        .upload(fileName, decode(base64), { contentType, upsert: true });
      if (upErr) throw upErr;

      const { data: urlData } = supabase.storage.from('chat-media').getPublicUrl(fileName);
      const newUrl = urlData.publicUrl;

      const { error: dbErr } = await updateMyProfile({ avatar_url: newUrl });
      if (dbErr) throw dbErr;

      const oldUrl = avatarUrl;
      setAvatarUrl(newUrl);
      if (oldUrl) removeOldFile(oldUrl);
    } catch (e) {
      Alert.alert('Не удалось загрузить фото', e?.message || 'Попробуй ещё раз');
    } finally {
      setUploading(false);
    }
  };

  const pickFromGallery = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Нет доступа', 'Разреши доступ к галерее в настройках телефона');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], quality: 0.7, allowsEditing: true, aspect: [1, 1],
    });
    if (!result.canceled && result.assets?.[0]) uploadAvatar(result.assets[0].uri);
  };

  const takePhoto = async () => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Нет доступа', 'Разреши доступ к камере в настройках телефона');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      quality: 0.7, allowsEditing: true, aspect: [1, 1],
    });
    if (!result.canceled && result.assets?.[0]) uploadAvatar(result.assets[0].uri);
  };

  const removePhoto = () => {
    Alert.alert('Удалить фото?', 'Вместо него покажется эмодзи', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить', style: 'destructive',
        onPress: async () => {
          setUploading(true);
          const { error } = await updateMyProfile({ avatar_url: null });
          setUploading(false);
          if (error) {
            Alert.alert('Ошибка', error.message);
            return;
          }
          const old = avatarUrl;
          setAvatarUrl(null);
          if (old) removeOldFile(old);
        },
      },
    ]);
  };

  const showPhotoOptions = () => {
    const buttons = [
      { text: '📷 Сделать фото', onPress: takePhoto },
      { text: '🖼 Выбрать из галереи', onPress: pickFromGallery },
    ];
    if (avatarUrl) {
      buttons.push({ text: '🗑 Удалить фото', style: 'destructive', onPress: removePhoto });
    }
    buttons.push({ text: 'Отмена', style: 'cancel' });
    Alert.alert('Фото профиля', '', buttons);
  };

  // ───── Сохранение ─────
  const phoneOk = isPhoneValid(phone);

  const canSave =
    loaded && dirty && !saving && !uploading &&
    fullName.trim().length >= 2 &&
    phoneOk &&
    ['idle', 'same', 'ok'].includes(avail);

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const { error } = await updateMyProfile({
        full_name: fullName.trim(),
        custom_username: username || null,
        bio: bio.trim() || null,
        avatar_emoji: avatarEmoji,
        avatar_color: avatarColor,
      });

      if (error) {
        if (error.code === '23505') {
          setAvail('taken');
          Alert.alert('Имя занято', 'Такой @username уже используется. Выбери другой.');
        } else {
          Alert.alert('Не удалось сохранить', error.message);
        }
        return;
      }

      const profileSnap = {
        fullName: fullName.trim(),
        username,
        bio: bio.trim(),
        avatarEmoji,
        avatarColor,
      };

      // Телефон хранится отдельно, в закрытой таблице
      const { error: phoneError } = await supabase
        .from('profile_private')
        .upsert({
          user_id: myId,
          phone_number: phone.trim() || null,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });

      if (phoneError) {
        initialRef.current = { ...profileSnap, phone: initialRef.current?.phone || '' };
        Alert.alert(
          'Номер не сохранился',
          `Профиль сохранён, но номер телефона нет: ${phoneError.message}`
        );
        return;
      }

      initialRef.current = { ...profileSnap, phone: phone.trim() };
      bypassRef.current = true;
      Alert.alert('Готово ✅', 'Профиль сохранён', [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } catch (e) {
      Alert.alert('Ошибка', e?.message || 'Попробуй ещё раз');
    } finally {
      setSaving(false);
    }
  };

  const availView = () => {
    switch (avail) {
      case 'checking': return { icon: 'time-outline', color: '#888', text: 'Проверяем...' };
      case 'ok': return { icon: 'checkmark-circle', color: '#4CAF50', text: 'Свободно' };
      case 'same': return { icon: 'checkmark-circle', color: '#4CAF50', text: 'Это твоё имя' };
      case 'taken': return { icon: 'close-circle', color: '#FF4444', text: 'Уже занято' };
      case 'invalid':
        return {
          icon: 'alert-circle', color: '#FF9F43',
          text: 'От 3 до 24 символов: латиница, цифры, «_». Начинается с буквы',
        };
      default: return null;
    }
  };
  const availInfo = availView();

  if (!loaded) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#6C63FF" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Редактировать профиль</Text>
        <TouchableOpacity
          style={[styles.saveBtn, !canSave && styles.saveBtnOff]}
          onPress={save}
          disabled={!canSave}
        >
          {saving
            ? <ActivityIndicator size="small" color="#fff" />
            : <Text style={styles.saveText}>Сохранить</Text>
          }
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {/* Фото */}
        <View style={styles.avatarSection}>
          <TouchableOpacity onPress={showPhotoOptions} disabled={uploading} activeOpacity={0.85}>
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatar} contentFit="cover" transition={150} />
            ) : (
              <View style={[styles.avatar, styles.avatarFallback, { backgroundColor: avatarColor }]}>
                <Text style={styles.avatarEmoji}>{avatarEmoji}</Text>
              </View>
            )}
            <View style={styles.cameraBadge}>
              {uploading
                ? <ActivityIndicator size="small" color="#fff" />
                : <Ionicons name="camera" size={16} color="#fff" />
              }
            </View>
          </TouchableOpacity>
          <TouchableOpacity onPress={showPhotoOptions} disabled={uploading}>
            <Text style={styles.photoLink}>
              {avatarUrl ? 'Изменить фото' : 'Добавить фото'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Основное */}
        <View style={styles.card}>
          <Text style={styles.label}>Имя</Text>
          <View style={styles.inputBox}>
            <Ionicons name="person-outline" size={18} color="#666" />
            <TextInput
              style={styles.input}
              placeholder="Как тебя зовут"
              placeholderTextColor="#555"
              value={fullName}
              onChangeText={setFullName}
              maxLength={40}
            />
          </View>
          {fullName.trim().length > 0 && fullName.trim().length < 2 && (
            <Text style={styles.warn}>Минимум 2 символа</Text>
          )}

          <Text style={[styles.label, { marginTop: 16 }]}>Имя пользователя</Text>
          <View style={[
            styles.inputBox,
            avail === 'taken' && styles.inputBad,
            (avail === 'ok' || avail === 'same') && styles.inputGood,
          ]}>
            <Text style={styles.at}>@</Text>
            <TextInput
              style={styles.input}
              placeholder="username"
              placeholderTextColor="#555"
              value={username}
              onChangeText={(t) => setUsername(normalizeUsername(t))}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={24}
            />
            {availInfo && avail !== 'invalid' && (
              avail === 'checking'
                ? <ActivityIndicator size="small" color="#888" />
                : <Ionicons name={availInfo.icon} size={20} color={availInfo.color} />
            )}
          </View>
          {availInfo ? (
            <Text style={[styles.hint, { color: availInfo.color }]}>{availInfo.text}</Text>
          ) : (
            <Text style={styles.hint}>По нему тебя найдут в поиске</Text>
          )}

          <Text style={[styles.label, { marginTop: 16 }]}>О себе</Text>
          <View style={[styles.inputBox, { alignItems: 'flex-start' }]}>
            <TextInput
              style={[styles.input, { height: 84, textAlignVertical: 'top' }]}
              placeholder="Пара слов о тебе"
              placeholderTextColor="#555"
              value={bio}
              onChangeText={setBio}
              multiline
              maxLength={150}
            />
          </View>
          <Text style={styles.counter}>{bio.length}/150</Text>

          <Text style={[styles.label, { marginTop: 8 }]}>Телефон</Text>
          <View style={[styles.inputBox, !phoneOk && styles.inputBad]}>
            <Ionicons name="call-outline" size={18} color="#666" />
            <TextInput
              style={styles.input}
              placeholder="+7 777 777 77 77"
              placeholderTextColor="#555"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              maxLength={20}
            />
          </View>
          {!phoneOk ? (
            <Text style={[styles.hint, { color: '#FF9F43' }]}>
              Проверь номер: от 6 до 15 цифр
            </Text>
          ) : (
            <Text style={styles.hint}>
              Номер хранится закрыто. Другим он виден, только если ты разрешишь в
              «Приватность и безопасность»
            </Text>
          )}
        </View>

        {/* Аватар без фото */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Аватар без фото</Text>
          <Text style={styles.hint}>
            Показывается, пока у тебя нет фото
          </Text>

          <Text style={[styles.label, { marginTop: 12 }]}>Эмодзи</Text>
          <View style={styles.grid}>
            {EMOJIS.map((e) => (
              <TouchableOpacity
                key={e}
                style={[styles.emojiBtn, avatarEmoji === e && styles.pickerActive]}
                onPress={() => setAvatarEmoji(e)}
              >
                <Text style={styles.emojiText}>{e}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.label, { marginTop: 14 }]}>Цвет</Text>
          <View style={styles.grid}>
            {COLORS.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.colorBtn, { backgroundColor: c }, avatarColor === c && styles.colorActive]}
                onPress={() => setAvatarColor(c)}
              >
                {avatarColor === c && <Ionicons name="checkmark" size={18} color="#fff" />}
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  loading: {
    flex: 1, backgroundColor: '#07070F',
    alignItems: 'center', justifyContent: 'center',
  },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 16, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '800', color: '#fff' },
  saveBtn: {
    backgroundColor: '#6C63FF', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 9, minWidth: 96, alignItems: 'center',
  },
  saveBtnOff: { opacity: 0.35 },
  saveText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  content: { padding: 16 },
  avatarSection: { alignItems: 'center', marginBottom: 18, marginTop: 6 },
  avatar: { width: 112, height: 112, borderRadius: 56 },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarEmoji: { fontSize: 54 },
  cameraBadge: {
    position: 'absolute', right: 0, bottom: 0,
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: '#6C63FF', alignItems: 'center', justifyContent: 'center',
    borderWidth: 3, borderColor: '#07070F',
  },
  photoLink: { color: '#8F88FF', fontSize: 14, fontWeight: '700', marginTop: 10 },
  card: {
    backgroundColor: '#111120', borderRadius: 20, padding: 16, marginBottom: 14,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  cardTitle: { color: '#fff', fontSize: 15, fontWeight: '800', marginBottom: 2 },
  label: {
    color: '#777', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', marginBottom: 6,
  },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#0D0D1A', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 12,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  inputBad: { borderColor: '#FF4444' },
  inputGood: { borderColor: '#2E7D32' },
  input: { flex: 1, color: '#fff', fontSize: 15 },
  at: { color: '#8F88FF', fontSize: 17, fontWeight: '700' },
  hint: { color: '#666', fontSize: 12, marginTop: 6, lineHeight: 17 },
  warn: { color: '#FF9F43', fontSize: 12, marginTop: 6 },
  counter: { color: '#555', fontSize: 11, textAlign: 'right', marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emojiBtn: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: '#0D0D1A',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#1A1A2E',
  },
  pickerActive: { borderColor: '#6C63FF', backgroundColor: '#1A1A3E' },
  emojiText: { fontSize: 22 },
  colorBtn: {
    width: 38, height: 38, borderRadius: 19,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 3, borderColor: 'transparent',
  },
  colorActive: { borderColor: '#fff' },
});
