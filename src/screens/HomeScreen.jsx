import React, {
  useState, useEffect, useCallback, useRef, useMemo, memo
} from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList,
  ScrollView, Alert, RefreshControl, StatusBar
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { useOnlineIds } from '../lib/presence';
import { freshChannel } from '../lib/realtime';

const PALETTE = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#A29BFE', '#FFC107'];

const colorFor = (key) => {
  const s = String(key || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

const nameOf = (c) =>
  c.is_group
    ? (c.group_name || 'Группа')
    : (c.other_name || c.other_username || 'Пользователь');

const formatChatTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
};

const previewOf = (c, myId) => {
  if (!c.last_content) return 'Сообщений пока нет';
  const text = c.last_content.startsWith('[IMAGE]') ? '📸 Фото' : c.last_content;
  return c.last_sender_id === myId ? `Ты: ${text}` : text;
};

const ChatRow = memo(function ChatRow({ chat, myId, online, onPress, onLongPress }) {
  const unread = Number(chat.unread_count || 0);
  const name = nameOf(chat);
  const mine = !!chat.last_sender_id && chat.last_sender_id === myId;
  const avatarColor = chat.other_avatar_color || colorFor(chat.other_user_id || chat.chat_id);

  return (
    <TouchableOpacity
      style={styles.row}
      activeOpacity={0.7}
      onPress={() => onPress(chat)}
      onLongPress={() => onLongPress(chat)}
      delayLongPress={300}
    >
      <View>
        {chat.is_group ? (
          <View style={[styles.avatar, styles.groupAvatar]}>
            <Text style={styles.groupEmoji}>{chat.group_avatar || '👥'}</Text>
          </View>
        ) : chat.other_avatar_url ? (
          <Image source={{ uri: chat.other_avatar_url }} style={styles.avatar} contentFit="cover" />
        ) : (
          <View style={[styles.avatar, { backgroundColor: avatarColor }]}>
            <Text style={styles.avatarLetter}>{name[0]?.toUpperCase() || '?'}</Text>
          </View>
        )}
        {online && <View style={styles.onlineDot} />}
      </View>

      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={[styles.rowName, unread > 0 && styles.rowNameUnread]} numberOfLines={1}>
            {name}
          </Text>
          <Text style={[styles.rowTime, unread > 0 && styles.rowTimeUnread]}>
            {formatChatTime(chat.last_at)}
          </Text>
        </View>
        <View style={styles.rowBottom}>
          {mine && chat.last_content ? (
            <Ionicons
              name={chat.last_is_read ? 'checkmark-done' : 'checkmark'}
              size={15}
              color={chat.last_is_read ? '#4FC3F7' : '#777'}
              style={{ marginRight: 4 }}
            />
          ) : null}
          <Text
            style={[styles.rowPreview, unread > 0 && styles.rowPreviewUnread]}
            numberOfLines={1}
          >
            {previewOf(chat, myId)}
          </Text>
          {unread > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
            </View>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
});

export default function HomeScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const onlineIds = useOnlineIds();

  const [chats, setChats] = useState([]);
  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('all');
  const [myId, setMyId] = useState(null);

  const myIdRef = useRef(null);
  const reloadTimer = useRef(null);

  const loadChats = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_chats');
    if (error) {
      setLoadError(error.message || 'Не удалось загрузить чаты');
    } else {
      setLoadError(null);
      setChats(data || []);
    }
    setLoading(false);
  }, []);

  const loadStories = useCallback(async (uid) => {
    const { data } = await supabase
      .from('stories')
      .select('*, profiles(full_name, stories_visible)')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false });
    if (data) {
      // Свои истории видны всегда, чужие только если человек их не скрыл
      setStories(data.filter(
        (s) => s.user_id === uid || s.profiles?.stories_visible !== false
      ));
    }
  }, []);

  // «Доставлено»: приложение получателя отмечает сообщения, которые до него дошли
  const markAllDelivered = useCallback(async (uid) => {
    if (!uid) return;
    await supabase
      .from('messages')
      .update({ is_delivered: true })
      .eq('is_delivered', false)
      .neq('sender_id', uid);
  }, []);

  const scheduleReload = useCallback(() => {
    clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(loadChats, 350);
  }, [loadChats]);

  useEffect(() => {
    let cancelled = false;
    let channel = null;

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (cancelled || !uid) return;
      myIdRef.current = uid;
      setMyId(uid);

      loadChats();
      loadStories(uid);
      markAllDelivered(uid);

      channel = freshChannel(`home-${uid}`);
      channel
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'messages',
        }, (payload) => {
          if (
            payload.eventType === 'INSERT' &&
            payload.new?.sender_id !== myIdRef.current
          ) {
            supabase.from('messages')
              .update({ is_delivered: true })
              .eq('id', payload.new.id)
              .then(() => { });
          }
          scheduleReload();
        })
        .subscribe();
    })();

    const unsubFocus = navigation.addListener('focus', () => {
      loadChats();
      if (myIdRef.current) {
        loadStories(myIdRef.current);
        markAllDelivered(myIdRef.current);
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(reloadTimer.current);
      if (channel) supabase.removeChannel(channel);
      unsubFocus();
    };
  }, []);

  // Значок на иконке приложения = число непрочитанных
  const totalUnread = useMemo(
    () => chats.reduce((s, c) => s + (c.is_archived ? 0 : Number(c.unread_count || 0)), 0),
    [chats]
  );
  useEffect(() => {
    try { Notifications.setBadgeCountAsync(totalUnread); } catch (e) { }
  }, [totalUnread]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadChats();
    if (myIdRef.current) await loadStories(myIdRef.current);
    setRefreshing(false);
  };

  const openChat = useCallback((c) => {
    if (c.is_group) {
      navigation.navigate('Chat', {
        chatId: c.chat_id,
        userName: c.group_name || 'Группа',
        isGroup: true,
        groupAvatar: c.group_avatar,
      });
    } else {
      navigation.navigate('Chat', {
        chatId: c.chat_id,
        userName: nameOf(c),
        userId: c.other_user_id,
        avatarUrl: c.other_avatar_url || null,
      });
    }
  }, [navigation]);

  const toggleArchive = async (c) => {
    const next = !c.is_archived;
    const { data, error } = await supabase.rpc('set_chat_archived', {
      cid: c.chat_id,
      archived: next,
    });

    if (error || !data || data < 1) {
      const reason = error?.message
        || (data === -1 ? 'Ты не участник этого чата' : 'Архив не изменился');
      Alert.alert('Не удалось', reason);
      return;
    }

    // Список обновляем сразу, не дожидаясь базы
    setChats((prev) =>
      prev.map((x) => (x.chat_id === c.chat_id ? { ...x, is_archived: next } : x))
    );
    loadChats();
  };

  const deletePrivateChat = (c) => {
    Alert.alert('Удалить чат?', 'Переписка будет удалена у обоих', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить', style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('chats').delete().eq('id', c.chat_id);
          if (error) Alert.alert('Ошибка', 'Не удалось удалить чат');
          loadChats();
        },
      },
    ]);
  };

  const leaveGroup = (c) => {
    Alert.alert('Выйти из группы?', '', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Выйти', style: 'destructive',
        onPress: async () => {
          await supabase.from('chat_members')
            .delete().eq('chat_id', c.chat_id).eq('user_id', myIdRef.current);
          loadChats();
        },
      },
    ]);
  };

  const deleteGroup = (c) => {
    Alert.alert('Удалить группу?', 'Группа исчезнет у всех участников', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить', style: 'destructive',
        onPress: async () => {
          const { data, error } = await supabase
            .from('chats').delete().eq('id', c.chat_id).select('id');
          if (error || !data?.length) {
            Alert.alert(
              'Нельзя удалить',
              'Удалить группу может только её создатель. Ты можешь выйти из неё.'
            );
          }
          loadChats();
        },
      },
    ]);
  };

  const showRowActions = useCallback((c) => {
    const archiveLabel = c.is_archived ? '📤 Вернуть из архива' : '📥 В архив';
    if (c.is_group) {
      Alert.alert(nameOf(c), '', [
        {
          text: 'ℹ️ Информация',
          onPress: () => navigation.navigate('GroupInfo', {
            chatId: c.chat_id, groupName: c.group_name, groupAvatar: c.group_avatar,
          }),
        },
        { text: archiveLabel, onPress: () => toggleArchive(c) },
        { text: '🚪 Выйти', onPress: () => leaveGroup(c) },
        { text: '🗑 Удалить', style: 'destructive', onPress: () => deleteGroup(c) },
        { text: 'Отмена', style: 'cancel' },
      ]);
    } else {
      Alert.alert(nameOf(c), '', [
        {
          text: '👤 Профиль',
          onPress: () => navigation.navigate('UserProfile', { userId: c.other_user_id }),
        },
        { text: archiveLabel, onPress: () => toggleArchive(c) },
        {
          text: '🚩 Пожаловаться',
          onPress: () => navigation.navigate('Report', {
            reportedUserId: c.other_user_id, userName: nameOf(c),
          }),
        },
        { text: '🗑 Удалить чат', style: 'destructive', onPress: () => deletePrivateChat(c) },
        { text: 'Отмена', style: 'cancel' },
      ]);
    }
  }, [navigation]);

  const archivedCount = useMemo(() => chats.filter((c) => c.is_archived).length, [chats]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chats.filter((c) => {
      const archived = !!c.is_archived;
      if (tab === 'archive' ? !archived : archived) return false;
      if (tab === 'groups' && !c.is_group) return false;
      if (!q) return true;
      return nameOf(c).toLowerCase().includes(q);
    });
  }, [chats, tab, search]);

  const storyUsers = useMemo(
    () => stories.reduce((acc, s) => {
      if (!acc.find((x) => x.user_id === s.user_id)) acc.push(s);
      return acc;
    }, []),
    [stories]
  );

  const renderItem = useCallback(({ item }) => (
    <ChatRow
      chat={item}
      myId={myId}
      online={!item.is_group && onlineIds.has(item.other_user_id)}
      onPress={openChat}
      onLongPress={showRowActions}
    />
  ), [myId, onlineIds, openChat, showRowActions]);

  const tabs = [
    { id: 'all', label: 'Все' },
    { id: 'groups', label: 'Группы' },
    { id: 'archive', label: archivedCount ? `Архив ${archivedCount}` : 'Архив' },
  ];

  const header = (
    <View>
      {/* Истории */}
      <View style={styles.stories}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.storiesContent}
        >
          <TouchableOpacity style={styles.storyItem} onPress={() => navigation.navigate('Stories')}>
            <View style={styles.addStoryRing}>
              <View style={styles.addStoryInner}>
                <Ionicons name="add" size={22} color="#6C63FF" />
              </View>
            </View>
            <Text style={styles.storyLabel}>Моя история</Text>
          </TouchableOpacity>

          {storyUsers.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={styles.storyItem}
              onPress={() => navigation.navigate('Stories')}
            >
              <View style={[styles.storyRing, { borderColor: colorFor(s.user_id) }]}>
                <View style={[styles.storyInner, { backgroundColor: s.background_color || '#6C63FF' }]}>
                  <Text style={styles.storyEmoji}>{s.emoji}</Text>
                </View>
              </View>
              <Text style={styles.storyLabel} numberOfLines={1}>
                {s.profiles?.full_name?.split(' ')[0] || 'Друг'}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Поиск */}
      <View style={styles.searchBox}>
        <Ionicons name="search" size={16} color="#666" />
        <TextInput
          style={styles.searchInput}
          placeholder="Поиск по чатам"
          placeholderTextColor="#666"
          value={search}
          onChangeText={setSearch}
        />
        {search.length > 0 && (
          <TouchableOpacity onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={16} color="#666" />
          </TouchableOpacity>
        )}
      </View>

      {/* Вкладки */}
      <View style={styles.tabs}>
        {tabs.map((t) => (
          <TouchableOpacity
            key={t.id}
            style={[styles.tab, tab === t.id && styles.tabActive]}
            onPress={() => setTab(t.id)}
          >
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loadError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Не удалось загрузить чаты</Text>
          <Text style={styles.errorText}>{loadError}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={loadChats}>
            <Text style={styles.retryText}>Повторить</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Worldgram</Text>
          {totalUnread > 0 && (
            <View style={styles.titleBadge}>
              <Text style={styles.titleBadgeText}>{totalUnread > 99 ? '99+' : totalUnread}</Text>
            </View>
          )}
        </View>
        <View style={styles.topActions}>
          <TouchableOpacity style={styles.topBtn} onPress={() => navigation.navigate('SearchUsers')}>
            <Ionicons name="search" size={20} color="#6C63FF" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.topBtn} onPress={() => navigation.navigate('CreateGroup')}>
            <Ionicons name="people" size={20} color="#6C63FF" />
          </TouchableOpacity>
        </View>
      </View>

      <FlatList
        data={visible}
        keyExtractor={(c) => c.chat_id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6C63FF" />
        }
        ListEmptyComponent={
          loading || loadError ? null : (
            <View style={styles.empty}>
              <Text style={styles.emptyEmoji}>{tab === 'archive' ? '📥' : '💬'}</Text>
              <Text style={styles.emptyTitle}>
                {tab === 'archive' ? 'Архив пуст' : search ? 'Ничего не найдено' : 'Пока нет чатов'}
              </Text>
              {tab !== 'archive' && !search && (
                <>
                  <Text style={styles.emptySub}>Найди друга по @username и начни переписку</Text>
                  <TouchableOpacity
                    style={styles.emptyBtn}
                    onPress={() => navigation.navigate('SearchUsers')}
                  >
                    <Ionicons name="search" size={16} color="#fff" />
                    <Text style={styles.emptyBtnText}>Найти людей</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          )
        }
        contentContainerStyle={{ paddingBottom: 30 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#080810' },
  topBar: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 16, paddingBottom: 10,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 28, fontWeight: '800', color: '#fff' },
  titleBadge: {
    backgroundColor: '#6C63FF', borderRadius: 11, minWidth: 22, height: 22,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6,
  },
  titleBadgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  topActions: { flexDirection: 'row', gap: 8 },
  topBtn: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: '#111122', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#1E1E32',
  },

  stories: { paddingBottom: 10 },
  storiesContent: { paddingHorizontal: 12 },
  storyItem: { alignItems: 'center', marginHorizontal: 5, width: 66 },
  addStoryRing: {
    width: 60, height: 60, borderRadius: 30, borderWidth: 1.5,
    borderColor: '#6C63FF', borderStyle: 'dashed', padding: 3, marginBottom: 6,
  },
  addStoryInner: {
    flex: 1, borderRadius: 27, backgroundColor: '#111122',
    alignItems: 'center', justifyContent: 'center',
  },
  storyRing: {
    width: 60, height: 60, borderRadius: 30, borderWidth: 2, padding: 2, marginBottom: 6,
  },
  storyInner: { flex: 1, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  storyEmoji: { fontSize: 24 },
  storyLabel: { fontSize: 10, color: '#777', textAlign: 'center', width: 62 },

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

  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  avatar: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  groupAvatar: { backgroundColor: '#1A1A2E', borderWidth: 1.5, borderColor: '#2A2A4E' },
  groupEmoji: { fontSize: 26 },
  avatarLetter: { fontSize: 22, fontWeight: '700', color: '#fff' },
  onlineDot: {
    position: 'absolute', right: 1, bottom: 1,
    width: 14, height: 14, borderRadius: 7,
    backgroundColor: '#4CAF50', borderWidth: 2.5, borderColor: '#080810',
  },
  rowBody: { flex: 1 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowName: { flex: 1, fontSize: 16, fontWeight: '600', color: '#fff', marginRight: 8 },
  rowNameUnread: { fontWeight: '800' },
  rowTime: { fontSize: 12, color: '#666' },
  rowTimeUnread: { color: '#6C63FF', fontWeight: '700' },
  rowBottom: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  rowPreview: { flex: 1, fontSize: 14, color: '#777' },
  rowPreviewUnread: { color: '#ddd' },
  badge: {
    backgroundColor: '#6C63FF', borderRadius: 11, minWidth: 22, height: 22,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, marginLeft: 8,
  },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },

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
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#fff', marginBottom: 6 },
  emptySub: { fontSize: 13, color: '#666', textAlign: 'center', marginBottom: 16 },
  emptyBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#6C63FF', borderRadius: 14,
    paddingHorizontal: 20, paddingVertical: 12,
  },
  emptyBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
