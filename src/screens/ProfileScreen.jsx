import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  ActivityIndicator, Alert, RefreshControl, Share, StatusBar
} from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { setOffline, stopPresence } from '../lib/presence';
import { unregisterPushToken } from '../lib/notifications';

const withAlpha = (hex, alpha) => {
  if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) {
    return hex + Math.round(alpha * 255).toString(16).padStart(2, '0');
  }
  return `rgba(108,99,255,${alpha})`;
};

const TILES = [
  { icon: 'bookmark', label: 'Избранное', screen: 'SavedMessages', color: '#FF9F43' },
  { icon: 'call', label: 'Звонки', screen: 'CallSummaries', color: '#6C63FF' },
  { icon: 'trophy', label: 'Награды', screen: 'Achievements', color: '#FFC107' },
  { icon: 'language', label: 'Перевод', screen: 'Translate', color: '#00D2D3' },
];

const SECTIONS = [
  {
    title: 'Аккаунт',
    items: [
      { icon: 'create-outline', label: 'Редактировать профиль', sub: 'Фото, имя, @username, о себе', screen: 'EditProfile', color: '#6C63FF' },
      { icon: 'shield-checkmark-outline', label: 'Приватность и безопасность', sub: 'Кто видит тебя, пароль', screen: 'Settings', color: '#4CAF50' },
      { icon: 'ban-outline', label: 'Заблокированные', sub: 'Список блокировок', screen: 'BlockedUsers', color: '#FF4444' },
    ],
  },
  {
    title: 'Поддержка',
    items: [
      { icon: 'help-circle-outline', label: 'Помощь', sub: 'Вопросы и связь с поддержкой', screen: 'Help', color: '#A29BFE' },
      { icon: 'lock-closed-outline', label: 'Конфиденциальность', sub: 'Политика данных', screen: 'Privacy', color: '#00D2D3' },
      { icon: 'reader-outline', label: 'Условия использования', sub: 'Правила сервиса', screen: 'Terms', color: '#FF9F43' },
    ],
  },
];

export default function ProfileScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState(null);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setLoading(false);
      return;
    }
    setEmail(user.email || '');

    const [profileRes, privateRes] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('profile_private').select('phone_number').eq('user_id', user.id).maybeSingle(),
    ]);

    setError(profileRes.error ? (profileRes.error.message || 'Не удалось загрузить профиль') : null);
    setPhone(privateRes.data?.phone_number || '');
    setProfile({
      ...(profileRes.data || {}),
      id: user.id,
      full_name: profileRes.data?.full_name || user.user_metadata?.full_name || 'Пользователь',
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const unsub = navigation.addListener('focus', load);
    return unsub;
  }, [navigation, load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const shareProfile = async () => {
    const message = profile?.custom_username
      ? `Я в Worldgram, найди меня: @${profile.custom_username}`
      : 'Я в Worldgram. Присоединяйся!';
    try {
      await Share.share({ message });
    } catch (e) { }
  };

  const handleLogout = () => {
    Alert.alert('Выйти из аккаунта?', '', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Выйти', style: 'destructive',
        onPress: async () => {
          try {
            // Пока мы ещё авторизованы: отключаем уведомления и ставим «не в сети»
            await unregisterPushToken();
            const { data: { user } } = await supabase.auth.getUser();
            if (user) {
              stopPresence(user.id);
              await setOffline(user.id);
            }
          } catch (e) { }
          await supabase.auth.signOut();
          const root = navigation.getParent() || navigation;
          root.reset({ index: 0, routes: [{ name: 'Login' }] });
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#6C63FF" />
      </View>
    );
  }

  const color = profile?.avatar_color || '#6C63FF';
  const emoji = profile?.avatar_emoji || '😊';

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6C63FF" />
        }
      >
        {/* Обложка */}
        <LinearGradient
          colors={[withAlpha(color, 0.6), withAlpha(color, 0.15), '#07070F']}
          style={[styles.hero, { paddingTop: insets.top + 10 }]}
        >
          <View style={styles.heroTop}>
            <Text style={styles.heroTitle}>Профиль</Text>
            <TouchableOpacity
              style={styles.heroBtn}
              onPress={() => navigation.navigate('Settings')}
            >
              <Ionicons name="settings-outline" size={20} color="#fff" />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => navigation.navigate('EditProfile')}
            style={[styles.avatarWrap, { shadowColor: color }]}
          >
            {profile?.avatar_url ? (
              <Image
                source={{ uri: profile.avatar_url }}
                style={styles.avatar}
                contentFit="cover"
                transition={150}
              />
            ) : (
              <View style={[styles.avatar, styles.avatarFallback, { backgroundColor: color }]}>
                <Text style={styles.avatarEmoji}>{emoji}</Text>
              </View>
            )}
            <View style={styles.cameraBadge}>
              <Ionicons name="camera" size={15} color="#fff" />
            </View>
          </TouchableOpacity>

          <Text style={styles.name} numberOfLines={1}>{profile?.full_name}</Text>

          {profile?.custom_username ? (
            <Text style={styles.username}>@{profile.custom_username}</Text>
          ) : (
            <TouchableOpacity onPress={() => navigation.navigate('EditProfile')}>
              <Text style={styles.addLink}>+ Придумать @username</Text>
            </TouchableOpacity>
          )}

          {profile?.bio ? (
            <Text style={styles.bio}>{profile.bio}</Text>
          ) : (
            <TouchableOpacity onPress={() => navigation.navigate('EditProfile')}>
              <Text style={styles.addLink}>+ Рассказать о себе</Text>
            </TouchableOpacity>
          )}

          {phone ? (
            <View style={styles.phoneRow}>
              <Ionicons
                name={profile?.phone_visible ? 'call-outline' : 'lock-closed-outline'}
                size={14}
                color="#A29BFE"
              />
              <Text style={styles.phoneText}>
                {phone}{profile?.phone_visible ? '' : ' · скрыт'}
              </Text>
            </View>
          ) : null}

          <View style={styles.heroActions}>
            <TouchableOpacity
              style={styles.primaryAction}
              onPress={() => navigation.navigate('EditProfile')}
            >
              <Ionicons name="create-outline" size={18} color="#fff" />
              <Text style={styles.primaryActionText}>Изменить</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryAction} onPress={shareProfile}>
              <Ionicons name="share-outline" size={18} color="#fff" />
              <Text style={styles.primaryActionText}>Поделиться</Text>
            </TouchableOpacity>
          </View>
        </LinearGradient>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>Профиль загружен не полностью: {error}</Text>
          </View>
        ) : null}

        {/* Быстрые плитки */}
        <View style={styles.tiles}>
          {TILES.map((t) => (
            <TouchableOpacity
              key={t.screen}
              style={styles.tile}
              activeOpacity={0.75}
              onPress={() => navigation.navigate(t.screen)}
            >
              <View style={[styles.tileIcon, { backgroundColor: t.color + '22' }]}>
                <Ionicons name={t.icon} size={22} color={t.color} />
              </View>
              <Text style={styles.tileLabel} numberOfLines={1}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Меню */}
        {SECTIONS.map((section) => (
          <View key={section.title} style={styles.section}>
            <Text style={styles.sectionTitle}>{section.title}</Text>
            <View style={styles.card}>
              {section.items.map((item, i) => (
                <TouchableOpacity
                  key={item.screen}
                  style={[styles.menuRow, i < section.items.length - 1 && styles.menuRowBorder]}
                  activeOpacity={0.7}
                  onPress={() => navigation.navigate(item.screen)}
                >
                  <View style={[styles.menuIcon, { backgroundColor: item.color + '22' }]}>
                    <Ionicons name={item.icon} size={20} color={item.color} />
                  </View>
                  <View style={styles.menuInfo}>
                    <Text style={styles.menuLabel}>{item.label}</Text>
                    <Text style={styles.menuSub}>{item.sub}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#3A3A55" />
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ))}

        {/* Выход */}
        <TouchableOpacity style={styles.logout} onPress={handleLogout} activeOpacity={0.8}>
          <Ionicons name="log-out-outline" size={20} color="#FF4444" />
          <Text style={styles.logoutText}>Выйти из аккаунта</Text>
        </TouchableOpacity>
        {email ? <Text style={styles.emailText}>{email}</Text> : null}

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  loading: {
    flex: 1, backgroundColor: '#07070F',
    alignItems: 'center', justifyContent: 'center',
  },
  hero: { alignItems: 'center', paddingHorizontal: 20, paddingBottom: 22 },
  heroTop: {
    width: '100%', flexDirection: 'row',
    alignItems: 'center', justifyContent: 'space-between', marginBottom: 14,
  },
  heroTitle: { fontSize: 26, fontWeight: '800', color: '#fff' },
  heroBtn: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center', justifyContent: 'center',
  },
  avatarWrap: {
    marginBottom: 14,
    shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.7, shadowRadius: 22,
    elevation: 16,
  },
  avatar: {
    width: 112, height: 112, borderRadius: 56,
    borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)',
  },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarEmoji: { fontSize: 54 },
  cameraBadge: {
    position: 'absolute', right: 2, bottom: 2,
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#6C63FF', alignItems: 'center', justifyContent: 'center',
    borderWidth: 3, borderColor: '#07070F',
  },
  name: { fontSize: 26, fontWeight: '800', color: '#fff', marginBottom: 4, maxWidth: '90%' },
  username: { fontSize: 15, color: '#D0CCFF', fontWeight: '600', marginBottom: 8 },
  addLink: { fontSize: 14, color: '#C9C5FF', fontWeight: '600', marginBottom: 8 },
  bio: {
    fontSize: 14, color: '#E8E8F5', textAlign: 'center',
    lineHeight: 20, maxWidth: 300, marginBottom: 8,
  },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  phoneText: { color: '#D0CCFF', fontSize: 13 },
  heroActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  primaryAction: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#6C63FF', borderRadius: 16,
    paddingHorizontal: 22, paddingVertical: 12,
  },
  secondaryAction: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 16,
    paddingHorizontal: 22, paddingVertical: 12,
  },
  primaryActionText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  errorBox: {
    marginHorizontal: 16, marginTop: 8, padding: 12, borderRadius: 12,
    backgroundColor: '#1A0A0A', borderWidth: 1, borderColor: '#3A1A1A',
  },
  errorText: { color: '#FF8A8A', fontSize: 12 },
  tiles: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 14 },
  tile: {
    flex: 1, alignItems: 'center', gap: 8, paddingVertical: 14,
    backgroundColor: '#111120', borderRadius: 18,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  tileIcon: {
    width: 46, height: 46, borderRadius: 23,
    alignItems: 'center', justifyContent: 'center',
  },
  tileLabel: { color: '#fff', fontSize: 12, fontWeight: '600' },
  section: { marginTop: 22, paddingHorizontal: 16 },
  sectionTitle: {
    color: '#666', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', marginBottom: 8, marginLeft: 4,
  },
  card: {
    backgroundColor: '#111120', borderRadius: 20,
    borderWidth: 1, borderColor: '#1A1A2E', overflow: 'hidden',
  },
  menuRow: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 14 },
  menuRowBorder: { borderBottomWidth: 1, borderBottomColor: '#1A1A2E' },
  menuIcon: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  menuInfo: { flex: 1 },
  menuLabel: { color: '#fff', fontSize: 15, fontWeight: '600', marginBottom: 2 },
  menuSub: { color: '#666', fontSize: 12 },
  logout: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, marginHorizontal: 16, marginTop: 24, padding: 16,
    backgroundColor: '#1A0A0A', borderRadius: 18,
    borderWidth: 1, borderColor: '#3A1A1A',
  },
  logoutText: { color: '#FF4444', fontSize: 16, fontWeight: '700' },
  emailText: { color: '#444', fontSize: 12, textAlign: 'center', marginTop: 12 },
});
