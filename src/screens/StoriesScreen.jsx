import React, {
  useState, useEffect, useRef, useCallback
} from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, Animated,
  TextInput, Alert, ActivityIndicator, RefreshControl, Modal,
  KeyboardAvoidingView, Platform, StatusBar, Pressable, FlatList
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { getOrCreatePrivateChat } from '../lib/chats';
import { makeClientId, insertMessage } from '../lib/messageSender';

const STORY_MS = 5000;
const BG_COLORS = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#A29BFE', '#E94560', '#2D3A8C'];
const EMOJIS = ['✨', '🔥', '❤️', '😎', '🎉', '💫', '🌟', '👑'];
const PALETTE = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#A29BFE', '#FFC107'];

const colorFor = (key) => {
  const s = String(key || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

const nameOf = (p) =>
  p?.full_name || (p?.custom_username ? `@${p.custom_username}` : 'Пользователь');

const timeAgo = (iso) => {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'только что';
  if (mins < 60) return `${mins} мин назад`;
  const h = Math.floor(mins / 60);
  return `${h} ч назад`;
};

const hoursLeft = (iso) => {
  const h = Math.floor((new Date(iso).getTime() - Date.now()) / 3600000);
  return Math.max(0, h);
};

const buildGroups = (rows, myId) => {
  const map = new Map();
  rows.forEach((s) => {
    if (!map.has(s.user_id)) {
      map.set(s.user_id, { userId: s.user_id, profile: s.profiles, stories: [] });
    }
    map.get(s.user_id).stories.push(s);
  });
  const all = Array.from(map.values());
  const mine = all.find((g) => g.userId === myId) || null;
  const others = all
    .filter((g) => g.userId !== myId)
    .sort((a, b) =>
      new Date(b.stories[b.stories.length - 1].created_at).getTime() -
      new Date(a.stories[a.stories.length - 1].created_at).getTime()
    );
  return { mine, others };
};

function Avatar({ profile, id, size = 46 }) {
  const style = { width: size, height: size, borderRadius: size / 2 };
  if (profile?.avatar_url) {
    return <Image source={{ uri: profile.avatar_url }} style={style} contentFit="cover" />;
  }
  return (
    <View
      style={[style, styles.avatarFallback,
        { backgroundColor: profile?.avatar_color || colorFor(id) }]}
    >
      <Text style={[styles.avatarLetter, { fontSize: size * 0.42 }]}>
        {nameOf(profile).replace('@', '')[0]?.toUpperCase() || '?'}
      </Text>
    </View>
  );
}

export default function StoriesScreen({ navigation }) {
  const insets = useSafeAreaInsets();

  const [myGroup, setMyGroup] = useState(null);
  const [groups, setGroups] = useState([]);
  const [seen, setSeen] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const [creating, setCreating] = useState(false);
  const [text, setText] = useState('');
  const [color, setColor] = useState(BG_COLORS[0]);
  const [emoji, setEmoji] = useState(EMOJIS[0]);
  const [publishing, setPublishing] = useState(false);

  const [viewer, setViewer] = useState(null);
  const [reply, setReply] = useState('');
  const [toast, setToast] = useState(null);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewers, setViewers] = useState([]);
  const [viewersLoading, setViewersLoading] = useState(false);

  const myIdRef = useRef(null);
  const seenRef = useRef(new Set());
  const viewerRef = useRef(null);
  const progress = useRef(new Animated.Value(0)).current;
  const progressValueRef = useRef(0);
  const animRef = useRef(null);
  const pausedRef = useRef(false);
  const toastTimer = useRef(null);

  useEffect(() => { viewerRef.current = viewer; }, [viewer]);

  useEffect(() => {
    const id = progress.addListener(({ value }) => { progressValueRef.current = value; });
    return () => progress.removeListener(id);
  }, []);

  // ───── Загрузка ─────
  const load = useCallback(async () => {
    const uid = myIdRef.current;
    if (!uid) return;

    const { data, error: err } = await supabase
      .from('stories')
      .select('*, profiles(full_name, custom_username, avatar_url, avatar_color)')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: true });

    if (err) {
      setError(err.message || 'Не удалось загрузить истории');
      setLoading(false);
      return;
    }
    setError(null);

    const rows = data || [];
    const { mine, others } = buildGroups(rows, uid);
    setMyGroup(mine);
    setGroups(others);

    if (rows.length) {
      const { data: views } = await supabase
        .from('story_views')
        .select('story_id')
        .eq('viewer_id', uid)
        .in('story_id', rows.map((r) => r.id));
      const set = new Set((views || []).map((v) => v.story_id));
      seenRef.current = set;
      setSeen(set);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled || !session?.user) return;
      myIdRef.current = session.user.id;
      load();
    })();
    const unsub = navigation.addListener('focus', () => {
      if (!viewerRef.current) load();
    });
    return () => {
      cancelled = true;
      unsub();
      animRef.current?.stop();
      clearTimeout(toastTimer.current);
    };
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  // ───── Прогресс просмотра ─────
  const closeViewer = useCallback(() => {
    animRef.current?.stop();
    pausedRef.current = false;
    setViewer(null);
    setViewersOpen(false);
    setReply('');
    load();
  }, [load]);

  const goNext = useCallback(() => {
    const v = viewerRef.current;
    if (!v) return;
    if (v.index < v.group.stories.length - 1) {
      setViewer({ ...v, index: v.index + 1 });
    } else {
      closeViewer();
    }
  }, [closeViewer]);

  const runProgress = useCallback((from = 0) => {
    animRef.current?.stop();
    progress.setValue(from);
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: Math.max(200, STORY_MS * (1 - from)),
      useNativeDriver: false,
    });
    animRef.current = anim;
    anim.start(({ finished }) => {
      if (finished) goNext();
    });
  }, [goNext]);

  const pause = useCallback(() => {
    if (pausedRef.current) return;
    pausedRef.current = true;
    animRef.current?.stop();
  }, []);

  const resume = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    runProgress(progressValueRef.current);
  }, [runProgress]);

  const goPrev = useCallback(() => {
    const v = viewerRef.current;
    if (!v) return;
    if (v.index > 0) {
      setViewer({ ...v, index: v.index - 1 });
    } else {
      pausedRef.current = false;
      runProgress(0);
    }
  }, [runProgress]);

  const markSeen = useCallback(async (story) => {
    const uid = myIdRef.current;
    if (!uid || story.user_id === uid || seenRef.current.has(story.id)) return;
    seenRef.current = new Set(seenRef.current).add(story.id);
    setSeen(seenRef.current);
    const { error: err } = await supabase
      .from('story_views')
      .insert({ story_id: story.id, viewer_id: uid });
    if (err && err.code !== '23505') console.log('story view error:', err.message);
  }, []);

  const currentStoryId = viewer ? viewer.group.stories[viewer.index]?.id : null;

  useEffect(() => {
    if (!viewer || !currentStoryId) return;
    const story = viewer.group.stories[viewer.index];
    markSeen(story);
    pausedRef.current = false;
    runProgress(0);
    return () => animRef.current?.stop();
  }, [currentStoryId]);

  const openGroup = (group, index) => {
    setReply('');
    setViewer({ group, index });
  };

  const firstUnseenIndex = (group) => {
    const idx = group.stories.findIndex((s) => !seen.has(s.id));
    return idx >= 0 ? idx : 0;
  };

  // ───── Действия в просмотре ─────
  const showToast = (message) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 1800);
  };

  const sendToAuthor = async (story, content) => {
    const uid = myIdRef.current;
    try {
      const chatId = await getOrCreatePrivateChat(story.user_id);
      const { error: err } = await insertMessage({
        chat_id: chatId,
        sender_id: uid,
        content,
        client_id: makeClientId(),
        reply_to_content: story.content ? `История: ${story.content}` : 'История',
        reply_to_sender: story.user_id,
        is_delivered: false,
      });
      if (err) throw err;
      showToast('Отправлено ✓');
      return true;
    } catch (e) {
      Alert.alert(
        'Не отправлено',
        e?.code === '42501'
          ? 'Этот человек ограничил получение сообщений'
          : (e?.message || 'Проверь интернет')
      );
      return false;
    }
  };

  const sendReply = async () => {
    const v = viewerRef.current;
    const content = reply.trim();
    if (!v || !content) return;
    const ok = await sendToAuthor(v.group.stories[v.index], content);
    if (ok) setReply('');
  };

  const sendHeart = async () => {
    const v = viewerRef.current;
    if (!v) return;
    await sendToAuthor(v.group.stories[v.index], '❤️');
  };

  const openViewers = async () => {
    const v = viewerRef.current;
    if (!v) return;
    pause();
    setViewersOpen(true);
    setViewersLoading(true);
    const story = v.group.stories[v.index];
    const { data } = await supabase
      .from('story_views')
      .select('viewer_id, viewed_at, profiles(full_name, custom_username, avatar_url, avatar_color)')
      .eq('story_id', story.id)
      .order('viewed_at', { ascending: false })
      .limit(200);
    setViewers(data || []);
    setViewersLoading(false);
  };

  const closeViewers = () => {
    setViewersOpen(false);
    resume();
  };

  const deleteCurrent = () => {
    const v = viewerRef.current;
    if (!v) return;
    const story = v.group.stories[v.index];
    pause();
    Alert.alert('Удалить историю?', '', [
      { text: 'Отмена', style: 'cancel', onPress: resume },
      {
        text: 'Удалить', style: 'destructive',
        onPress: async () => {
          const { data, error: err } = await supabase
            .from('stories').delete().eq('id', story.id).select('id');
          if (err || !data?.length) {
            Alert.alert('Не удалось удалить', err?.message || 'Нет прав на удаление');
            resume();
            return;
          }
          const remaining = v.group.stories.filter((s) => s.id !== story.id);
          if (!remaining.length) {
            closeViewer();
          } else {
            pausedRef.current = false;
            setViewer({
              group: { ...v.group, stories: remaining },
              index: Math.min(v.index, remaining.length - 1),
            });
            load();
          }
        },
      },
    ], { onDismiss: resume });
  };

  // ───── Публикация ─────
  const publish = async () => {
    const content = text.trim();
    if (!content) {
      Alert.alert('Пустая история', 'Напиши хотя бы пару слов');
      return;
    }
    setPublishing(true);
    const { error: err } = await supabase.from('stories').insert({
      user_id: myIdRef.current,
      content,
      background_color: color,
      emoji,
    });
    setPublishing(false);

    if (err) {
      Alert.alert('Не удалось опубликовать', err.message);
      return;
    }
    setText('');
    setCreating(false);
    load();
  };

  // ───── Экран: просмотр ─────
  if (viewer) {
    const story = viewer.group.stories[viewer.index];
    const mine = story.user_id === myIdRef.current;
    const progressWidth = progress.interpolate({
      inputRange: [0, 1], outputRange: ['0%', '100%'],
    });

    return (
      <KeyboardAvoidingView
        style={[styles.viewer, { backgroundColor: story.background_color || '#6C63FF' }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <StatusBar barStyle="light-content" />

        <View style={{ paddingTop: insets.top + 6 }}>
          <View style={styles.bars}>
            {viewer.group.stories.map((s, i) => (
              <View key={s.id} style={styles.barBg}>
                {i < viewer.index ? (
                  <View style={[styles.barFill, { width: '100%' }]} />
                ) : i === viewer.index ? (
                  <Animated.View style={[styles.barFill, { width: progressWidth }]} />
                ) : null}
              </View>
            ))}
          </View>

          <View style={styles.viewerHeader}>
            <Avatar profile={viewer.group.profile} id={viewer.group.userId} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={styles.viewerName} numberOfLines={1}>
                {mine ? 'Моя история' : nameOf(viewer.group.profile)}
              </Text>
              <Text style={styles.viewerTime}>{timeAgo(story.created_at)}</Text>
            </View>
            <TouchableOpacity style={styles.viewerClose} onPress={closeViewer}>
              <Ionicons name="close" size={26} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>

        <View style={{ flex: 1 }}>
          <View style={styles.viewerContent} pointerEvents="none">
            <Text style={styles.viewerEmoji}>{story.emoji}</Text>
            <Text style={styles.viewerText}>{story.content}</Text>
          </View>

          <View style={styles.tapZones}>
            <Pressable
              style={{ flex: 0.35 }}
              onPress={goPrev}
              onPressIn={pause}
              onPressOut={resume}
            />
            <Pressable
              style={{ flex: 0.65 }}
              onPress={goNext}
              onPressIn={pause}
              onPressOut={resume}
            />
          </View>
        </View>

        {toast ? (
          <View style={styles.toast}>
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        ) : null}

        <View style={[styles.viewerFooter, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          {mine ? (
            <>
              <TouchableOpacity style={styles.ownBtn} onPress={openViewers}>
                <Ionicons name="eye-outline" size={20} color="#fff" />
                <Text style={styles.ownBtnText}>
                  {story.views || 0} {(story.views || 0) === 1 ? 'просмотр' : 'просмотров'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.ownDelete} onPress={deleteCurrent}>
                <Ionicons name="trash-outline" size={20} color="#fff" />
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.replyBox}>
                <TextInput
                  style={styles.replyInput}
                  placeholder="Ответить..."
                  placeholderTextColor="rgba(255,255,255,0.7)"
                  value={reply}
                  onChangeText={setReply}
                  onFocus={pause}
                  onBlur={resume}
                  onSubmitEditing={sendReply}
                  returnKeyType="send"
                  maxLength={500}
                />
                {reply.trim() ? (
                  <TouchableOpacity onPress={sendReply}>
                    <Ionicons name="send" size={20} color="#fff" />
                  </TouchableOpacity>
                ) : null}
              </View>
              <TouchableOpacity style={styles.heartBtn} onPress={sendHeart}>
                <Text style={styles.heartText}>❤️</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* Кто смотрел */}
        <Modal visible={viewersOpen} transparent animationType="slide" onRequestClose={closeViewers}>
          <View style={styles.sheetWrap}>
            <TouchableOpacity style={styles.sheetBackdrop} activeOpacity={1} onPress={closeViewers} />
            <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
              <View style={styles.sheetHandle} />
              <Text style={styles.sheetTitle}>Просмотры</Text>
              {viewersLoading ? (
                <ActivityIndicator style={{ margin: 24 }} color="#6C63FF" />
              ) : viewers.length === 0 ? (
                <Text style={styles.sheetEmpty}>Пока никто не смотрел</Text>
              ) : (
                <FlatList
                  data={viewers}
                  keyExtractor={(v) => v.viewer_id}
                  style={{ maxHeight: 340 }}
                  renderItem={({ item }) => (
                    <View style={styles.viewerRow}>
                      <Avatar profile={item.profiles} id={item.viewer_id} size={40} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.viewerRowName} numberOfLines={1}>
                          {nameOf(item.profiles)}
                        </Text>
                        <Text style={styles.viewerRowTime}>{timeAgo(item.viewed_at)}</Text>
                      </View>
                    </View>
                  )}
                />
              )}
            </View>
          </View>
        </Modal>
      </KeyboardAvoidingView>
    );
  }

  // ───── Экран: создание ─────
  if (creating) {
    return (
      <KeyboardAvoidingView
        style={[styles.createContainer, { backgroundColor: color, paddingTop: insets.top + 8 }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <StatusBar barStyle="light-content" />
        <View style={styles.createHeader}>
          <TouchableOpacity onPress={() => !publishing && setCreating(false)}>
            <Ionicons name="close" size={28} color="#fff" />
          </TouchableOpacity>
          <Text style={styles.createTitle}>Новая история</Text>
          <TouchableOpacity
            style={[styles.publishBtn, (publishing || !text.trim()) && { opacity: 0.5 }]}
            onPress={publish}
            disabled={publishing || !text.trim()}
          >
            {publishing
              ? <ActivityIndicator color="#fff" size="small" />
              : <Text style={styles.publishText}>Опубликовать</Text>
            }
          </TouchableOpacity>
        </View>

        <View style={styles.createBody}>
          <Text style={styles.createEmoji}>{emoji}</Text>
          <TextInput
            style={styles.createInput}
            placeholder="Напиши что-нибудь..."
            placeholderTextColor="rgba(255,255,255,0.6)"
            value={text}
            onChangeText={setText}
            multiline
            maxLength={200}
            textAlign="center"
            autoFocus
          />
          <Text style={styles.counter}>{text.length}/200</Text>
        </View>

        <View style={[styles.pickers, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.pickerRow}>
            {BG_COLORS.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.colorDot, { backgroundColor: c }, color === c && styles.colorDotOn]}
                onPress={() => setColor(c)}
              />
            ))}
          </View>
          <View style={styles.pickerRow}>
            {EMOJIS.map((e) => (
              <TouchableOpacity
                key={e}
                style={[styles.emojiOpt, emoji === e && styles.emojiOptOn]}
                onPress={() => setEmoji(e)}
              >
                <Text style={styles.emojiOptText}>{e}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </KeyboardAvoidingView>
    );
  }

  // ───── Экран: список ─────
  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Истории</Text>
        <TouchableOpacity style={styles.addBtn} onPress={() => setCreating(true)}>
          <Ionicons name="add" size={24} color="#fff" />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#6C63FF" />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6C63FF" />
          }
        >
          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorTitle}>Не удалось загрузить истории</Text>
              <Text style={styles.errorText}>{error}</Text>
              <TouchableOpacity style={styles.retryBtn} onPress={load}>
                <Text style={styles.retryText}>Повторить</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <Text style={styles.sectionTitle}>Мои истории</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.myRow}
          >
            <TouchableOpacity style={styles.myItem} onPress={() => setCreating(true)}>
              <View style={styles.addRing}>
                <Ionicons name="add" size={28} color="#6C63FF" />
              </View>
              <Text style={styles.myLabel}>Добавить</Text>
            </TouchableOpacity>

            {myGroup?.stories.map((s, i) => (
              <TouchableOpacity
                key={s.id}
                style={styles.myItem}
                onPress={() => openGroup(myGroup, i)}
              >
                <View style={[styles.myBubble, { backgroundColor: s.background_color }]}>
                  <Text style={styles.myBubbleEmoji}>{s.emoji}</Text>
                </View>
                <Text style={styles.myLabel}>{hoursLeft(s.expires_at)} ч осталось</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={styles.sectionTitle}>
            Истории собеседников{groups.length ? ` · ${groups.length}` : ''}
          </Text>

          {groups.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyEmoji}>📊</Text>
              <Text style={styles.emptyTitle}>Пока нет историй</Text>
              <Text style={styles.emptySub}>
                Здесь появятся истории людей, с которыми у тебя есть чат
              </Text>
            </View>
          ) : (
            groups.map((g) => {
              const unseen = g.stories.some((s) => !seen.has(s.id));
              const last = g.stories[g.stories.length - 1];
              return (
                <TouchableOpacity
                  key={g.userId}
                  style={styles.row}
                  activeOpacity={0.7}
                  onPress={() => openGroup(g, firstUnseenIndex(g))}
                >
                  <View style={[styles.ring, { borderColor: unseen ? '#6C63FF' : '#3A3A55' }]}>
                    <Avatar profile={g.profile} id={g.userId} size={50} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowName} numberOfLines={1}>{nameOf(g.profile)}</Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {g.stories.length > 1 ? `${g.stories.length} историй · ` : ''}
                      {timeAgo(last.created_at)}
                    </Text>
                  </View>
                  {unseen ? <View style={styles.unseenDot} /> : null}
                </TouchableOpacity>
              );
            })
          )}

          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: '#fff' },
  addBtn: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: '#6C63FF',
    alignItems: 'center', justifyContent: 'center',
  },
  sectionTitle: {
    color: '#666', fontSize: 12, fontWeight: '800', textTransform: 'uppercase',
    marginHorizontal: 20, marginTop: 20, marginBottom: 10,
  },
  myRow: { paddingHorizontal: 16, gap: 12 },
  myItem: { alignItems: 'center', width: 76 },
  addRing: {
    width: 70, height: 70, borderRadius: 35, borderWidth: 2, borderColor: '#6C63FF',
    borderStyle: 'dashed', backgroundColor: '#111120',
    alignItems: 'center', justifyContent: 'center', marginBottom: 6,
  },
  myBubble: {
    width: 70, height: 70, borderRadius: 35,
    alignItems: 'center', justifyContent: 'center', marginBottom: 6,
  },
  myBubbleEmoji: { fontSize: 30 },
  myLabel: { color: '#777', fontSize: 10, textAlign: 'center' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  ring: { borderWidth: 2.5, borderRadius: 32, padding: 2 },
  rowName: { color: '#fff', fontSize: 16, fontWeight: '700' },
  rowSub: { color: '#777', fontSize: 12, marginTop: 2 },
  unseenDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#6C63FF' },
  empty: { alignItems: 'center', padding: 40 },
  emptyEmoji: { fontSize: 46, marginBottom: 10 },
  emptyTitle: { color: '#fff', fontSize: 16, fontWeight: '700', marginBottom: 6 },
  emptySub: { color: '#666', fontSize: 13, textAlign: 'center', lineHeight: 18 },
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
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: '#fff', fontWeight: '800' },

  viewer: { flex: 1 },
  bars: { flexDirection: 'row', gap: 4, paddingHorizontal: 12 },
  barBg: {
    flex: 1, height: 3, borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.35)', overflow: 'hidden',
  },
  barFill: { height: '100%', backgroundColor: '#fff', borderRadius: 2 },
  viewerHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 12,
  },
  viewerName: { color: '#fff', fontSize: 15, fontWeight: '800' },
  viewerTime: { color: 'rgba(255,255,255,0.8)', fontSize: 12, marginTop: 1 },
  viewerClose: { padding: 4 },
  viewerContent: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center', padding: 32,
  },
  viewerEmoji: { fontSize: 80, marginBottom: 24 },
  viewerText: {
    fontSize: 26, fontWeight: '800', color: '#fff', textAlign: 'center', lineHeight: 36,
  },
  tapZones: { ...StyleSheet.absoluteFillObject, flexDirection: 'row' },
  viewerFooter: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 8,
  },
  replyBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(0,0,0,0.28)', borderRadius: 24,
    paddingHorizontal: 16, paddingVertical: 10,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)',
  },
  replyInput: { flex: 1, color: '#fff', fontSize: 15 },
  heartBtn: {
    width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(0,0,0,0.28)',
    alignItems: 'center', justifyContent: 'center',
  },
  heartText: { fontSize: 22 },
  ownBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(0,0,0,0.28)', borderRadius: 24,
    paddingHorizontal: 16, paddingVertical: 12,
  },
  ownBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  ownDelete: {
    width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(0,0,0,0.28)',
    alignItems: 'center', justifyContent: 'center',
  },
  toast: {
    alignSelf: 'center', backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 16,
    paddingHorizontal: 16, paddingVertical: 8, marginBottom: 6,
  },
  toastText: { color: '#fff', fontSize: 13, fontWeight: '700' },

  sheetWrap: { flex: 1, justifyContent: 'flex-end' },
  sheetBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    backgroundColor: '#111120', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 20, paddingTop: 10, borderWidth: 1, borderColor: '#1A1A2E',
  },
  sheetHandle: {
    alignSelf: 'center', width: 40, height: 4, borderRadius: 2,
    backgroundColor: '#2A2A3E', marginBottom: 12,
  },
  sheetTitle: {
    color: '#fff', fontSize: 18, fontWeight: '800', textAlign: 'center', marginBottom: 12,
  },
  sheetEmpty: { color: '#666', textAlign: 'center', paddingVertical: 28 },
  viewerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  viewerRowName: { color: '#fff', fontSize: 15, fontWeight: '600' },
  viewerRowTime: { color: '#666', fontSize: 12, marginTop: 1 },

  createContainer: { flex: 1 },
  createHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 8,
  },
  createTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  publishBtn: {
    backgroundColor: 'rgba(255,255,255,0.25)', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 9,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)', minWidth: 120, alignItems: 'center',
  },
  publishText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  createBody: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  createEmoji: { fontSize: 70, marginBottom: 20 },
  createInput: {
    width: '100%', color: '#fff', fontSize: 24, fontWeight: '800', lineHeight: 32,
  },
  counter: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 12 },
  pickers: { paddingHorizontal: 16, gap: 12 },
  pickerRow: { flexDirection: 'row', justifyContent: 'center', gap: 10, flexWrap: 'wrap' },
  colorDot: { width: 34, height: 34, borderRadius: 17, borderWidth: 3, borderColor: 'transparent' },
  colorDotOn: { borderColor: '#fff' },
  emojiOpt: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center', justifyContent: 'center',
  },
  emojiOptOn: { backgroundColor: 'rgba(255,255,255,0.4)' },
  emojiOptText: { fontSize: 21 },
});
