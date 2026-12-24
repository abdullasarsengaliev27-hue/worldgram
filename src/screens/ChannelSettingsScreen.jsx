import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView,
  Switch, Alert, ActivityIndicator, Share, KeyboardAvoidingView,
  Platform, StatusBar
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { formatCount, pluralSubs } from '../lib/format';

const EMOJIS = [
  '📢', '🎵', '📰', '🎮', '💼', '📚', '🌍', '🔥',
  '💡', '🎯', '🎬', '⚽', '🍕', '✈️', '💻', '🎨',
];
const PALETTE = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#A29BFE', '#FFC107'];

const colorFor = (key) => {
  const s = String(key || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

const nameOf = (p) => p?.full_name || (p?.custom_username ? `@${p.custom_username}` : 'Пользователь');

function MemberAvatar({ profile, id, size = 42 }) {
  const style = { width: size, height: size, borderRadius: size / 2 };
  if (profile?.avatar_url) {
    return <Image source={{ uri: profile.avatar_url }} style={style} contentFit="cover" />;
  }
  return (
    <View
      style={[style, styles.avatarFallback, { backgroundColor: profile?.avatar_color || colorFor(id) }]}
    >
      <Text style={[styles.avatarLetter, { fontSize: size * 0.42 }]}>
        {nameOf(profile).replace('@', '')[0]?.toUpperCase() || '?'}
      </Text>
    </View>
  );
}

export default function ChannelSettingsScreen({ route, navigation }) {
  const { channelId } = route.params;
  const insets = useSafeAreaInsets();

  const [channel, setChannel] = useState(null);
  const [myRole, setMyRole] = useState(null);
  const [myId, setMyId] = useState(null);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [avatar, setAvatar] = useState('📢');
  const [isPublic, setIsPublic] = useState(true);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const isAdmin = myRole === 'admin';
  const isCreator = !!channel && channel.created_by === myId;

  const fillForm = (ch) => {
    setName(ch.name || '');
    setDesc(ch.description || '');
    setAvatar(ch.avatar || '📢');
    setIsPublic(ch.is_public !== false);
  };

  const loadMembers = useCallback(async () => {
    const { data } = await supabase
      .from('channel_members')
      .select('user_id, role, created_at, profiles(full_name, custom_username, avatar_url, avatar_color)')
      .eq('channel_id', channelId)
      .order('created_at', { ascending: true })
      .limit(200);
    setMembers(data || []);
  }, [channelId]);

  const load = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    setMyId(uid);

    const [chRes, meRes] = await Promise.all([
      supabase.from('channels').select('*').eq('id', channelId).maybeSingle(),
      supabase.from('channel_members').select('role')
        .eq('channel_id', channelId).eq('user_id', uid).maybeSingle(),
    ]);

    if (!chRes.data) {
      Alert.alert('Канал недоступен', 'Возможно, его удалили', [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
      return;
    }

    setChannel(chRes.data);
    fillForm(chRes.data);
    setMyRole(meRes.data?.role || null);
    if (meRes.data?.role === 'admin') await loadMembers();
    setLoading(false);
  }, [channelId, loadMembers, navigation]);

  useEffect(() => {
    load();
  }, []);

  const dirty = useMemo(() => {
    if (!channel) return false;
    return (
      name.trim() !== (channel.name || '') ||
      desc.trim() !== (channel.description || '') ||
      avatar !== (channel.avatar || '📢') ||
      isPublic !== (channel.is_public !== false)
    );
  }, [channel, name, desc, avatar, isPublic]);

  const canSave = dirty && name.trim().length >= 3 && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    const { data, error } = await supabase
      .from('channels')
      .update({
        name: name.trim(),
        description: desc.trim() || null,
        avatar,
        is_public: isPublic,
      })
      .eq('id', channelId)
      .select()
      .single();
    setSaving(false);

    if (error || !data) {
      Alert.alert('Не удалось сохранить', error?.message || 'Нет прав на изменение канала');
      return;
    }
    setChannel(data);
    fillForm(data);
    Alert.alert('Готово ✅', 'Настройки канала сохранены');
  };

  const shareCode = async () => {
    if (!channel?.invite_code) return;
    try {
      await Share.share({
        message:
          `Вступай в канал «${channel.name}» в Worldgram!\n` +
          `В приложении: Каналы → значок ключа → код приглашения:\n\n${channel.invite_code}`,
      });
    } catch (e) { }
  };

  const regenerate = () => {
    Alert.alert(
      'Создать новый код?',
      'Старый код перестанет работать. Те, кто уже в канале, останутся.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Создать',
          onPress: async () => {
            setRegenerating(true);
            const { data, error } = await supabase.rpc('regenerate_invite_code', { cid: channelId });
            setRegenerating(false);
            if (error || !data) {
              Alert.alert('Не удалось', error?.message || 'Попробуй ещё раз');
              return;
            }
            setChannel((prev) => ({ ...prev, invite_code: data }));
          },
        },
      ]
    );
  };

  const changeRole = async (member, role) => {
    const { data, error } = await supabase
      .from('channel_members')
      .update({ role })
      .eq('channel_id', channelId)
      .eq('user_id', member.user_id)
      .select('user_id');
    if (error || !data?.length) {
      Alert.alert('Не удалось изменить права', error?.message || 'Нет прав на это действие');
      return;
    }
    setMembers((prev) => prev.map((m) => (m.user_id === member.user_id ? { ...m, role } : m)));
  };

  const removeMember = (member) => {
    Alert.alert(`Удалить ${nameOf(member.profiles)}?`, 'Человек потеряет доступ к каналу', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить', style: 'destructive',
        onPress: async () => {
          const { data, error } = await supabase
            .from('channel_members')
            .delete()
            .eq('channel_id', channelId)
            .eq('user_id', member.user_id)
            .select('user_id');
          if (error || !data?.length) {
            Alert.alert('Не удалось удалить', error?.message || 'Нет прав на это действие');
            return;
          }
          setMembers((prev) => prev.filter((m) => m.user_id !== member.user_id));
          setChannel((prev) => ({
            ...prev,
            subscribers_count: Math.max(0, (prev?.subscribers_count || 1) - 1),
          }));
        },
      },
    ]);
  };

  const openMemberMenu = (member) => {
    if (member.user_id === myId || member.user_id === channel.created_by) return;
    const buttons = [
      {
        text: '👤 Профиль',
        onPress: () => navigation.navigate('UserProfile', { userId: member.user_id }),
      },
    ];
    if (isCreator) {
      buttons.push(
        member.role === 'admin'
          ? { text: 'Снять права админа', onPress: () => changeRole(member, 'subscriber') }
          : { text: '👑 Сделать админом', onPress: () => changeRole(member, 'admin') }
      );
    }
    if (isCreator || member.role !== 'admin') {
      buttons.push({
        text: 'Удалить из канала', style: 'destructive', onPress: () => removeMember(member),
      });
    }
    buttons.push({ text: 'Отмена', style: 'cancel' });
    Alert.alert(nameOf(member.profiles), '', buttons);
  };

  const backToChannels = () => navigation.navigate('Main', { screen: 'Channels' });

  const leave = () => {
    Alert.alert('Покинуть канал?', '', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Покинуть', style: 'destructive',
        onPress: async () => {
          const { data, error } = await supabase
            .from('channel_members')
            .delete()
            .eq('channel_id', channelId)
            .eq('user_id', myId)
            .select('user_id');
          if (error || !data?.length) {
            Alert.alert('Не удалось выйти', error?.message || 'Попробуй ещё раз');
            return;
          }
          backToChannels();
        },
      },
    ]);
  };

  const deleteChannel = () => {
    Alert.alert(
      'Удалить канал?',
      'Все посты и комментарии будут удалены у всех подписчиков. Это нельзя отменить.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить навсегда', style: 'destructive',
          onPress: async () => {
            const { data, error } = await supabase
              .from('channels').delete().eq('id', channelId).select('id');
            if (error || !data?.length) {
              Alert.alert('Не удалось удалить', error?.message || 'Только создатель может удалить канал');
              return;
            }
            backToChannels();
          },
        },
      ]
    );
  };

  if (loading || !channel) {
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
      <StatusBar barStyle="light-content" />

      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>О канале</Text>
        {isCreator && (
          <TouchableOpacity
            style={[styles.saveBtn, !canSave && { opacity: 0.35 }]}
            onPress={save}
            disabled={!canSave}
          >
            {saving
              ? <ActivityIndicator size="small" color="#fff" />
              : <Text style={styles.saveText}>Сохранить</Text>
            }
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {/* Карточка */}
        <View style={styles.heroCard}>
          <View style={styles.heroAvatar}>
            <Text style={styles.heroEmoji}>{isCreator ? avatar : (channel.avatar || '📢')}</Text>
          </View>
          <Text style={styles.heroName} numberOfLines={2}>
            {isCreator ? (name.trim() || 'Название канала') : channel.name}
          </Text>
          <View style={styles.badges}>
            <View style={styles.badge}>
              <Ionicons name="people" size={13} color="#A29BFE" />
              <Text style={styles.badgeText}>
                {formatCount(channel.subscribers_count)} {pluralSubs(channel.subscribers_count)}
              </Text>
            </View>
            <View style={styles.badge}>
              <Ionicons
                name={channel.is_public ? 'globe-outline' : 'lock-closed'}
                size={13} color="#A29BFE"
              />
              <Text style={styles.badgeText}>
                {channel.is_public ? 'Публичный' : 'Закрытый'}
              </Text>
            </View>
          </View>
        </View>

        {/* Описание для не-создателей */}
        {!isCreator && channel.description ? (
          <View style={styles.card}>
            <Text style={styles.label}>Описание</Text>
            <Text style={styles.descText}>{channel.description}</Text>
          </View>
        ) : null}

        {/* Редактирование (только создатель) */}
        {isCreator && (
          <View style={styles.card}>
            <Text style={styles.label}>Название</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Название канала"
              placeholderTextColor="#555"
              maxLength={40}
            />

            <Text style={[styles.label, { marginTop: 14 }]}>Описание</Text>
            <TextInput
              style={[styles.input, { height: 80, textAlignVertical: 'top' }]}
              value={desc}
              onChangeText={setDesc}
              placeholder="О чём этот канал?"
              placeholderTextColor="#555"
              multiline
              maxLength={200}
            />

            <Text style={[styles.label, { marginTop: 14 }]}>Аватар</Text>
            <View style={styles.emojiGrid}>
              {EMOJIS.map((e) => (
                <TouchableOpacity
                  key={e}
                  style={[styles.emojiBtn, avatar === e && styles.emojiBtnOn]}
                  onPress={() => setAvatar(e)}
                >
                  <Text style={styles.emojiText}>{e}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchTitle}>
                  {isPublic ? '🌍 Публичный канал' : '🔒 Закрытый канал'}
                </Text>
                <Text style={styles.switchSub}>
                  {isPublic
                    ? 'Его видно в обзоре, можно подписаться'
                    : 'Вступить можно только по коду'}
                </Text>
              </View>
              <Switch
                value={isPublic}
                onValueChange={setIsPublic}
                trackColor={{ false: '#1A1A2E', true: '#6C63FF' }}
                thumbColor="#fff"
              />
            </View>
          </View>
        )}

        {/* Код приглашения */}
        {isAdmin && (
          <View style={styles.card}>
            <Text style={styles.label}>Код приглашения</Text>
            <View style={styles.codeBox}>
              <Text style={styles.codeText} selectable>{channel.invite_code || '—'}</Text>
            </View>
            <Text style={styles.codeHint}>
              Вход: Каналы → значок ключа → ввести код.
              {!channel.is_public ? ' Это единственный способ вступить в закрытый канал.' : ''}
            </Text>
            <View style={styles.codeActions}>
              <TouchableOpacity style={styles.codeBtn} onPress={shareCode}>
                <Ionicons name="share-outline" size={18} color="#fff" />
                <Text style={styles.codeBtnText}>Поделиться</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.codeBtn, styles.codeBtnAlt, regenerating && { opacity: 0.6 }]}
                onPress={regenerate}
                disabled={regenerating}
              >
                {regenerating
                  ? <ActivityIndicator size="small" color="#8F88FF" />
                  : <Ionicons name="refresh" size={18} color="#8F88FF" />
                }
                <Text style={[styles.codeBtnText, { color: '#8F88FF' }]}>Новый код</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Подписчики (видит админ) */}
        {isAdmin && (
          <View style={styles.card}>
            <Text style={styles.label}>Участники · {members.length}</Text>
            {members.map((m) => {
              const creator = m.user_id === channel.created_by;
              const me = m.user_id === myId;
              const tappable = !creator && !me;
              return (
                <TouchableOpacity
                  key={m.user_id}
                  style={styles.memberRow}
                  activeOpacity={tappable ? 0.7 : 1}
                  onPress={() => tappable && openMemberMenu(m)}
                >
                  <MemberAvatar profile={m.profiles} id={m.user_id} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberName} numberOfLines={1}>
                      {nameOf(m.profiles)}{me ? ' (ты)' : ''}
                    </Text>
                    {m.profiles?.custom_username && m.profiles?.full_name ? (
                      <Text style={styles.memberSub}>@{m.profiles.custom_username}</Text>
                    ) : null}
                  </View>
                  {creator ? (
                    <View style={[styles.rolePill, styles.roleCreator]}>
                      <Text style={[styles.roleText, { color: '#FFC107' }]}>👑 Создатель</Text>
                    </View>
                  ) : m.role === 'admin' ? (
                    <View style={styles.rolePill}>
                      <Text style={styles.roleText}>Админ</Text>
                    </View>
                  ) : tappable ? (
                    <Ionicons name="ellipsis-horizontal" size={18} color="#555" />
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Действия */}
        <View style={styles.card}>
          {!isCreator && (
            <TouchableOpacity style={styles.dangerRow} onPress={leave}>
              <Ionicons name="exit-outline" size={20} color="#FF9F43" />
              <Text style={[styles.dangerText, { color: '#FF9F43' }]}>Покинуть канал</Text>
            </TouchableOpacity>
          )}
          {isCreator && (
            <TouchableOpacity style={styles.dangerRow} onPress={deleteChannel}>
              <Ionicons name="trash-outline" size={20} color="#FF4444" />
              <Text style={styles.dangerText}>Удалить канал</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  loading: {
    flex: 1, backgroundColor: '#07070F', alignItems: 'center', justifyContent: 'center',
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
  saveBtn: {
    backgroundColor: '#6C63FF', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 9, minWidth: 96, alignItems: 'center',
  },
  saveText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  content: { padding: 16 },

  heroCard: { alignItems: 'center', paddingVertical: 18 },
  heroAvatar: {
    width: 96, height: 96, borderRadius: 48, backgroundColor: '#1A1A2E',
    alignItems: 'center', justifyContent: 'center', marginBottom: 12,
    borderWidth: 2, borderColor: '#6C63FF',
  },
  heroEmoji: { fontSize: 46 },
  heroName: {
    fontSize: 22, fontWeight: '800', color: '#fff',
    textAlign: 'center', maxWidth: '90%', marginBottom: 10,
  },
  badges: { flexDirection: 'row', gap: 8 },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#111120', borderRadius: 14,
    paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  badgeText: { color: '#C9C5FF', fontSize: 12, fontWeight: '600' },

  card: {
    backgroundColor: '#111120', borderRadius: 20, padding: 16, marginBottom: 14,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  label: {
    color: '#777', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', marginBottom: 8,
  },
  descText: { color: '#ddd', fontSize: 14, lineHeight: 20 },
  input: {
    backgroundColor: '#0D0D1A', borderRadius: 14, color: '#fff', fontSize: 15,
    paddingHorizontal: 14, paddingVertical: 12,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emojiBtn: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: '#0D0D1A',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#1A1A2E',
  },
  emojiBtnOn: { borderColor: '#6C63FF', backgroundColor: '#1A1A3E' },
  emojiText: { fontSize: 22 },
  switchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16,
    backgroundColor: '#0D0D1A', borderRadius: 14, padding: 14,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  switchTitle: { color: '#fff', fontSize: 14, fontWeight: '700', marginBottom: 2 },
  switchSub: { color: '#666', fontSize: 12, lineHeight: 16 },

  codeBox: {
    backgroundColor: '#0D0D1A', borderRadius: 14, paddingVertical: 16,
    alignItems: 'center', borderWidth: 1, borderColor: '#2A2A55',
  },
  codeText: { color: '#fff', fontSize: 22, fontWeight: '800', letterSpacing: 3 },
  codeHint: { color: '#666', fontSize: 12, lineHeight: 17, marginTop: 10 },
  codeActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  codeBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, backgroundColor: '#6C63FF', borderRadius: 14, paddingVertical: 13,
  },
  codeBtnAlt: {
    backgroundColor: 'rgba(108,99,255,0.12)',
    borderWidth: 1, borderColor: 'rgba(108,99,255,0.35)',
  },
  codeBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },

  memberRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8,
  },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: '#fff', fontWeight: '700' },
  memberName: { color: '#fff', fontSize: 15, fontWeight: '600' },
  memberSub: { color: '#8F88FF', fontSize: 12, marginTop: 1 },
  rolePill: {
    borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3,
    backgroundColor: 'rgba(108,99,255,0.15)',
    borderWidth: 1, borderColor: 'rgba(108,99,255,0.35)',
  },
  roleCreator: {
    backgroundColor: 'rgba(255,193,7,0.12)', borderColor: 'rgba(255,193,7,0.35)',
  },
  roleText: { color: '#A29BFE', fontSize: 11, fontWeight: '700' },

  dangerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  dangerText: { color: '#FF4444', fontSize: 15, fontWeight: '700' },
});
