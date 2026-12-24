import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, Switch,
  Alert, ActivityIndicator, Modal, TextInput,
  KeyboardAvoidingView, Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { startPresence, stopPresence } from '../lib/presence';

function SwitchRow({ icon, color, title, sub, value, onChange, last }) {
  return (
    <View style={[styles.row, !last && styles.rowBorder]}>
      <View style={[styles.rowIcon, { backgroundColor: color + '22' }]}>
        <Ionicons name={icon} size={20} color={color} />
      </View>
      <View style={styles.rowInfo}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub}>{sub}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: '#1A1A2E', true: color }}
        thumbColor="#fff"
      />
    </View>
  );
}

function NavRow({ icon, color, title, sub, onPress, last, danger }) {
  return (
    <TouchableOpacity
      style={[styles.row, !last && styles.rowBorder]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <View style={[styles.rowIcon, { backgroundColor: color + '22' }]}>
        <Ionicons name={icon} size={20} color={color} />
      </View>
      <View style={styles.rowInfo}>
        <Text style={[styles.rowTitle, danger && { color: '#FF4444' }]}>{title}</Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color="#3A3A55" />
    </TouchableOpacity>
  );
}

export default function SettingsScreen({ navigation }) {
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState({});

  const [showPassword, setShowPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const userIdRef = useRef(null);

  useEffect(() => {
    (async () => {
      const { data: { user: u } } = await supabase.auth.getUser();
      if (!u) return;
      userIdRef.current = u.id;
      setUser(u);
      const { data } = await supabase
        .from('profiles').select('*').eq('id', u.id).maybeSingle();
      setProfile(data || {});
      setLoading(false);
    })();
  }, []);

  // Тумблеры сохраняются сразу. Если база отказала, возвращаем как было.
  const updateField = async (field, value) => {
    const uid = userIdRef.current;
    if (!uid) return false;
    const previous = profile[field];
    setProfile((p) => ({ ...p, [field]: value }));

    const { error } = await supabase
      .from('profiles')
      .upsert({ id: uid, [field]: value }, { onConflict: 'id' });

    if (error) {
      setProfile((p) => ({ ...p, [field]: previous }));
      Alert.alert('Не удалось сохранить', error.message);
      return false;
    }
    return true;
  };

  const toggleOnline = async (value) => {
    const ok = await updateField('online_visible', value);
    if (ok) {
      // Перезапускаем «присутствие», чтобы настройка подействовала сразу
      await stopPresence(userIdRef.current);
      startPresence(userIdRef.current);
    }
  };

  const changePassword = async () => {
    if (newPassword.length < 8) {
      Alert.alert('Слишком короткий пароль', 'Минимум 8 символов');
      return;
    }
    if (newPassword !== repeatPassword) {
      Alert.alert('Пароли не совпадают', 'Введи один и тот же пароль дважды');
      return;
    }
    setSavingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSavingPassword(false);

    if (error) {
      Alert.alert('Не удалось сменить пароль', error.message);
      return;
    }
    setShowPassword(false);
    setNewPassword('');
    setRepeatPassword('');
    Alert.alert('Готово ✅', 'Пароль изменён');
  };

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#6C63FF" />
      </View>
    );
  }

  const lastSeen = profile.last_seen_visibility === 'nobody' ? 'nobody' : 'everyone';
  const verified = !!user?.email_confirmed_at;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Приватность и безопасность</Text>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        {/* Аккаунт */}
        <Text style={styles.sectionTitle}>Аккаунт</Text>
        <View style={styles.card}>
          <View style={[styles.row, styles.rowBorder]}>
            <View style={[styles.rowIcon, { backgroundColor: '#6C63FF22' }]}>
              <Ionicons name="mail-outline" size={20} color="#6C63FF" />
            </View>
            <View style={styles.rowInfo}>
              <Text style={styles.rowTitle} numberOfLines={1}>{user?.email}</Text>
              <Text style={[styles.rowSub, { color: verified ? '#4CAF50' : '#FF9F43' }]}>
                {verified ? 'Почта подтверждена' : 'Почта не подтверждена'}
              </Text>
            </View>
          </View>
          <NavRow
            icon="key-outline" color="#FFC107" title="Сменить пароль"
            sub="Минимум 8 символов" last
            onPress={() => setShowPassword(true)}
          />
        </View>

        {/* Приватность */}
        <Text style={styles.sectionTitle}>Приватность</Text>
        <View style={styles.card}>
          <SwitchRow
            icon="ellipse" color="#4CAF50"
            title="Показывать, что я в сети"
            sub="Если выключить, ты не увидишь статус других"
            value={profile.online_visible !== false}
            onChange={toggleOnline}
          />
          <SwitchRow
            icon="call" color="#6C63FF"
            title="Показывать номер телефона"
            sub="Виден в твоём профиле другим людям"
            value={profile.phone_visible === true}
            onChange={(v) => updateField('phone_visible', v)}
          />
          <SwitchRow
            icon="albums" color="#FF9F43"
            title="Показывать мои истории"
            sub="Иначе их увидишь только ты"
            value={profile.stories_visible !== false}
            onChange={(v) => updateField('stories_visible', v)}
            last
          />
        </View>

        <Text style={styles.sectionTitle}>Время последнего визита</Text>
        <View style={styles.segment}>
          {[
            { id: 'everyone', label: '👥 Все видят' },
            { id: 'nobody', label: '🚫 Никто' },
          ].map((o) => (
            <TouchableOpacity
              key={o.id}
              style={[styles.segmentBtn, lastSeen === o.id && styles.segmentBtnActive]}
              onPress={() => lastSeen !== o.id && updateField('last_seen_visibility', o.id)}
            >
              <Text style={[styles.segmentText, lastSeen === o.id && styles.segmentTextActive]}>
                {o.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.note}>
          Если скрыть, другие увидят «был(а) недавно».
        </Text>

        {/* Безопасность */}
        <Text style={styles.sectionTitle}>Безопасность</Text>
        <View style={styles.card}>
          <NavRow
            icon="ban-outline" color="#FF4444" title="Заблокированные"
            sub="Люди, которым ты закрыл доступ" last
            onPress={() => navigation.navigate('BlockedUsers')}
          />
        </View>

        {/* Данные */}
        <Text style={styles.sectionTitle}>Данные</Text>
        <View style={styles.card}>
          <NavRow
            icon="shield-checkmark-outline" color="#00D2D3"
            title="Политика конфиденциальности"
            onPress={() => navigation.navigate('Privacy')}
          />
          <NavRow
            icon="reader-outline" color="#FF9F43"
            title="Условия использования"
            onPress={() => navigation.navigate('Terms')}
          />
          <NavRow
            icon="trash-outline" color="#FF4444"
            title="Удалить аккаунт"
            sub="Все данные будут удалены безвозвратно"
            danger last
            onPress={() => navigation.navigate('DeleteAccount')}
          />
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Смена пароля */}
      <Modal visible={showPassword} transparent animationType="slide">
        <KeyboardAvoidingView
          style={styles.modalWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <TouchableOpacity
            style={styles.backdrop}
            activeOpacity={1}
            onPress={() => !savingPassword && setShowPassword(false)}
          />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>Новый пароль</Text>

            <View style={styles.inputBox}>
              <Ionicons name="lock-closed-outline" size={18} color="#666" />
              <TextInput
                style={styles.input}
                placeholder="Новый пароль"
                placeholderTextColor="#555"
                value={newPassword}
                onChangeText={setNewPassword}
                secureTextEntry
                autoCapitalize="none"
              />
            </View>
            <View style={[styles.inputBox, { marginTop: 10 }]}>
              <Ionicons name="lock-closed-outline" size={18} color="#666" />
              <TextInput
                style={styles.input}
                placeholder="Повтори пароль"
                placeholderTextColor="#555"
                value={repeatPassword}
                onChangeText={setRepeatPassword}
                secureTextEntry
                autoCapitalize="none"
              />
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, savingPassword && { opacity: 0.7 }]}
              onPress={changePassword}
              disabled={savingPassword}
            >
              {savingPassword
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.primaryText}>Сменить пароль</Text>
              }
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  loading: {
    flex: 1, backgroundColor: '#07070F',
    alignItems: 'center', justifyContent: 'center',
  },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '800', color: '#fff' },
  content: { padding: 16 },
  sectionTitle: {
    color: '#666', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', marginTop: 18, marginBottom: 8, marginLeft: 4,
  },
  card: {
    backgroundColor: '#111120', borderRadius: 20,
    borderWidth: 1, borderColor: '#1A1A2E', overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#1A1A2E' },
  rowIcon: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  rowInfo: { flex: 1 },
  rowTitle: { color: '#fff', fontSize: 15, fontWeight: '600' },
  rowSub: { color: '#666', fontSize: 12, marginTop: 2, lineHeight: 16 },
  segment: {
    flexDirection: 'row', backgroundColor: '#111120', borderRadius: 14,
    padding: 3, borderWidth: 1, borderColor: '#1A1A2E',
  },
  segmentBtn: { flex: 1, paddingVertical: 11, borderRadius: 11, alignItems: 'center' },
  segmentBtnActive: { backgroundColor: '#6C63FF' },
  segmentText: { color: '#777', fontSize: 14, fontWeight: '600' },
  segmentTextActive: { color: '#fff' },
  note: { color: '#555', fontSize: 12, marginTop: 8, marginLeft: 4 },
  modalWrap: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.65)' },
  sheet: {
    backgroundColor: '#111120', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 20, paddingTop: 10,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  handle: {
    alignSelf: 'center', width: 40, height: 4, borderRadius: 2,
    backgroundColor: '#2A2A3E', marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 18, fontWeight: '800', color: '#fff',
    textAlign: 'center', marginBottom: 16,
  },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#0D0D1A', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 13,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  input: { flex: 1, color: '#fff', fontSize: 15 },
  primaryBtn: {
    backgroundColor: '#6C63FF', borderRadius: 14, paddingVertical: 15,
    alignItems: 'center', justifyContent: 'center', marginTop: 16,
  },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
