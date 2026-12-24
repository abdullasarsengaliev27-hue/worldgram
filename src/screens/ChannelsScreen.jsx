import React, {
  useState, useEffect, useCallback, useRef, useMemo, memo
} from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList,
  Modal, Switch, Alert, ActivityIndicator, RefreshControl,
  KeyboardAvoidingView, Platform, ScrollView, StatusBar
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';

const EMOJIS = [
  '📢', '🎵', '📰', '🎮', '💼', '📚', '🌍', '🔥',
  '💡', '🎯', '🎬', '⚽', '🍕', '✈️', '💻', '🎨',
];

const formatCount = (n) => {
  const v = Number(n || 0);
  if (v >= 1000000) return `${(v / 1000000).toFixed(1).replace('.0', '')}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1).replace('.0', '')}K`;
  return String(v);
};

const pluralSubs = (n) => {
  const v = Math.abs(Number(n || 0)) % 100;
  const d = v % 10;
  if (v > 10 && v < 20) return 'подписчиков';
  if (d === 1) return 'подписчик';
  if (d >= 2 && d <= 4) return 'подписчика';
  return 'подписчиков';
};

const cleanTerm = (s) => (s || '').replace(/[%_\\,()]/g, ' ').trim();

const ChannelRow = memo(function ChannelRow({
  channel, joined, role, busy, onOpen, onSubscribe,
}) {
  return (
    <TouchableOpacity
      style={styles.row}
      activeOpacity={0.7}
      onPress={() => onOpen(channel)}
    >
      <View style={styles.avatar}>
        <Text style={styles.avatarEmoji}>{channel.avatar || '📢'}</Text>
      </View>

      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.rowName} numberOfLines={1}>{channel.name}</Text>
          {!channel.is_public && (
            <Ionicons name="lock-closed" size={12} color="#777" style={{ marginLeft: 6 }} />
          )}
          {role === 'admin' && (
            <View style={styles.adminPill}>
              <Text style={styles.adminPillText}>Админ</Text>
            </View>
          )}
        </View>
        {channel.description ? (
          <Text style={styles.rowDesc} numberOfLines={1}>{channel.description}</Text>
        ) : null}
        <Text style={styles.rowSubs}>
          {formatCount(channel.subscribers_count)} {pluralSubs(channel.subscribers_count)}
        </Text>
      </View>

      {joined ? (
        <Ionicons name="chevron-forward" size={18} color="#333" />
      ) : (
        <TouchableOpacity
          style={[styles.subBtn, busy && { opacity: 0.6 }]}
          onPress={() => onSubscribe(channel)}
          disabled={busy}
        >
          {busy
            ? <ActivityIndicator size="small" color="#fff" />
            : <Text style={styles.subBtnText}>Подписаться</Text>
          }
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );
});

export default function ChannelsScreen({ navigation }) {
  const insets = useSafeAreaInsets();

  const [myId, setMyId] = useState(null);
  const [tab, setTab] = useState('mine');
  const [mine, setMine] = useState([]);
  const [discover, setDiscover] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState(null);

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [avatar, setAvatar] = useState('📢');
  const [isPublic, setIsPublic] = useState(true);
  const [creating, setCreating] = useState(false);

  const [showJoin, setShowJoin] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);

  const myIdRef = useRef(null);
  const searchRef = useRef('');

  useEffect(() => { searchRef.current = search; }, [search]);

  const loadMine = useCallback(async (uid) => {
    const { data, error: err } = await supabase
      .from('channel_members')
      .select('role, created_at, channels(*)')
      .eq('user_id', uid)
      .order('created_at', { ascending: false });
    if (err) {
      setError(err.message || 'Не удалось загрузить каналы');
      return;
    }
    setError(null);
    setMine(
      (data || [])
        .filter((r) => r.channels)
        .map((r) => ({ ...r.channels, my_role: r.role }))
    );
  }, []);

  const loadDiscover = useCallback(async (term) => {
    let query = supabase
      .from('channels')
      .select('*')
      .eq('is_public', true)
      .order('subscribers_count', { ascending: false })
      .limit(50);
    const t = cleanTerm(term);
    if (t) query = query.ilike('name', `%${t}%`);
    const { data, error: err } = await query;
    if (err) {
      setError(err.message || 'Не удалось загрузить каналы');
      return;
    }
    setDiscover(data || []);
  }, []);

  const reloadAll = useCallback(async () => {
    const uid = myIdRef.current;
    if (!uid) return;
    await Promise.all([loadMine(uid), loadDiscover(searchRef.current)]);
    setLoading(false);
  }, [loadMine, loadDiscover]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (cancelled || !uid) return;
      myIdRef.current = uid;
      setMyId(uid);
      reloadAll();
    })();

    const unsub = navigation.addListener('focus', reloadAll);
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  // Поиск по обзору, с задержкой после ввода
  useEffect(() => {
    if (!myIdRef.current) return;
    const t = setTimeout(() => loadDiscover(search), 400);
    return () => clearTimeout(t);
  }, [search]);

  const onRefresh = async () => {
    setRefreshing(true);
    await reloadAll();
    setRefreshing(false);
  };

  const mineMap = useMemo(() => {
    const map = new Map();
    mine.forEach((c) => map.set(c.id, c.my_role));
    return map;
  }, [mine]);

  const mineFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? mine.filter((c) => c.name?.toLowerCase().includes(q)) : mine;
  }, [mine, search]);

  const openChannel = useCallback((ch) => {
    navigation.navigate('ChannelDetail', { channelId: ch.id, channelName: ch.name });
  }, [navigation]);

  const subscribe = useCallback(async (ch) => {
    if (!myIdRef.current) return;
    setBusyId(ch.id);
    const { error: err } = await supabase.from('channel_members').insert({
      channel_id: ch.id,
      user_id: myIdRef.current,
      role: 'subscriber',
    });
    setBusyId(null);

    if (err && err.code !== '23505') {
      Alert.alert('Не удалось подписаться', err.message);
      return;
    }
    await reloadAll();
    openChannel(ch);
  }, [reloadAll, openChannel]);

  const createChannel = async () => {
    const title = name.trim();
    if (title.length < 3) {
      Alert.alert('Слишком короткое название', 'Название должно быть не короче 3 символов');
      return;
    }
    setCreating(true);
    const { data, error: err } = await supabase
      .from('channels')
      .insert({
        name: title,
        description: desc.trim() || null,
        avatar,
        is_public: isPublic,
        created_by: myIdRef.current,
      })
      .select()
      .single();
    setCreating(false);

    if (err || !data) {
      Alert.alert('Не удалось создать канал', err?.message || 'Попробуй ещё раз');
      return;
    }

    setShowCreate(false);
    setName('');
    setDesc('');
    setAvatar('📢');
    setIsPublic(true);
    await reloadAll();
    openChannel(data);
  };

  const joinByCode = async () => {
    const code = joinCode.trim().toLowerCase();
    if (code.length < 4) {
      Alert.alert('Введи код', 'Код приглашения обычно состоит из 10 символов');
      return;
    }
    setJoining(true);
    const { data: cid, error: err } = await supabase.rpc('join_channel_by_code', { code });
    if (err) {
      setJoining(false);
      Alert.alert('Ошибка', err.message);
      return;
    }
    if (!cid) {
      setJoining(false);
      Alert.alert('Канал не найден', 'Проверь код приглашения');
      return;
    }

    const { data: ch } = await supabase
      .from('channels').select('id, name').eq('id', cid).maybeSingle();
    setJoining(false);
    setShowJoin(false);
    setJoinCode('');
    await reloadAll();
    navigation.navigate('ChannelDetail', {
      channelId: cid,
      channelName: ch?.name || 'Канал',
    });
  };

  const list = tab === 'mine' ? mineFiltered : discover;

  const renderItem = useCallback(({ item }) => (
    <ChannelRow
      channel={item}
      joined={mineMap.has(item.id)}
      role={mineMap.get(item.id)}
      busy={busyId === item.id}
      onOpen={openChannel}
      onSubscribe={subscribe}
    />
  ), [mineMap, busyId, openChannel, subscribe]);

  const empty = loading ? null : (
    <View style={styles.empty}>
      <Text style={styles.emptyEmoji}>{tab === 'mine' ? '📢' : '🔎'}</Text>
      <Text style={styles.emptyTitle}>
        {tab === 'mine'
          ? (search ? 'Ничего не найдено' : 'Ты пока ни на что не подписан')
          : 'Каналов не найдено'}
      </Text>
      {tab === 'mine' && !search && (
        <>
          <Text style={styles.emptySub}>
            Загляни в «Обзор» или создай собственный канал
          </Text>
          <View style={styles.emptyBtns}>
            <TouchableOpacity style={styles.emptyBtn} onPress={() => setTab('discover')}>
              <Ionicons name="compass" size={16} color="#fff" />
              <Text style={styles.emptyBtnText}>Обзор</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.emptyBtn, styles.emptyBtnAlt]}
              onPress={() => setShowCreate(true)}
            >
              <Ionicons name="add" size={18} color="#6C63FF" />
              <Text style={[styles.emptyBtnText, { color: '#6C63FF' }]}>Создать</Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.title}>Каналы</Text>
        <View style={styles.topActions}>
          <TouchableOpacity style={styles.topBtn} onPress={() => setShowJoin(true)}>
            <Ionicons name="key-outline" size={20} color="#6C63FF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.topBtn, styles.topBtnPrimary]}
            onPress={() => setShowCreate(true)}
          >
            <Ionicons name="add" size={24} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search" size={16} color="#666" />
        <TextInput
          style={styles.searchInput}
          placeholder="Поиск каналов"
          placeholderTextColor="#666"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />
        {search.length > 0 && (
          <TouchableOpacity onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={16} color="#666" />
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.tabs}>
        {[
          { id: 'mine', label: mine.length ? `Мои ${mine.length}` : 'Мои' },
          { id: 'discover', label: 'Обзор' },
        ].map((t) => (
          <TouchableOpacity
            key={t.id}
            style={[styles.tab, tab === t.id && styles.tabActive]}
            onPress={() => setTab(t.id)}
          >
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Не удалось загрузить каналы</Text>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={reloadAll}>
            <Text style={styles.retryText}>Повторить</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color="#6C63FF" />
        </View>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(c) => c.id}
          renderItem={renderItem}
          ListEmptyComponent={empty}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6C63FF" />
          }
          contentContainerStyle={{ paddingBottom: 30 }}
        />
      )}

      {/* Создание канала */}
      <Modal visible={showCreate} transparent animationType="slide">
        <KeyboardAvoidingView
          style={styles.modalWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => !creating && setShowCreate(false)}
          />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Новый канал</Text>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.previewRow}>
                <View style={styles.previewAvatar}>
                  <Text style={styles.previewEmoji}>{avatar}</Text>
                </View>
                <Text style={styles.previewName} numberOfLines={1}>
                  {name.trim() || 'Название канала'}
                </Text>
              </View>

              <Text style={styles.fieldLabel}>Название</Text>
              <TextInput
                style={styles.input}
                placeholder="Например: Новости Worldgram"
                placeholderTextColor="#555"
                value={name}
                onChangeText={setName}
                maxLength={40}
              />

              <Text style={styles.fieldLabel}>Описание</Text>
              <TextInput
                style={[styles.input, { height: 76, textAlignVertical: 'top' }]}
                placeholder="О чём этот канал?"
                placeholderTextColor="#555"
                value={desc}
                onChangeText={setDesc}
                maxLength={200}
                multiline
              />

              <Text style={styles.fieldLabel}>Аватар</Text>
              <View style={styles.emojiGrid}>
                {EMOJIS.map((e) => (
                  <TouchableOpacity
                    key={e}
                    style={[styles.emojiBtn, avatar === e && styles.emojiBtnActive]}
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
                      ? 'Его найдут в обзоре и смогут подписаться'
                      : 'Вступить можно только по коду приглашения'}
                  </Text>
                </View>
                <Switch
                  value={isPublic}
                  onValueChange={setIsPublic}
                  trackColor={{ false: '#1A1A2E', true: '#6C63FF' }}
                  thumbColor="#fff"
                />
              </View>

              <TouchableOpacity
                style={[styles.primaryBtn, creating && { opacity: 0.7 }]}
                onPress={createChannel}
                disabled={creating}
              >
                {creating
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.primaryBtnText}>Создать канал</Text>
                }
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Вход по коду */}
      <Modal visible={showJoin} transparent animationType="fade">
        <KeyboardAvoidingView
          style={styles.centerWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => !joining && setShowJoin(false)}
          />
          <View style={styles.joinCard}>
            <Text style={styles.sheetTitle}>Вход по коду</Text>
            <Text style={styles.joinSub}>
              Введи код приглашения, который прислал администратор канала
            </Text>
            <TextInput
              style={[styles.input, styles.codeInput]}
              placeholder="например, a1b2c3d4e5"
              placeholderTextColor="#555"
              value={joinCode}
              onChangeText={setJoinCode}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={20}
            />
            <View style={styles.joinBtns}>
              <TouchableOpacity
                style={[styles.joinBtn, styles.joinBtnCancel]}
                onPress={() => setShowJoin(false)}
                disabled={joining}
              >
                <Text style={styles.joinBtnCancelText}>Отмена</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.joinBtn, joining && { opacity: 0.7 }]}
                onPress={joinByCode}
                disabled={joining}
              >
                {joining
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.primaryBtnText}>Вступить</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#080810' },
  topBar: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 16, paddingBottom: 10,
  },
  title: { fontSize: 28, fontWeight: '800', color: '#fff' },
  topActions: { flexDirection: 'row', gap: 8 },
  topBtn: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: '#111122', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#1E1E32',
  },
  topBtnPrimary: { backgroundColor: '#6C63FF', borderColor: '#6C63FF' },

  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#111122', borderRadius: 14, marginHorizontal: 16,
    paddingHorizontal: 14, paddingVertical: 11,
    borderWidth: 1, borderColor: '#1E1E32',
  },
  searchInput: { flex: 1, color: '#fff', fontSize: 14 },

  tabs: {
    flexDirection: 'row', marginHorizontal: 16, marginTop: 10, marginBottom: 6,
    backgroundColor: '#111122', borderRadius: 12, padding: 3,
    borderWidth: 1, borderColor: '#1E1E32',
  },
  tab: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center' },
  tabActive: { backgroundColor: '#6C63FF' },
  tabText: { color: '#666', fontSize: 13, fontWeight: '600' },
  tabTextActive: { color: '#fff' },

  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 11,
  },
  avatar: {
    width: 54, height: 54, borderRadius: 27,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#2A2A4E',
  },
  avatarEmoji: { fontSize: 26 },
  rowBody: { flex: 1 },
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  rowName: { fontSize: 16, fontWeight: '700', color: '#fff', flexShrink: 1 },
  adminPill: {
    marginLeft: 8, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2,
    backgroundColor: 'rgba(255,193,7,0.15)', borderWidth: 1,
    borderColor: 'rgba(255,193,7,0.35)',
  },
  adminPillText: { color: '#FFC107', fontSize: 10, fontWeight: '700' },
  rowDesc: { color: '#888', fontSize: 13, marginTop: 2 },
  rowSubs: { color: '#555', fontSize: 12, marginTop: 3 },
  subBtn: {
    backgroundColor: '#6C63FF', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 9, minWidth: 104, alignItems: 'center',
  },
  subBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },

  errorBox: {
    margin: 16, padding: 16, borderRadius: 14, alignItems: 'center',
    backgroundColor: '#1A0A0A', borderWidth: 1, borderColor: '#3A1A1A',
  },
  errorTitle: { color: '#FF6B6B', fontSize: 15, fontWeight: '700', marginBottom: 6 },
  errorText: { color: '#aaa', fontSize: 12, textAlign: 'center', marginBottom: 12 },
  retryBtn: {
    backgroundColor: '#6C63FF', borderRadius: 12,
    paddingHorizontal: 20, paddingVertical: 10,
  },
  retryText: { color: '#fff', fontWeight: '700' },

  empty: { alignItems: 'center', padding: 50 },
  emptyEmoji: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#fff', marginBottom: 6, textAlign: 'center' },
  emptySub: { fontSize: 13, color: '#666', textAlign: 'center', marginBottom: 16 },
  emptyBtns: { flexDirection: 'row', gap: 10 },
  emptyBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#6C63FF', borderRadius: 14,
    paddingHorizontal: 18, paddingVertical: 11,
  },
  emptyBtnAlt: {
    backgroundColor: 'rgba(108,99,255,0.12)',
    borderWidth: 1, borderColor: 'rgba(108,99,255,0.35)',
  },
  emptyBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },

  modalWrap: { flex: 1, justifyContent: 'flex-end' },
  centerWrap: { flex: 1, justifyContent: 'center', padding: 24 },
  modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.65)' },
  sheet: {
    backgroundColor: '#111120', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 20, paddingTop: 10, maxHeight: '88%',
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  sheetHandle: {
    alignSelf: 'center', width: 40, height: 4, borderRadius: 2,
    backgroundColor: '#2A2A3E', marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 18, fontWeight: '800', color: '#fff', textAlign: 'center', marginBottom: 14,
  },
  previewRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#0D0D1A', borderRadius: 16, padding: 12, marginBottom: 6,
  },
  previewAvatar: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: '#1A1A2E',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#2A2A4E',
  },
  previewEmoji: { fontSize: 26 },
  previewName: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '700' },
  fieldLabel: {
    color: '#777', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', marginTop: 12, marginBottom: 6,
  },
  input: {
    backgroundColor: '#0D0D1A', borderRadius: 12, color: '#fff', fontSize: 15,
    paddingHorizontal: 14, paddingVertical: 12,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emojiBtn: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: '#0D0D1A',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#1A1A2E',
  },
  emojiBtnActive: { borderColor: '#6C63FF', backgroundColor: '#1A1A3E' },
  emojiText: { fontSize: 22 },
  switchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#0D0D1A', borderRadius: 14, padding: 14, marginTop: 16,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  switchTitle: { color: '#fff', fontSize: 14, fontWeight: '700', marginBottom: 2 },
  switchSub: { color: '#666', fontSize: 12, lineHeight: 16 },
  primaryBtn: {
    backgroundColor: '#6C63FF', borderRadius: 14, paddingVertical: 15,
    alignItems: 'center', justifyContent: 'center', marginTop: 18,
  },
  primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '800' },

  joinCard: {
    backgroundColor: '#111120', borderRadius: 22, padding: 20,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  joinSub: { color: '#777', fontSize: 13, textAlign: 'center', marginBottom: 14, lineHeight: 18 },
  codeInput: { textAlign: 'center', letterSpacing: 2, fontSize: 17 },
  joinBtns: { flexDirection: 'row', gap: 10, marginTop: 16 },
  joinBtn: {
    flex: 1, backgroundColor: '#6C63FF', borderRadius: 14, paddingVertical: 14,
    alignItems: 'center', justifyContent: 'center',
  },
  joinBtnCancel: { backgroundColor: '#1A1A2E' },
  joinBtnCancelText: { color: '#aaa', fontSize: 15, fontWeight: '700' },
});

