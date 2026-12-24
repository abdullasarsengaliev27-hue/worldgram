import React, {
  useState, useEffect, useCallback, useRef, memo
} from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList,
  Alert, ActivityIndicator, RefreshControl, Modal, Share,
  KeyboardAvoidingView, Platform, StatusBar, Keyboard
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { freshChannel } from '../lib/realtime';
import { uploadChatImage } from '../lib/messageSender';
import { formatCount, pluralSubs, formatPostTime } from '../lib/format';

const PAGE_SIZE = 20;
const POST_SELECT = '*, profiles!author_id(full_name, custom_username)';

const haptic = () => {
  try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch (e) { }
};

const PostCard = memo(function PostCard({
  post, channel, liked, isAdmin, onLike, onComments, onMenu, onImage, onShare,
}) {
  const authorName = post.profiles?.full_name || post.profiles?.custom_username || null;
  return (
    <View style={styles.post}>
      <View style={styles.postHead}>
        <View style={styles.postAvatar}>
          <Text style={styles.postAvatarEmoji}>{channel?.avatar || '📢'}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.postChannel} numberOfLines={1}>{channel?.name}</Text>
          <Text style={styles.postMeta} numberOfLines={1}>
            {formatPostTime(post.created_at)}
            {post.edited_at ? ' • изменено' : ''}
            {isAdmin && authorName ? ` • ${authorName}` : ''}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => onMenu(post)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color="#777" />
        </TouchableOpacity>
      </View>

      {post.content ? <Text style={styles.postText}>{post.content}</Text> : null}

      {post.media_url ? (
        <TouchableOpacity activeOpacity={0.9} onPress={() => onImage(post.media_url)}>
          <Image
            source={{ uri: post.media_url }}
            style={styles.postImage}
            contentFit="cover"
            transition={150}
          />
        </TouchableOpacity>
      ) : null}

      <View style={styles.postActions}>
        <TouchableOpacity style={styles.action} onPress={() => onLike(post)}>
          <Ionicons
            name={liked ? 'heart' : 'heart-outline'}
            size={22}
            color={liked ? '#FF5A7A' : '#888'}
          />
          <Text style={[styles.actionText, liked && { color: '#FF5A7A' }]}>
            {formatCount(post.likes_count)}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.action} onPress={() => onComments(post)}>
          <Ionicons name="chatbubble-outline" size={20} color="#888" />
          <Text style={styles.actionText}>{formatCount(post.comments_count)}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.action, { marginLeft: 'auto' }]} onPress={() => onShare(post)}>
          <Ionicons name="share-outline" size={21} color="#888" />
        </TouchableOpacity>
      </View>
    </View>
  );
});

export default function ChannelDetailScreen({ route, navigation }) {
  const { channelId, channelName } = route.params;
  const insets = useSafeAreaInsets();

  const [channel, setChannel] = useState(null);
  const [myRole, setMyRole] = useState(null);
  const [roleLoaded, setRoleLoaded] = useState(false);
  const [posts, setPosts] = useState([]);
  const [likedIds, setLikedIds] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [text, setText] = useState('');
  const [imageUri, setImageUri] = useState(null);
  const [editing, setEditing] = useState(null);
  const [sending, setSending] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [joining, setJoining] = useState(false);
  const [kbVisible, setKbVisible] = useState(false);

  const myIdRef = useRef(null);
  const listRef = useRef(null);
  const hasMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);
  const postsRef = useRef([]);
  const likedRef = useRef(new Set());

  useEffect(() => { postsRef.current = posts; }, [posts]);
  useEffect(() => { likedRef.current = likedIds; }, [likedIds]);

  const isAdmin = myRole === 'admin';
  const isMember = !!myRole;

  // ───── Клавиатура ─────
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s = Keyboard.addListener(showEvt, () => setKbVisible(true));
    const h = Keyboard.addListener(hideEvt, () => setKbVisible(false));
    return () => { s.remove(); h.remove(); };
  }, []);

  // ───── Загрузка ─────
  const loadChannel = useCallback(async () => {
    const { data } = await supabase
      .from('channels').select('*').eq('id', channelId).maybeSingle();
    if (data) setChannel(data);
    return data;
  }, [channelId]);

  const loadRole = useCallback(async () => {
    const uid = myIdRef.current;
    if (!uid) return;
    const { data } = await supabase
      .from('channel_members')
      .select('role')
      .eq('channel_id', channelId)
      .eq('user_id', uid)
      .maybeSingle();
    setMyRole(data?.role || null);
    setRoleLoaded(true);
  }, [channelId]);

  const loadLikes = useCallback(async (ids) => {
    const uid = myIdRef.current;
    if (!uid || !ids.length) return;
    const { data } = await supabase
      .from('post_likes').select('post_id').eq('user_id', uid).in('post_id', ids);
    setLikedIds((prev) => {
      const next = new Set(prev);
      (data || []).forEach((r) => next.add(r.post_id));
      return next;
    });
  }, []);

  const loadPosts = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('channel_posts')
      .select(POST_SELECT)
      .eq('channel_id', channelId)
      .order('created_at', { ascending: false })
      .limit(PAGE_SIZE);

    if (err) {
      setError(err.message || 'Не удалось загрузить ленту');
      setLoading(false);
      return;
    }
    setError(null);
    const rows = data || [];
    hasMoreRef.current = rows.length === PAGE_SIZE;
    setPosts(rows);
    loadLikes(rows.map((r) => r.id));
    setLoading(false);
  }, [channelId, loadLikes]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMoreRef.current) return;
    const last = postsRef.current[postsRef.current.length - 1];
    if (!last) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    const { data } = await supabase
      .from('channel_posts')
      .select(POST_SELECT)
      .eq('channel_id', channelId)
      .lt('created_at', last.created_at)
      .order('created_at', { ascending: false })
      .limit(PAGE_SIZE);

    const rows = data || [];
    hasMoreRef.current = rows.length === PAGE_SIZE;
    setPosts((prev) => {
      const ids = new Set(prev.map((p) => p.id));
      return [...prev, ...rows.filter((r) => !ids.has(r.id))];
    });
    loadLikes(rows.map((r) => r.id));
    loadingMoreRef.current = false;
    setLoadingMore(false);
  }, [channelId, loadLikes]);

  const reloadAll = useCallback(async () => {
    await Promise.all([loadChannel(), loadRole(), loadPosts()]);
  }, [loadChannel, loadRole, loadPosts]);

  useEffect(() => {
    let cancelled = false;
    let rt = null;

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (cancelled || !uid) return;
      myIdRef.current = uid;

      reloadAll();

      rt = freshChannel(`channel-${channelId}`);
      rt
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'channel_posts',
          filter: `channel_id=eq.${channelId}`,
        }, async (payload) => {
          const id = payload.new?.id;
          if (!id || postsRef.current.some((p) => p.id === id)) return;
          const { data } = await supabase
            .from('channel_posts').select(POST_SELECT).eq('id', id).maybeSingle();
          if (data) {
            setPosts((prev) => (prev.some((p) => p.id === data.id) ? prev : [data, ...prev]));
          }
        })
        .on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'channel_posts',
          filter: `channel_id=eq.${channelId}`,
        }, (payload) => {
          const row = payload.new;
          setPosts((prev) => prev.map((p) => (p.id === row.id ? { ...p, ...row } : p)));
        })
        .on('postgres_changes', {
          event: 'DELETE', schema: 'public', table: 'channel_posts',
          filter: `channel_id=eq.${channelId}`,
        }, (payload) => {
          const id = payload.old?.id;
          if (id) setPosts((prev) => prev.filter((p) => p.id !== id));
        })
        .on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'channels',
          filter: `id=eq.${channelId}`,
        }, (payload) => {
          setChannel((prev) => ({ ...(prev || {}), ...payload.new }));
        })
        .subscribe();
    })();

    const unsubFocus = navigation.addListener('focus', () => {
      loadChannel();
      loadRole();
    });

    return () => {
      cancelled = true;
      unsubFocus();
      if (rt) supabase.removeChannel(rt);
    };
  }, [channelId]);

  const onRefresh = async () => {
    setRefreshing(true);
    await reloadAll();
    setRefreshing(false);
  };

  // ───── Действия ─────
  const join = async () => {
    const uid = myIdRef.current;
    if (!uid || joining) return;
    setJoining(true);
    const { error: err } = await supabase
      .from('channel_members')
      .insert({ channel_id: channelId, user_id: uid, role: 'subscriber' });
    setJoining(false);
    if (err && err.code !== '23505') {
      Alert.alert('Не удалось подписаться', err.message);
      return;
    }
    setMyRole('subscriber');
    loadChannel();
  };

  const toggleLike = useCallback(async (post) => {
    const uid = myIdRef.current;
    if (!uid) return;
    const was = likedRef.current.has(post.id);
    haptic();

    setLikedIds((prev) => {
      const next = new Set(prev);
      if (was) next.delete(post.id); else next.add(post.id);
      return next;
    });
    setPosts((prev) => prev.map((p) => (
      p.id === post.id
        ? { ...p, likes_count: Math.max(0, (p.likes_count || 0) + (was ? -1 : 1)) }
        : p
    )));

    const { error: err } = was
      ? await supabase.from('post_likes').delete()
          .eq('post_id', post.id).eq('user_id', uid)
      : await supabase.from('post_likes').insert({ post_id: post.id, user_id: uid });

    if (err && err.code !== '23505') {
      // Откатываем
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (was) next.add(post.id); else next.delete(post.id);
        return next;
      });
      setPosts((prev) => prev.map((p) => (
        p.id === post.id
          ? { ...p, likes_count: Math.max(0, (p.likes_count || 0) + (was ? 1 : -1)) }
          : p
      )));
    }
  }, []);

  const openComments = useCallback((post) => {
    navigation.navigate('PostComments', {
      postId: post.id,
      channelId,
      channelName: channel?.name || channelName,
    });
  }, [navigation, channelId, channel, channelName]);

  const sharePost = useCallback(async (post) => {
    try {
      const body = post.content ? `${post.content}\n\n` : '';
      await Share.share({ message: `${channel?.name || channelName}\n\n${body}Worldgram` });
    } catch (e) { }
  }, [channel, channelName]);

  const startEdit = (post) => {
    setEditing(post);
    setText(post.content || '');
    setImageUri(null);
  };

  const cancelEdit = () => {
    setEditing(null);
    setText('');
  };

  const confirmDelete = (post) => {
    Alert.alert('Удалить пост?', 'Комментарии к нему тоже удалятся', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить', style: 'destructive',
        onPress: async () => {
          const { data, error: err } = await supabase
            .from('channel_posts').delete().eq('id', post.id).select('id');
          if (err || !data?.length) {
            Alert.alert('Не удалось удалить', err?.message || 'Нет прав на удаление');
            return;
          }
          setPosts((prev) => prev.filter((p) => p.id !== post.id));
        },
      },
    ]);
  };

  const openMenu = useCallback((post) => {
    const buttons = [];
    if (isAdmin) {
      buttons.push({ text: '✏️ Изменить', onPress: () => startEdit(post) });
      buttons.push({ text: '🗑 Удалить', style: 'destructive', onPress: () => confirmDelete(post) });
    } else {
      buttons.push({
        text: '🚩 Пожаловаться',
        onPress: () => navigation.navigate('Report', {
          reportedUserId: post.author_id,
          messageContent: post.content || '📷 Фото',
          userName: channel?.name || channelName,
        }),
      });
    }
    buttons.push({ text: 'Отмена', style: 'cancel' });
    Alert.alert('Пост', '', buttons);
  }, [isAdmin, channel, channelName, navigation]);

  const pickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Нет доступа', 'Разреши доступ к галерее в настройках телефона');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], quality: 0.75,
    });
    if (!result.canceled && result.assets?.[0]) setImageUri(result.assets[0].uri);
  };

  const send = async () => {
    if (sending) return;
    const content = text.trim();

    if (editing) {
      if (!content && !editing.media_url) {
        Alert.alert('Пустой пост', 'Напиши текст или удали пост');
        return;
      }
      setSending(true);
      const editedAt = new Date().toISOString();
      const { data, error: err } = await supabase
        .from('channel_posts')
        .update({ content, edited_at: editedAt })
        .eq('id', editing.id)
        .select('id');
      setSending(false);
      if (err || !data?.length) {
        Alert.alert('Не удалось изменить пост', err?.message || 'Нет прав на изменение');
        return;
      }
      setPosts((prev) => prev.map((p) => (
        p.id === editing.id ? { ...p, content, edited_at: editedAt } : p
      )));
      cancelEdit();
      return;
    }

    if (!content && !imageUri) return;
    setSending(true);
    try {
      let mediaUrl = null;
      if (imageUri) mediaUrl = await uploadChatImage(imageUri, myIdRef.current);

      const { data, error: err } = await supabase
        .from('channel_posts')
        .insert({
          channel_id: channelId,
          author_id: myIdRef.current,
          content,
          media_url: mediaUrl,
        })
        .select(POST_SELECT)
        .single();
      if (err) throw err;

      setPosts((prev) => (prev.some((p) => p.id === data.id) ? prev : [data, ...prev]));
      setText('');
      setImageUri(null);
      haptic();
      setTimeout(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }), 80);
    } catch (e) {
      Alert.alert('Не удалось опубликовать', e?.message || 'Проверь интернет и попробуй ещё раз');
    } finally {
      setSending(false);
    }
  };

  const renderItem = useCallback(({ item }) => (
    <PostCard
      post={item}
      channel={channel}
      liked={likedIds.has(item.id)}
      isAdmin={isAdmin}
      onLike={toggleLike}
      onComments={openComments}
      onMenu={openMenu}
      onImage={setViewer}
      onShare={sharePost}
    />
  ), [channel, likedIds, isAdmin, toggleLike, openComments, openMenu, sharePost]);

  const canSend = !sending && (editing ? true : (text.trim().length > 0 || !!imageUri));
  const showComposer = isAdmin;
  const showJoinBar = roleLoaded && !isMember && !!channel;
  const bottomPad = kbVisible ? 8 : Math.max(insets.bottom, 8) + 2;

  const listHeader = (
    <View>
      {channel?.description ? (
        <View style={styles.about}>
          <Text style={styles.aboutLabel}>О канале</Text>
          <Text style={styles.aboutText}>{channel.description}</Text>
        </View>
      ) : null}
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Не удалось загрузить ленту</Text>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={reloadAll}>
            <Text style={styles.retryText}>Повторить</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="light-content" />

      {/* Шапка */}
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.headerInfo}
          activeOpacity={0.7}
          onPress={() => isMember && navigation.navigate('ChannelSettings', { channelId })}
        >
          <View style={styles.headerAvatar}>
            <Text style={styles.headerEmoji}>{channel?.avatar || '📢'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <View style={styles.headerTitleRow}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {channel?.name || channelName}
              </Text>
              {channel && !channel.is_public && (
                <Ionicons name="lock-closed" size={12} color="#999" style={{ marginLeft: 6 }} />
              )}
            </View>
            <Text style={styles.headerSub}>
              {formatCount(channel?.subscribers_count)} {pluralSubs(channel?.subscribers_count)}
            </Text>
          </View>
        </TouchableOpacity>

        {isMember && (
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => navigation.navigate('ChannelSettings', { channelId })}
          >
            <Ionicons name="settings-outline" size={20} color="#fff" />
          </TouchableOpacity>
        )}
      </View>

      {/* Лента */}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#6C63FF" />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={posts}
          keyExtractor={(p) => p.id}
          renderItem={renderItem}
          ListHeaderComponent={listHeader}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6C63FF" />
          }
          ListFooterComponent={
            loadingMore ? <ActivityIndicator style={{ margin: 16 }} color="#6C63FF" /> : null
          }
          ListEmptyComponent={
            error ? null : (
              <View style={styles.empty}>
                <Text style={styles.emptyEmoji}>📢</Text>
                <Text style={styles.emptyTitle}>Пока нет постов</Text>
                <Text style={styles.emptySub}>
                  {isAdmin ? 'Напиши первый пост внизу' : 'Здесь появятся публикации канала'}
                </Text>
              </View>
            )
          }
          contentContainerStyle={{ paddingBottom: 20 }}
        />
      )}

      {/* Подписка */}
      {showJoinBar && (
        <View style={[styles.joinBar, { paddingBottom: bottomPad }]}>
          <TouchableOpacity
            style={[styles.joinBtn, joining && { opacity: 0.7 }]}
            onPress={join}
            disabled={joining}
          >
            {joining
              ? <ActivityIndicator color="#fff" />
              : <Text style={styles.joinText}>Подписаться на канал</Text>
            }
          </TouchableOpacity>
        </View>
      )}

      {/* Редактор постов */}
      {showComposer && (
        <View style={[styles.composer, { paddingBottom: bottomPad }]}>
          {editing ? (
            <View style={styles.banner}>
              <Ionicons name="create-outline" size={16} color="#A29BFE" />
              <Text style={styles.bannerText}>Редактирование поста</Text>
              <TouchableOpacity onPress={cancelEdit}>
                <Ionicons name="close" size={18} color="#aaa" />
              </TouchableOpacity>
            </View>
          ) : null}

          {imageUri && !editing ? (
            <View style={styles.attachRow}>
              <Image source={{ uri: imageUri }} style={styles.attachThumb} contentFit="cover" />
              <Text style={styles.attachText}>Фото прикреплено</Text>
              <TouchableOpacity onPress={() => setImageUri(null)}>
                <Ionicons name="close-circle" size={22} color="#888" />
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={styles.composerRow}>
            {!editing && (
              <TouchableOpacity style={styles.iconBtn} onPress={pickImage} disabled={sending}>
                <Ionicons name="image-outline" size={24} color="#8F88FF" />
              </TouchableOpacity>
            )}
            <View style={styles.inputBox}>
              <TextInput
                style={styles.input}
                placeholder="Написать пост..."
                placeholderTextColor="#777"
                value={text}
                onChangeText={setText}
                multiline
                maxLength={4000}
              />
            </View>
            <TouchableOpacity
              style={[styles.sendBtn, !canSend && { opacity: 0.35 }]}
              onPress={send}
              disabled={!canSend}
            >
              {sending
                ? <ActivityIndicator size="small" color="#fff" />
                : <Ionicons name={editing ? 'checkmark' : 'send'} size={18} color="#fff" />
              }
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Фото на весь экран */}
      <Modal visible={!!viewer} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <TouchableOpacity style={styles.viewer} activeOpacity={1} onPress={() => setViewer(null)}>
          {viewer ? (
            <Image source={{ uri: viewer }} style={styles.viewerImage} contentFit="contain" />
          ) : null}
          <View style={[styles.viewerClose, { top: insets.top + 12 }]}>
            <Ionicons name="close" size={22} color="#fff" />
          </View>
        </TouchableOpacity>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#080810' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 12, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  headerInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerAvatar: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: '#1A1A2E',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#2A2A4E',
  },
  headerEmoji: { fontSize: 22 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center' },
  headerTitle: { fontSize: 16, fontWeight: '800', color: '#fff', flexShrink: 1 },
  headerSub: { fontSize: 12, color: '#777', marginTop: 1 },

  about: {
    margin: 16, marginBottom: 4, padding: 14, borderRadius: 16,
    backgroundColor: '#111120', borderWidth: 1, borderColor: '#1A1A2E',
  },
  aboutLabel: {
    color: '#6C63FF', fontSize: 11, fontWeight: '800',
    textTransform: 'uppercase', marginBottom: 6,
  },
  aboutText: { color: '#ccc', fontSize: 14, lineHeight: 20 },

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

  empty: { alignItems: 'center', padding: 60 },
  emptyEmoji: { fontSize: 50, marginBottom: 12 },
  emptyTitle: { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 6 },
  emptySub: { color: '#666', fontSize: 13, textAlign: 'center' },

  post: {
    backgroundColor: '#111120', borderRadius: 20, marginHorizontal: 16, marginTop: 12,
    padding: 14, borderWidth: 1, borderColor: '#1A1A2E',
  },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  postAvatar: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: '#1A1A2E',
    alignItems: 'center', justifyContent: 'center',
  },
  postAvatarEmoji: { fontSize: 19 },
  postChannel: { color: '#fff', fontSize: 14, fontWeight: '700' },
  postMeta: { color: '#666', fontSize: 11, marginTop: 1 },
  postText: { color: '#E8E8F5', fontSize: 15, lineHeight: 22, marginBottom: 10 },
  postImage: { width: '100%', height: 240, borderRadius: 14, marginBottom: 10 },
  postActions: {
    flexDirection: 'row', alignItems: 'center', gap: 20,
    paddingTop: 10, borderTopWidth: 1, borderTopColor: '#1A1A2E',
  },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actionText: { color: '#888', fontSize: 14, fontWeight: '600' },

  joinBar: {
    paddingHorizontal: 16, paddingTop: 10, backgroundColor: '#0D0D1A',
    borderTopWidth: 1, borderTopColor: '#1A1A2E',
  },
  joinBtn: {
    backgroundColor: '#6C63FF', borderRadius: 14, paddingVertical: 14,
    alignItems: 'center', justifyContent: 'center',
  },
  joinText: { color: '#fff', fontSize: 15, fontWeight: '800' },

  composer: {
    backgroundColor: '#0D0D1A', borderTopWidth: 1, borderTopColor: '#1A1A2E',
    paddingHorizontal: 10, paddingTop: 8,
  },
  banner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 6, paddingBottom: 8,
  },
  bannerText: { flex: 1, color: '#A29BFE', fontSize: 13, fontWeight: '700' },
  attachRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 6, paddingBottom: 8,
  },
  attachThumb: { width: 44, height: 44, borderRadius: 10 },
  attachText: { flex: 1, color: '#aaa', fontSize: 13 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  inputBox: {
    flex: 1, backgroundColor: '#161628', borderRadius: 22,
    paddingHorizontal: 14, paddingVertical: 9,
    borderWidth: 1, borderColor: '#1E1E32',
  },
  input: { color: '#fff', fontSize: 15, maxHeight: 120 },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: '#6C63FF',
    alignItems: 'center', justifyContent: 'center',
  },

  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center' },
  viewerImage: { width: '100%', height: '85%' },
  viewerClose: {
    position: 'absolute', right: 16, width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center',
  },
});

