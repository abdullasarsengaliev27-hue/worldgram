import React, {
  useState, useEffect, useCallback, useRef, memo
} from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList,
  Alert, ActivityIndicator, KeyboardAvoidingView, Platform,
  StatusBar, Keyboard
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { freshChannel } from '../lib/realtime';
import { formatPostTime } from '../lib/format';

const PALETTE = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#A29BFE', '#FFC107'];
const COMMENT_SELECT =
  '*, profiles!author_id(full_name, custom_username, avatar_url, avatar_color)';

const colorFor = (key) => {
  const s = String(key || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

const nameOf = (p) => p?.full_name || (p?.custom_username ? `@${p.custom_username}` : 'Пользователь');

const haptic = () => {
  try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch (e) { }
};

const Avatar = memo(function Avatar({ profile, id, size = 36 }) {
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
});

const CommentRow = memo(function CommentRow({ comment, mine, onLongPress }) {
  return (
    <TouchableOpacity
      style={styles.comment}
      activeOpacity={0.8}
      delayLongPress={300}
      onLongPress={() => onLongPress(comment)}
    >
      <Avatar profile={comment.profiles} id={comment.author_id} />
      <View style={[styles.commentBubble, mine && styles.commentBubbleMine]}>
        <View style={styles.commentTop}>
          <Text style={styles.commentName} numberOfLines={1}>{nameOf(comment.profiles)}</Text>
          <Text style={styles.commentTime}>{formatPostTime(comment.created_at)}</Text>
        </View>
        <Text style={styles.commentText}>{comment.content}</Text>
      </View>
    </TouchableOpacity>
  );
});

export default function PostCommentsScreen({ route, navigation }) {
  const { postId, channelId, channelName } = route.params;
  const insets = useSafeAreaInsets();

  const [post, setPost] = useState(null);
  const [comments, setComments] = useState([]);
  const [myRole, setMyRole] = useState(null);
  const [roleLoaded, setRoleLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [joining, setJoining] = useState(false);
  const [kbVisible, setKbVisible] = useState(false);

  const myIdRef = useRef(null);
  const listRef = useRef(null);
  const commentsRef = useRef([]);
  const [myId, setMyId] = useState(null);

  useEffect(() => { commentsRef.current = comments; }, [comments]);

  const isMember = !!myRole;
  const isAdmin = myRole === 'admin';

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s = Keyboard.addListener(showEvt, () => setKbVisible(true));
    const h = Keyboard.addListener(hideEvt, () => setKbVisible(false));
    return () => { s.remove(); h.remove(); };
  }, []);

  const scrollToEnd = () => {
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100);
  };

  const loadAll = useCallback(async () => {
    const uid = myIdRef.current;
    const [postRes, commentsRes, roleRes] = await Promise.all([
      supabase
        .from('channel_posts')
        .select('*, profiles!author_id(full_name, custom_username)')
        .eq('id', postId)
        .maybeSingle(),
      supabase
        .from('post_comments')
        .select(COMMENT_SELECT)
        .eq('post_id', postId)
        .order('created_at', { ascending: true })
        .limit(300),
      supabase
        .from('channel_members')
        .select('role')
        .eq('channel_id', channelId)
        .eq('user_id', uid)
        .maybeSingle(),
    ]);

    if (commentsRes.error) {
      setError(commentsRes.error.message || 'Не удалось загрузить комментарии');
    } else {
      setError(null);
      setComments(commentsRes.data || []);
    }
    setPost(postRes.data || null);
    setMyRole(roleRes.data?.role || null);
    setRoleLoaded(true);
    setLoading(false);
  }, [postId, channelId]);

  useEffect(() => {
    let cancelled = false;
    let rt = null;

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (cancelled || !uid) return;
      myIdRef.current = uid;
      setMyId(uid);
      loadAll();

      rt = freshChannel(`comments-${postId}`);
      rt
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'post_comments',
          filter: `post_id=eq.${postId}`,
        }, async (payload) => {
          const id = payload.new?.id;
          if (!id || commentsRef.current.some((c) => c.id === id)) return;
          const { data } = await supabase
            .from('post_comments').select(COMMENT_SELECT).eq('id', id).maybeSingle();
          if (data) {
            setComments((prev) => (prev.some((c) => c.id === data.id) ? prev : [...prev, data]));
            scrollToEnd();
          }
        })
        .on('postgres_changes', {
          event: 'DELETE', schema: 'public', table: 'post_comments',
          filter: `post_id=eq.${postId}`,
        }, (payload) => {
          const id = payload.old?.id;
          if (id) setComments((prev) => prev.filter((c) => c.id !== id));
        })
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (rt) supabase.removeChannel(rt);
    };
  }, [postId]);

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
  };

  const send = async () => {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    const { data, error: err } = await supabase
      .from('post_comments')
      .insert({ post_id: postId, author_id: myIdRef.current, content })
      .select(COMMENT_SELECT)
      .single();
    setSending(false);

    if (err || !data) {
      Alert.alert('Комментарий не отправлен', err?.message || 'Проверь интернет');
      return;
    }
    setText('');
    haptic();
    setComments((prev) => (prev.some((c) => c.id === data.id) ? prev : [...prev, data]));
    scrollToEnd();
  };

  const onCommentLongPress = useCallback((comment) => {
    const mine = comment.author_id === myIdRef.current;
    const buttons = [];
    if (mine || isAdmin) {
      buttons.push({
        text: '🗑 Удалить', style: 'destructive',
        onPress: async () => {
          const { data, error: err } = await supabase
            .from('post_comments').delete().eq('id', comment.id).select('id');
          if (err || !data?.length) {
            Alert.alert('Не удалось удалить', err?.message || 'Нет прав на удаление');
            return;
          }
          setComments((prev) => prev.filter((c) => c.id !== comment.id));
        },
      });
    }
    if (!mine) {
      buttons.push({
        text: '🚩 Пожаловаться',
        onPress: () => navigation.navigate('Report', {
          reportedUserId: comment.author_id,
          messageContent: comment.content,
          userName: nameOf(comment.profiles),
        }),
      });
    }
    buttons.push({ text: 'Отмена', style: 'cancel' });
    Alert.alert('Комментарий', '', buttons);
  }, [isAdmin, navigation]);

  const renderItem = useCallback(({ item }) => (
    <CommentRow
      comment={item}
      mine={item.author_id === myId}
      onLongPress={onCommentLongPress}
    />
  ), [myId, onCommentLongPress]);

  const bottomPad = kbVisible ? 8 : Math.max(insets.bottom, 8) + 2;
  const canSend = text.trim().length > 0 && !sending;

  const listHeader = (
    <View>
      {post ? (
        <View style={styles.postCard}>
          <Text style={styles.postChannel}>{channelName}</Text>
          <Text style={styles.postMeta}>
            {formatPostTime(post.created_at)}{post.edited_at ? ' • изменено' : ''}
          </Text>
          {post.content ? <Text style={styles.postText}>{post.content}</Text> : null}
          {post.media_url ? (
            <Image
              source={{ uri: post.media_url }}
              style={styles.postImage}
              contentFit="cover"
              transition={150}
            />
          ) : null}
        </View>
      ) : null}
      <Text style={styles.commentsLabel}>
        {comments.length > 0 ? `Комментарии · ${comments.length}` : 'Комментарии'}
      </Text>
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={loadAll}>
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

      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Комментарии</Text>
          <Text style={styles.headerSub} numberOfLines={1}>{channelName}</Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#6C63FF" />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={comments}
          keyExtractor={(c) => c.id}
          renderItem={renderItem}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={
            error ? null : (
              <View style={styles.empty}>
                <Text style={styles.emptyEmoji}>💬</Text>
                <Text style={styles.emptyText}>Пока нет комментариев. Будь первым!</Text>
              </View>
            )
          }
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 16 }}
        />
      )}

      {roleLoaded && isMember && (
        <View style={[styles.composer, { paddingBottom: bottomPad }]}>
          <View style={styles.inputBox}>
            <TextInput
              style={styles.input}
              placeholder="Написать комментарий..."
              placeholderTextColor="#777"
              value={text}
              onChangeText={setText}
              multiline
              maxLength={1000}
            />
          </View>
          <TouchableOpacity
            style={[styles.sendBtn, !canSend && { opacity: 0.35 }]}
            onPress={send}
            disabled={!canSend}
          >
            {sending
              ? <ActivityIndicator size="small" color="#fff" />
              : <Ionicons name="send" size={18} color="#fff" />
            }
          </TouchableOpacity>
        </View>
      )}

      {roleLoaded && !isMember && (
        <View style={[styles.joinBar, { paddingBottom: bottomPad }]}>
          <Text style={styles.joinHint}>Комментировать могут только подписчики</Text>
          <TouchableOpacity
            style={[styles.joinBtn, joining && { opacity: 0.7 }]}
            onPress={join}
            disabled={joining}
          >
            {joining
              ? <ActivityIndicator color="#fff" />
              : <Text style={styles.joinText}>Подписаться</Text>
            }
          </TouchableOpacity>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#080810' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 12, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#fff' },
  headerSub: { fontSize: 12, color: '#777', marginTop: 1 },

  postCard: {
    margin: 16, marginBottom: 8, padding: 14, borderRadius: 18,
    backgroundColor: '#111120', borderWidth: 1, borderColor: '#1A1A2E',
  },
  postChannel: { color: '#fff', fontSize: 14, fontWeight: '800' },
  postMeta: { color: '#666', fontSize: 11, marginTop: 2, marginBottom: 8 },
  postText: { color: '#E8E8F5', fontSize: 15, lineHeight: 22 },
  postImage: { width: '100%', height: 220, borderRadius: 14, marginTop: 10 },
  commentsLabel: {
    color: '#666', fontSize: 12, fontWeight: '800',
    textTransform: 'uppercase', marginHorizontal: 20, marginTop: 10, marginBottom: 6,
  },

  errorBox: {
    margin: 16, padding: 14, borderRadius: 14, alignItems: 'center',
    backgroundColor: '#1A0A0A', borderWidth: 1, borderColor: '#3A1A1A',
  },
  errorText: { color: '#FF8A8A', fontSize: 12, textAlign: 'center', marginBottom: 10 },
  retryBtn: {
    backgroundColor: '#6C63FF', borderRadius: 12,
    paddingHorizontal: 20, paddingVertical: 9,
  },
  retryText: { color: '#fff', fontWeight: '700' },

  empty: { alignItems: 'center', padding: 40 },
  emptyEmoji: { fontSize: 40, marginBottom: 8 },
  emptyText: { color: '#666', fontSize: 14, textAlign: 'center' },

  comment: {
    flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 6,
  },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: '#fff', fontWeight: '700' },
  commentBubble: {
    flex: 1, backgroundColor: '#111120', borderRadius: 16, borderTopLeftRadius: 4,
    paddingHorizontal: 12, paddingVertical: 9,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  commentBubbleMine: { backgroundColor: '#17172F', borderColor: '#2A2A55' },
  commentTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  commentName: { color: '#A29BFE', fontSize: 13, fontWeight: '700', flexShrink: 1, marginRight: 8 },
  commentTime: { color: '#555', fontSize: 10 },
  commentText: { color: '#E8E8F5', fontSize: 14, lineHeight: 20, marginTop: 3 },

  composer: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8,
    paddingHorizontal: 10, paddingTop: 8, backgroundColor: '#0D0D1A',
    borderTopWidth: 1, borderTopColor: '#1A1A2E',
  },
  inputBox: {
    flex: 1, backgroundColor: '#161628', borderRadius: 22,
    paddingHorizontal: 14, paddingVertical: 9,
    borderWidth: 1, borderColor: '#1E1E32',
  },
  input: { color: '#fff', fontSize: 15, maxHeight: 110 },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: '#6C63FF',
    alignItems: 'center', justifyContent: 'center',
  },

  joinBar: {
    paddingHorizontal: 16, paddingTop: 10, backgroundColor: '#0D0D1A',
    borderTopWidth: 1, borderTopColor: '#1A1A2E', gap: 8,
  },
  joinHint: { color: '#777', fontSize: 12, textAlign: 'center' },
  joinBtn: {
    backgroundColor: '#6C63FF', borderRadius: 14, paddingVertical: 13,
    alignItems: 'center', justifyContent: 'center',
  },
  joinText: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
