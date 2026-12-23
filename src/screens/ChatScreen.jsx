import React, {
  useState, useEffect, useRef, useCallback, useMemo
} from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, StatusBar, Alert,
  Modal, AppState, Keyboard, ActivityIndicator
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { sendPushToUser } from '../lib/notifications';
import { getBackground } from '../lib/backgrounds';
import { formatLastSeen, useOnlineIds } from '../lib/presence';
import { getCachedBackground, subscribeBackground } from '../lib/chatBackgroundStore';
import { freshChannel } from '../lib/realtime';
import {
  makeClientId, insertMessage, uploadChatImage, isPermanentError
} from '../lib/messageSender';
import ChatBackground from '../components/ChatBackground';
import MessageBubble from '../components/MessageBubble';

const PAGE_SIZE = 40;
const MAX_AUTO_RETRIES = 3;
const GLASS = 'rgba(7,7,15,0.62)';

const PHRASES = [
  'Как прошёл твой день?',
  'Что планируешь на выходные?',
  'Расскажи, что нового!',
  'Как дела с работой?',
  'Что смотришь сейчас?',
  'Как настроение сегодня?',
];

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '😮', '👏'];

const SELF_DESTRUCT_OPTIONS = [
  { label: '10 секунд', seconds: 10 },
  { label: '1 минута', seconds: 60 },
  { label: '1 час', seconds: 3600 },
  { label: '24 часа', seconds: 86400 },
  { label: 'Выкл', seconds: null },
];

const isLocalId = (id) => String(id).startsWith('local-');

const haptic = (kind = 'light') => {
  try {
    if (kind === 'error') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  } catch (e) { }
};

const byCreated = (a, b) => {
  const diff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
};

// Серверные сообщения по времени, ещё не отправленные в конце
const normalize = (arr) => {
  const server = arr.filter((m) => !isLocalId(m.id)).sort(byCreated);
  const local = arr.filter((m) => isLocalId(m.id));
  return [...server, ...local];
};

const mergeById = (prev, rows) => {
  const map = new Map(prev.map((m) => [m.id, m]));
  rows.forEach((r) => map.set(r.id, { ...(map.get(r.id) || {}), ...r }));
  return Array.from(map.values());
};

const getMyId = async () => {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user?.id || null;
};

const messageKey = (m) => (m.client_id ? `c-${m.client_id}` : m.id);

export default function ChatScreen({ route, navigation }) {
  const { chatId, userName } = route.params;
  const isGroup = !!route.params?.isGroup;
  const partnerId = route.params?.userId || null;

  const insets = useSafeAreaInsets();
  const onlineIds = useOnlineIds();

  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [newMessage, setNewMessage] = useState('');
  const [userId, setUserId] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [kbVisible, setKbVisible] = useState(false);
  const [bgId, setBgId] = useState(getCachedBackground(chatId)?.id || 'default');
  const [bgUrl, setBgUrl] = useState(getCachedBackground(chatId)?.url || null);
  const [partner, setPartner] = useState(null);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [senderNames, setSenderNames] = useState({});
  const [messageReactions, setMessageReactions] = useState({});
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [showActions, setShowActions] = useState(false);
  const [selectedMessage, setSelectedMessage] = useState(null);
  const [selfDestructSeconds, setSelfDestructSeconds] = useState(null);
  const [showSelfDestruct, setShowSelfDestruct] = useState(false);

  const flatListRef = useRef(null);
  const inputRef = useRef(null);
  const channelRef = useRef(null);
  const userIdRef = useRef(null);
  const myNameRef = useRef('Пользователь');
  const messagesRef = useRef([]);
  const reactionsRef = useRef({});
  const pendingRef = useRef(new Map());
  const timersRef = useRef([]);
  const typingTimer = useRef(null);
  const typingActiveRef = useRef(false);
  const reactionsTimer = useRef(null);
  const hasMoreRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const unmountedRef = useRef(false);
  const attemptSendRef = useRef(null);
  const wasOnlineRef = useRef(false);

  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { reactionsRef.current = messageReactions; }, [messageReactions]);

  useEffect(() => () => {
    unmountedRef.current = true;
    pendingRef.current.forEach((entry) => clearTimeout(entry.timer));
    timersRef.current.forEach(clearTimeout);
    clearTimeout(typingTimer.current);
    clearTimeout(reactionsTimer.current);
  }, []);

  // ───────── Клавиатура ─────────
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s = Keyboard.addListener(showEvt, () => setKbVisible(true));
    const h = Keyboard.addListener(hideEvt, () => setKbVisible(false));
    return () => { s.remove(); h.remove(); };
  }, []);

  // ───────── Вспомогательные функции ─────────
  const visibleToMe = (m) => {
    const uid = userIdRef.current;
    if (m.deleted_for_all) return false;
    if (uid && m.deleted_for_me?.includes(uid)) return false;
    if (m.self_destruct_at && new Date(m.self_destruct_at).getTime() <= Date.now()) return false;
    return true;
  };

  const removeMessage = useCallback((id) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const scheduleExpiry = useCallback((msg) => {
    if (!msg.self_destruct_at || isLocalId(msg.id)) return;
    const ms = new Date(msg.self_destruct_at).getTime() - Date.now();
    if (ms <= 0) {
      removeMessage(msg.id);
    } else {
      timersRef.current.push(setTimeout(() => removeMessage(msg.id), ms));
    }
  }, [removeMessage]);

  const upsertServerMessage = useCallback((row) => {
    setMessages((prev) => {
      let next = prev.filter(
        (m) => !(isLocalId(m.id) && m.client_id && m.client_id === row.client_id)
      );
      const idx = next.findIndex((m) => m.id === row.id);
      if (idx >= 0) {
        next = next.slice();
        next[idx] = { ...next[idx], ...row };
      } else {
        next = [...next, row];
      }
      return normalize(next);
    });
  }, []);

  const patchLocal = useCallback((clientId, patch) => {
    setMessages((prev) =>
      prev.map((m) =>
        isLocalId(m.id) && m.client_id === clientId ? { ...m, ...patch } : m
      )
    );
  }, []);

  const scrollToBottom = () => {
    setTimeout(() => {
      flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
    }, 60);
  };

  const fetchReactions = useCallback(async (ids) => {
    const real = ids.filter((id) => !isLocalId(id)).slice(-100);
    if (!real.length) return;
    const { data } = await supabase
      .from('message_reactions')
      .select('message_id, user_id, emoji')
      .in('message_id', real);
    setMessageReactions((prev) => {
      const next = { ...prev };
      real.forEach((id) => { delete next[id]; });
      (data || []).forEach((r) => {
        if (!next[r.message_id]) next[r.message_id] = {};
        if (!next[r.message_id][r.emoji]) next[r.message_id][r.emoji] = [];
        next[r.message_id][r.emoji].push(r.user_id);
      });
      return next;
    });
  }, []);

  const markRead = useCallback(async (rows) => {
    const uid = userIdRef.current;
    if (!uid || AppState.currentState !== 'active') return;
    const ids = rows
      .filter((m) => m.sender_id !== uid && !m.is_read && !isLocalId(m.id))
      .map((m) => m.id);
    if (!ids.length) return;
    await supabase
      .from('messages')
      .update({ is_read: true, is_delivered: true })
      .in('id', ids);
  }, []);

  // ───────── Загрузка сообщений ─────────
  const fetchMessages = useCallback(async () => {
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .eq('chat_id', chatId)
      .eq('deleted_for_all', false)
      .order('created_at', { ascending: false })
      .limit(PAGE_SIZE);

    if (error) {
      setLoadError(error.message || 'Не удалось загрузить сообщения');
      setLoading(false);
      return;
    }

    setLoadError(null);
    const raw = data || [];
    const rows = raw.slice().reverse().filter(visibleToMe);
    hasMoreRef.current = raw.length === PAGE_SIZE;

    const fetchedIds = new Set(rows.map((r) => r.id));
    const oldest = rows[0]?.created_at;

    setMessages((prev) => {
      const kept = prev.filter(
        (m) =>
          isLocalId(m.id) ||
          fetchedIds.has(m.id) ||
          (oldest && m.created_at < oldest)
      );
      return normalize(mergeById(kept, rows));
    });

    rows.forEach(scheduleExpiry);
    fetchReactions(rows.map((m) => m.id));
    markRead(rows);
    setLoading(false);
  }, [chatId]);

  const loadOlder = useCallback(async () => {
    if (loadingOlderRef.current || !hasMoreRef.current) return;
    const oldest = messagesRef.current.find((m) => !isLocalId(m.id));
    if (!oldest) return;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('chat_id', chatId)
      .eq('deleted_for_all', false)
      .lt('created_at', oldest.created_at)
      .order('created_at', { ascending: false })
      .limit(PAGE_SIZE);

    const raw = data || [];
    hasMoreRef.current = raw.length === PAGE_SIZE;
    const rows = raw.slice().reverse().filter(visibleToMe);
    setMessages((prev) => normalize(mergeById(prev, rows)));
    fetchReactions(rows.map((m) => m.id));
    loadingOlderRef.current = false;
    setLoadingOlder(false);
  }, [chatId]);

  // ───────── Realtime: сообщения и «печатает» ─────────
  useEffect(() => {
    let cancelled = false;
    let channel = null;

    (async () => {
      const uid = await getMyId();
      if (cancelled || !uid) return;
      userIdRef.current = uid;
      setUserId(uid);

      supabase
        .from('profiles')
        .select('full_name, custom_username')
        .eq('id', uid)
        .single()
        .then(({ data }) => {
          myNameRef.current = data?.full_name || data?.custom_username || 'Пользователь';
        });

      channel = freshChannel(`room-${chatId}`, { presence: { key: uid } });

      channel
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'messages',
          filter: `chat_id=eq.${chatId}`,
        }, (payload) => {
          const row = payload.new;
          if (!visibleToMe(row)) return;
          upsertServerMessage(row);
          scheduleExpiry(row);
          if (row.sender_id !== userIdRef.current) markRead([row]);
        })
        .on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'messages',
          filter: `chat_id=eq.${chatId}`,
        }, (payload) => {
          const row = payload.new;
          if (!visibleToMe(row)) {
            removeMessage(row.id);
          } else {
            upsertServerMessage(row);
          }
        })
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'message_reactions',
        }, () => {
          clearTimeout(reactionsTimer.current);
          reactionsTimer.current = setTimeout(() => {
            fetchReactions(messagesRef.current.map((m) => m.id));
          }, 300);
        })
        .on('presence', { event: 'sync' }, () => {
          const state = channel.presenceState();
          const typers = Object.entries(state).filter(
            ([key, metas]) => key !== uid && metas.some((m) => m.typing)
          );
          setPartnerTyping(typers.length > 0);
        })
        .subscribe();

      channelRef.current = channel;
      fetchMessages();
    })();

    return () => {
      cancelled = true;
      typingActiveRef.current = false;
      if (channel) supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [chatId]);

  // ───────── Фон, собеседник, участники группы ─────────
  useEffect(() => {
    return subscribeBackground((cid, value) => {
      if (cid === chatId) {
        setBgId(value.id || 'default');
        setBgUrl(value.url || null);
      }
    });
  }, [chatId]);

  const loadBackground = useCallback(async () => {
    try {
      const uid = userIdRef.current || (await getMyId());
      if (!uid) return;
      const { data } = await supabase
        .from('chat_members')
        .select('chat_background, chat_background_url')
        .eq('chat_id', chatId)
        .eq('user_id', uid)
        .maybeSingle();
      if (data) {
        setBgId(data.chat_background || 'default');
        setBgUrl(data.chat_background_url || null);
      }
    } catch (e) { }
  }, [chatId]);

  const loadPartner = useCallback(async () => {
    if (!partnerId || isGroup) return;
    const { data } = await supabase
      .from('profiles')
      .select('last_seen, online_visible, last_seen_visibility')
      .eq('id', partnerId)
      .maybeSingle();
    if (data) setPartner(data);
  }, [partnerId, isGroup]);

  useEffect(() => {
    loadBackground();
    loadPartner();
    setSuggestions([...PHRASES].sort(() => 0.5 - Math.random()).slice(0, 3));
  }, [chatId]);

  useEffect(() => {
    if (!isGroup) return;
    supabase
      .from('chat_members')
      .select('user_id, profiles(full_name, custom_username)')
      .eq('chat_id', chatId)
      .then(({ data }) => {
        const map = {};
        (data || []).forEach((m) => {
          map[m.user_id] =
            m.profiles?.full_name || m.profiles?.custom_username || 'Участник';
        });
        setSenderNames(map);
      });
  }, [chatId, isGroup]);

  // Когда собеседник вышел из сети, показываем «был(а) только что»
  const partnerOnline = !!partnerId && onlineIds.has(partnerId);
  useEffect(() => {
    if (wasOnlineRef.current && !partnerOnline) {
      setPartner((p) => ({ ...(p || {}), last_seen: new Date().toISOString() }));
    }
    wasOnlineRef.current = partnerOnline;
  }, [partnerOnline]);

  // Возврат на экран и возврат в приложение
  useEffect(() => {
    const unsub = navigation.addListener('focus', () => {
      loadBackground();
      loadPartner();
      markRead(messagesRef.current);
    });
    return unsub;
  }, [navigation, loadBackground, loadPartner]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      fetchMessages();
      pendingRef.current.forEach((entry, clientId) => {
        entry.attempts = 0;
        attemptSendRef.current?.(clientId);
      });
    });
    return () => sub.remove();
  }, [chatId]);

  // ───────── «Печатает» через Presence ─────────
  const setTypingState = (typing) => {
    if (typingActiveRef.current === typing) return;
    typingActiveRef.current = typing;
    try {
      const p = channelRef.current?.track({ typing });
      p?.catch?.(() => { });
    } catch (e) { }
  };

  const handleTyping = (text) => {
    setNewMessage(text);
    clearTimeout(typingTimer.current);
    if (text.length > 0) {
      setTypingState(true);
      typingTimer.current = setTimeout(() => setTypingState(false), 2500);
    } else {
      setTypingState(false);
    }
  };

  // ───────── Отправка ─────────
  const afterSent = (row) => {
    sendPush(row.content);
    handleMentions(row.content, row.id);
    if (row.self_destruct_after) {
      timersRef.current.push(setTimeout(async () => {
        await supabase.from('messages')
          .update({ deleted_for_all: true }).eq('id', row.id);
        removeMessage(row.id);
      }, row.self_destruct_after * 1000));
    }
  };

  const sendPush = async (content) => {
    try {
      const { data: members } = await supabase
        .from('chat_members').select('user_id')
        .eq('chat_id', chatId).neq('user_id', userIdRef.current);
      for (const member of members || []) {
        await sendPushToUser(
          member.user_id,
          `💬 ${myNameRef.current}`,
          content?.startsWith('[IMAGE]') ? '📸 Фото' : content,
          { type: 'message', chatId }
        );
      }
    } catch (e) { }
  };

  const handleMentions = async (content, messageId) => {
    try {
      const found = (content || '').match(/@([\w.]+)/g);
      if (!found) return;
      const names = [...new Set(found.map((m) => m.slice(1).toLowerCase()))];
      for (const name of names) {
        const { data: rows } = await supabase
          .from('profiles').select('id').eq('custom_username', name).limit(1);
        const target = rows?.[0];
        if (!target || target.id === userIdRef.current) continue;
        await supabase.from('mentions').insert({
          chat_id: chatId, message_id: messageId, mentioned_user_id: target.id,
        });
        await sendPushToUser(
          target.id, '📣 Тебя упомянули',
          `${myNameRef.current}: ${content}`,
          { type: 'mention', chatId }
        );
      }
    } catch (e) { }
  };

  const handleSendFailure = (clientId, error) => {
    const entry = pendingRef.current.get(clientId);
    if (!entry) return;
    const permanent = isPermanentError(error);
    entry.attempts += 1;

    if (!permanent && entry.attempts <= MAX_AUTO_RETRIES && !unmountedRef.current) {
      const delay = 2000 * 2 ** (entry.attempts - 1);
      entry.timer = setTimeout(() => attemptSendRef.current?.(clientId), delay);
      return;
    }

    patchLocal(clientId, { _status: 'failed' });
    haptic('error');
    if (permanent && !entry.alerted) {
      entry.alerted = true;
      const text = error?.code === '42501'
        ? 'Нет прав писать в этот чат, либо собеседник ограничил получение сообщений.'
        : (error?.message || 'Неизвестная ошибка');
      Alert.alert('Сообщение не отправлено', text);
    }
  };

  const attemptSend = async (clientId) => {
    const entry = pendingRef.current.get(clientId);
    if (!entry || entry.inFlight) return;
    entry.inFlight = true;
    clearTimeout(entry.timer);
    patchLocal(clientId, { _status: 'sending' });

    try {
      if (entry.kind === 'image' && !entry.uploadedUrl) {
        entry.uploadedUrl = await uploadChatImage(entry.imageUri, userIdRef.current);
        entry.payload.content = `[IMAGE]${entry.uploadedUrl}`;
      }
    } catch (e) {
      entry.inFlight = false;
      handleSendFailure(clientId, { message: e?.message || 'Не удалось загрузить фото' });
      return;
    }

    const { data, error } = await insertMessage(entry.payload);
    entry.inFlight = false;

    if (data) {
      pendingRef.current.delete(clientId);
      upsertServerMessage(data);
      afterSent(data);
      return;
    }
    handleSendFailure(clientId, error);
  };
  attemptSendRef.current = attemptSend;

  const enqueue = ({ kind, content, imageUri }) => {
    const uid = userIdRef.current;
    if (!uid) return;
    const clientId = makeClientId();
    const selfDestructAt = selfDestructSeconds
      ? new Date(Date.now() + selfDestructSeconds * 1000).toISOString()
      : null;

    const payload = {
      chat_id: chatId,
      sender_id: uid,
      content,
      client_id: clientId,
      reply_to_content: replyTo?.content || null,
      reply_to_sender: replyTo?.sender_id || null,
      is_delivered: false,
      self_destruct_after: selfDestructSeconds,
      self_destruct_at: selfDestructAt,
    };

    const local = {
      ...payload,
      id: `local-${clientId}`,
      created_at: new Date().toISOString(),
      is_read: false,
      is_edited: false,
      deleted_for_all: false,
      deleted_for_me: [],
      _status: 'sending',
    };

    pendingRef.current.set(clientId, {
      payload, kind, imageUri, attempts: 0, inFlight: false, timer: null,
    });
    setMessages((prev) => normalize([...prev, local]));
    scrollToBottom();
    attemptSend(clientId);
  };

  const applyEdit = async (content) => {
    const target = editingMessage;
    setEditingMessage(null);
    setNewMessage('');
    const { error } = await supabase
      .from('messages')
      .update({ content, is_edited: true, edited_at: new Date().toISOString() })
      .eq('id', target.id);
    if (error) {
      Alert.alert('Ошибка', 'Не удалось изменить сообщение');
    } else {
      upsertServerMessage({ ...target, content, is_edited: true });
    }
  };

  const sendMessage = (textOverride) => {
    const content = (textOverride ?? newMessage).trim();
    if (!content) return;

    clearTimeout(typingTimer.current);
    setTypingState(false);

    if (editingMessage) {
      applyEdit(content);
      return;
    }

    enqueue({ kind: 'text', content });
    if (textOverride === undefined) setNewMessage('');
    setReplyTo(null);
    haptic('light');
  };

  const retryMessage = useCallback((message) => {
    const entry = pendingRef.current.get(message.client_id);
    if (entry) {
      entry.attempts = 0;
      entry.alerted = false;
      attemptSendRef.current?.(message.client_id);
    } else {
      removeMessage(message.id);
    }
  }, []);

  const discardLocal = useCallback((message) => {
    const entry = pendingRef.current.get(message.client_id);
    if (entry) clearTimeout(entry.timer);
    pendingRef.current.delete(message.client_id);
    removeMessage(message.id);
  }, []);

  // ───────── Фото ─────────
  const pickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Нет доступа', 'Разреши доступ к галерее в настройках телефона');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], quality: 0.7, allowsEditing: true,
    });
    if (!result.canceled && result.assets?.[0]) {
      const uri = result.assets[0].uri;
      enqueue({ kind: 'image', content: `[IMAGE]${uri}`, imageUri: uri });
      setReplyTo(null);
    }
  };

  const takePhoto = async () => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Нет доступа', 'Разреши доступ к камере в настройках телефона');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.7, allowsEditing: true });
    if (!result.canceled && result.assets?.[0]) {
      const uri = result.assets[0].uri;
      enqueue({ kind: 'image', content: `[IMAGE]${uri}`, imageUri: uri });
      setReplyTo(null);
    }
  };

  const showMediaOptions = () => {
    Alert.alert('Отправить', '', [
      { text: '📷 Камера', onPress: takePhoto },
      { text: '🖼 Галерея', onPress: pickImage },
      {
        text: `💣 Самоуничт. (${selfDestructSeconds ? SELF_DESTRUCT_OPTIONS.find((o) => o.seconds === selfDestructSeconds)?.label : 'Выкл'})`,
        onPress: () => setShowSelfDestruct(true),
      },
      { text: '🗑 Очистить историю', onPress: clearChatHistory },
      { text: 'Отмена', style: 'cancel' },
    ]);
  };

  // ───────── Действия над сообщением ─────────
  const toggleReaction = useCallback(async (message, emoji) => {
    if (!message || isLocalId(message.id)) return;
    const uid = userIdRef.current;
    const has = reactionsRef.current[message.id]?.[emoji]?.includes(uid);

    setMessageReactions((prev) => {
      const next = { ...prev };
      const forMsg = { ...(next[message.id] || {}) };
      const users = [...(forMsg[emoji] || [])];
      if (has) {
        const idx = users.indexOf(uid);
        if (idx >= 0) users.splice(idx, 1);
      } else {
        users.push(uid);
      }
      if (users.length) forMsg[emoji] = users; else delete forMsg[emoji];
      if (Object.keys(forMsg).length) next[message.id] = forMsg; else delete next[message.id];
      return next;
    });

    haptic('light');
    const { error } = has
      ? await supabase.from('message_reactions').delete()
          .eq('message_id', message.id).eq('user_id', uid).eq('emoji', emoji)
      : await supabase.from('message_reactions')
          .insert({ message_id: message.id, user_id: uid, emoji });
    if (error) fetchReactions([message.id]);
  }, []);

  const handleLongPress = useCallback((message) => {
    haptic('light');
    if (isLocalId(message.id)) {
      if (message._status === 'failed') {
        Alert.alert('Не отправлено', '', [
          { text: 'Повторить', onPress: () => retryMessage(message) },
          { text: 'Удалить', style: 'destructive', onPress: () => discardLocal(message) },
          { text: 'Отмена', style: 'cancel' },
        ]);
      }
      return;
    }
    setSelectedMessage(message);
    setShowActions(true);
  }, []);

  const handleReply = useCallback((message) => {
    haptic('light');
    setReplyTo(message);
    setTimeout(() => inputRef.current?.focus(), 100);
  }, []);

  const startEdit = (message) => {
    setEditingMessage(message);
    setNewMessage(message.content);
    setTimeout(() => inputRef.current?.focus(), 100);
  };

  const closeActionsThen = (fn) => {
    setShowActions(false);
    setTimeout(() => { if (fn) fn(); }, 350);
  };

  const deleteMessage = (message) => {
    if (!message) return;
    const mine = message.sender_id === userIdRef.current;
    Alert.alert('Удалить сообщение?', '', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить у себя',
        onPress: async () => {
          const current = message.deleted_for_me || [];
          await supabase.from('messages')
            .update({ deleted_for_me: [...current, userIdRef.current] })
            .eq('id', message.id);
          removeMessage(message.id);
        },
      },
      mine ? {
        text: 'Удалить у всех', style: 'destructive',
        onPress: async () => {
          await supabase.from('messages')
            .update({ deleted_for_all: true, content: '🗑 Сообщение удалено' })
            .eq('id', message.id);
          removeMessage(message.id);
        },
      } : null,
    ].filter(Boolean));
  };

  const reportMessage = (message) => {
    if (!message) return;
    navigation.navigate('Report', {
      reportedUserId: message.sender_id,
      chatId,
      messageId: message.id,
      messageContent: message.content,
      userName: isGroup ? (senderNames[message.sender_id] || 'Участник группы') : userName,
    });
  };

  function clearChatHistory() {
    Alert.alert('Очистить историю?', 'Все сообщения исчезнут только у тебя', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Очистить', style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('clear_chat_for_me', { cid: chatId });
          if (error) {
            Alert.alert('Ошибка', 'Не удалось очистить историю');
          } else {
            setMessages((prev) => prev.filter((m) => isLocalId(m.id)));
          }
        },
      },
    ]);
  }

  // ───────── Отображение ─────────
  const theme = getBackground(bgId);
  const listData = useMemo(() => [...messages].reverse(), [messages]);

  const getHeaderStatus = () => {
    if (partnerTyping) return 'печатает...';
    if (isGroup) return 'Групповой чат';
    if (!partnerId) return '';
    if (partnerOnline) return 'в сети';
    if (!partner) return '';
    if (partner.online_visible === false || partner.last_seen_visibility === 'nobody') {
      return 'был(а) недавно';
    }
    const ls = formatLastSeen(partner.last_seen);
    return `был(а) ${ls.charAt(0).toLowerCase()}${ls.slice(1)}`;
  };

  const replyPreview = (content) => {
    if (!content) return '';
    if (content.startsWith('[IMAGE]')) return '📸 Фото';
    return content.length > 40 ? `${content.substring(0, 40)}...` : content;
  };

  const renderItem = useCallback(({ item, index }) => {
    const older = listData[index + 1];
    const showStamp =
      !older ||
      new Date(item.created_at).getTime() - new Date(older.created_at).getTime() > 5 * 60 * 1000;
    const mine = item.sender_id === userId;

    return (
      <MessageBubble
        message={item}
        isMe={mine}
        theme={theme}
        showStamp={showStamp}
        reactions={messageReactions[item.id]}
        myId={userId}
        senderName={isGroup && !mine ? senderNames[item.sender_id] : null}
        onLongPress={handleLongPress}
        onReact={toggleReaction}
        onRetry={retryMessage}
        onReply={handleReply}
      />
    );
  }, [listData, userId, theme, messageReactions, senderNames, isGroup]);

  const statusText = getHeaderStatus();
  const bottomPad = kbVisible ? 8 : Math.max(insets.bottom, 8) + 2;
  const hasText = newMessage.trim().length > 0;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />
      <ChatBackground id={bgId} url={bgUrl} />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        {/* Шапка */}
        <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
          <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={22} color="#fff" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.headerProfile}
            onPress={() => {
              if (partnerId) {
                navigation.navigate('UserProfile', { userId: partnerId });
              } else if (isGroup) {
                navigation.navigate('GroupInfo', {
                  chatId, groupName: userName, groupAvatar: route.params?.groupAvatar,
                });
              }
            }}
          >
            {route.params?.avatarUrl ? (
              <Image source={{ uri: route.params.avatarUrl }} style={styles.avatarImage} contentFit="cover" />
            ) : (
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {isGroup ? (route.params?.groupAvatar || '👥') : (userName?.[0]?.toUpperCase() || '?')}
                </Text>
              </View>
            )}
            {partnerOnline && <View style={styles.onlineDot} />}
            <View style={styles.headerInfo}>
              <Text style={styles.headerName} numberOfLines={1}>{userName}</Text>
              {statusText ? (
                <Text
                  style={[
                    styles.headerStatus,
                    (partnerOnline || partnerTyping) && { color: '#7CFFB2' },
                  ]}
                  numberOfLines={1}
                >
                  {statusText}
                </Text>
              ) : null}
            </View>
          </TouchableOpacity>

          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.headerBtn}
              onPress={() => navigation.navigate('Call', { userName, chatId, isVideo: true })}
            >
              <Ionicons name="videocam" size={18} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.headerBtn}
              onPress={() => navigation.navigate('ChatBackground', {
                chatId, currentBackground: bgId, currentUrl: bgUrl,
              })}
            >
              <Ionicons name="color-palette-outline" size={18} color="#fff" />
            </TouchableOpacity>
            {isGroup && (
              <TouchableOpacity
                style={styles.headerBtn}
                onPress={() => navigation.navigate('GroupInfo', {
                  chatId, groupName: userName, groupAvatar: route.params?.groupAvatar,
                })}
              >
                <Ionicons name="information-circle-outline" size={20} color="#fff" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Быстрые фразы */}
        {showSuggestions && (
          <View style={styles.panel}>
            <View style={styles.suggestionsHeader}>
              <View style={styles.suggestionsTitleRow}>
                <Ionicons name="bulb" size={13} color="#A29BFE" />
                <Text style={styles.suggestionsTitle}>Быстрые фразы</Text>
              </View>
              <TouchableOpacity onPress={() => setShowSuggestions(false)}>
                <Ionicons name="close" size={16} color="#aaa" />
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {suggestions.map((s) => (
                <TouchableOpacity key={s} style={styles.suggestionCard} onPress={() => sendMessage(s)}>
                  <Text style={styles.suggestionText}>{s}</Text>
                  <Text style={styles.suggestionSend}>Отправить →</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={styles.refreshCard}
                onPress={() =>
                  setSuggestions([...PHRASES].sort(() => 0.5 - Math.random()).slice(0, 3))
                }
              >
                <Ionicons name="refresh" size={18} color="#A29BFE" />
              </TouchableOpacity>
            </ScrollView>
          </View>
        )}

        {/* Сообщения */}
        <View style={styles.flex}>
          <FlatList
            ref={flatListRef}
            data={listData}
            renderItem={renderItem}
            keyExtractor={messageKey}
            inverted
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
            onEndReached={loadOlder}
            onEndReachedThreshold={0.4}
            initialNumToRender={18}
            maxToRenderPerBatch={12}
            windowSize={9}
            contentContainerStyle={styles.listContent}
            ListFooterComponent={
              loadingOlder ? <ActivityIndicator style={{ margin: 16 }} color="#fff" /> : null
            }
          />

          {loading && (
            <View style={styles.centerOverlay} pointerEvents="none">
              <ActivityIndicator size="large" color="#fff" />
            </View>
          )}

          {!loading && loadError && (
            <View style={styles.centerOverlay}>
              <Text style={styles.errorTitle}>Не удалось загрузить сообщения</Text>
              <Text style={styles.errorText}>{loadError}</Text>
              <TouchableOpacity
                style={styles.retryBtn}
                onPress={() => { setLoading(true); fetchMessages(); }}
              >
                <Text style={styles.retryText}>Повторить</Text>
              </TouchableOpacity>
            </View>
          )}

          {!loading && !loadError && messages.length === 0 && (
            <View style={styles.centerOverlay} pointerEvents="none">
              <Text style={styles.emptyEmoji}>👋</Text>
              <Text style={styles.emptyText}>Начни разговор!</Text>
            </View>
          )}
        </View>

        {/* Печатает */}
        {partnerTyping && (
          <View style={styles.typingRow}>
            <View style={styles.typingBubble}>
              <Text style={styles.typingDots}>● ● ●</Text>
              <Text style={styles.typingText}>
                {isGroup ? 'Кто-то печатает' : `${userName} печатает`}
              </Text>
            </View>
          </View>
        )}

        {/* Баннеры */}
        {selfDestructSeconds ? (
          <View style={styles.banner}>
            <Ionicons name="timer-outline" size={14} color="#FF9F43" />
            <Text style={[styles.bannerText, { color: '#FF9F43' }]}>
              💣 Самоуничтожение: {SELF_DESTRUCT_OPTIONS.find((o) => o.seconds === selfDestructSeconds)?.label}
            </Text>
            <TouchableOpacity onPress={() => setSelfDestructSeconds(null)}>
              <Ionicons name="close" size={14} color="#FF9F43" />
            </TouchableOpacity>
          </View>
        ) : null}

        {editingMessage ? (
          <View style={styles.banner}>
            <Ionicons name="create-outline" size={16} color="#A29BFE" />
            <Text style={[styles.bannerText, { color: '#A29BFE' }]}>Редактирование</Text>
            <TouchableOpacity onPress={() => { setEditingMessage(null); setNewMessage(''); }}>
              <Ionicons name="close" size={18} color="#aaa" />
            </TouchableOpacity>
          </View>
        ) : null}

        {replyTo ? (
          <View style={styles.banner}>
            <Ionicons name="return-up-back" size={16} color="#A29BFE" />
            <View style={styles.flex}>
              <Text style={styles.replyLabel}>Ответ</Text>
              <Text style={styles.replyContent} numberOfLines={1}>
                {replyPreview(replyTo.content)}
              </Text>
            </View>
            <TouchableOpacity onPress={() => setReplyTo(null)}>
              <Ionicons name="close" size={20} color="#aaa" />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Ввод */}
        <View style={[styles.inputRow, { paddingBottom: bottomPad }]}>
          <TouchableOpacity
            style={styles.inputIconBtn}
            onPress={() => setShowSuggestions((v) => !v)}
          >
            <Ionicons
              name="bulb-outline" size={20}
              color={showSuggestions ? '#A29BFE' : '#bbb'}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.inputIconBtn}
            onPress={showMediaOptions}
            disabled={uploading}
          >
            <Ionicons name="add-circle-outline" size={23} color="#bbb" />
          </TouchableOpacity>

          <View style={styles.inputContainer}>
            <TextInput
              ref={inputRef}
              style={styles.input}
              placeholder="Сообщение..."
              placeholderTextColor="#999"
              value={newMessage}
              onChangeText={handleTyping}
              multiline
            />
          </View>

          <TouchableOpacity
            style={[
              styles.sendBtn,
              { backgroundColor: theme.bubbleMe },
              !hasText && styles.sendBtnDisabled,
            ]}
            onPress={() => sendMessage()}
            disabled={!hasText}
          >
            <Ionicons name={editingMessage ? 'checkmark' : 'send'} size={17} color="#fff" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* Реакции и действия */}
      <Modal visible={showActions} transparent animationType="fade">
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowActions(false)}
        >
          <View style={styles.actionsModal}>
            <View style={styles.reactionsGrid}>
              {QUICK_REACTIONS.map((emoji) => (
                <TouchableOpacity
                  key={emoji}
                  style={styles.reactionOption}
                  onPress={() => {
                    const m = selectedMessage;
                    setShowActions(false);
                    toggleReaction(m, emoji);
                  }}
                >
                  <Text style={styles.reactionOptionEmoji}>{emoji}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={styles.actionBtn}
                onPress={() => {
                  const m = selectedMessage;
                  setShowActions(false);
                  handleReply(m);
                }}
              >
                <Ionicons name="return-up-back" size={20} color="#6C63FF" />
                <Text style={styles.actionText}>Ответить</Text>
              </TouchableOpacity>

              {selectedMessage?.sender_id === userId &&
                !selectedMessage?.content?.startsWith('[IMAGE]') && (
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => {
                    const m = selectedMessage;
                    setShowActions(false);
                    startEdit(m);
                  }}
                >
                  <Ionicons name="create-outline" size={20} color="#FFC107" />
                  <Text style={styles.actionText}>Изменить</Text>
                </TouchableOpacity>
              )}

              {selectedMessage?.sender_id !== userId && (
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => {
                    const m = selectedMessage;
                    closeActionsThen(() => reportMessage(m));
                  }}
                >
                  <Ionicons name="flag-outline" size={20} color="#FF9F43" />
                  <Text style={styles.actionText}>Жалоба</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.actionBtn}
                onPress={() => {
                  const m = selectedMessage;
                  closeActionsThen(() => deleteMessage(m));
                }}
              >
                <Ionicons name="trash-outline" size={20} color="#FF4444" />
                <Text style={[styles.actionText, { color: '#FF4444' }]}>Удалить</Text>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Самоуничтожение */}
      <Modal visible={showSelfDestruct} transparent animationType="slide">
        <TouchableOpacity
          style={[styles.modalOverlay, { justifyContent: 'flex-end' }]}
          activeOpacity={1}
          onPress={() => setShowSelfDestruct(false)}
        >
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>💣 Самоуничтожение</Text>
            <Text style={styles.sheetDesc}>
              Сообщение исчезнет у обоих через выбранное время после отправки
            </Text>
            {SELF_DESTRUCT_OPTIONS.map((option) => {
              const active = selfDestructSeconds === option.seconds;
              return (
                <TouchableOpacity
                  key={String(option.seconds)}
                  style={[styles.sheetOption, active && styles.sheetOptionActive]}
                  onPress={() => {
                    setSelfDestructSeconds(option.seconds);
                    setShowSelfDestruct(false);
                  }}
                >
                  <Text style={[styles.sheetOptionText, active && styles.sheetOptionTextActive]}>
                    {option.label}
                  </Text>
                  {active && <Ionicons name="checkmark-circle" size={20} color="#6C63FF" />}
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, paddingBottom: 10, gap: 10,
    backgroundColor: GLASS,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  backBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center', justifyContent: 'center',
  },
  headerProfile: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#6C63FF', alignItems: 'center', justifyContent: 'center',
  },
  avatarImage: { width: 40, height: 40, borderRadius: 20 },
  avatarText: { fontSize: 17, fontWeight: 'bold', color: '#fff' },
  onlineDot: {
    position: 'absolute', left: 30, top: 28,
    width: 11, height: 11, borderRadius: 6,
    backgroundColor: '#4CAF50', borderWidth: 2, borderColor: '#0D0D1A',
  },
  headerInfo: { flex: 1 },
  headerName: { fontSize: 15, fontWeight: '700', color: '#fff' },
  headerStatus: { fontSize: 11, color: '#bbb', marginTop: 1 },
  headerActions: { flexDirection: 'row', gap: 6 },
  headerBtn: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center', justifyContent: 'center',
  },
  panel: {
    backgroundColor: GLASS, paddingVertical: 8,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  suggestionsHeader: {
    flexDirection: 'row', justifyContent: 'space-between',
    alignItems: 'center', paddingHorizontal: 16, marginBottom: 8,
  },
  suggestionsTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  suggestionsTitle: { color: '#A29BFE', fontSize: 12, fontWeight: '700' },
  suggestionCard: {
    backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 12,
    padding: 10, marginLeft: 12, maxWidth: 170,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  suggestionText: { color: '#fff', fontSize: 12, marginBottom: 4 },
  suggestionSend: { color: '#A29BFE', fontSize: 10, fontWeight: '700' },
  refreshCard: {
    backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 12,
    padding: 10, marginHorizontal: 12,
    alignItems: 'center', justifyContent: 'center', width: 44,
  },
  listContent: { paddingVertical: 10 },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center', padding: 30,
  },
  emptyEmoji: { fontSize: 48, marginBottom: 10 },
  emptyText: { color: 'rgba(255,255,255,0.6)', fontSize: 15 },
  errorTitle: { color: '#fff', fontSize: 16, fontWeight: '700', marginBottom: 6 },
  errorText: { color: '#ccc', fontSize: 12, textAlign: 'center', marginBottom: 14 },
  retryBtn: {
    backgroundColor: '#6C63FF', borderRadius: 12,
    paddingHorizontal: 20, paddingVertical: 10,
  },
  retryText: { color: '#fff', fontWeight: '700' },
  typingRow: { paddingHorizontal: 14, paddingVertical: 6 },
  typingBubble: {
    flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start',
    backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 7,
  },
  typingDots: { color: '#A29BFE', fontSize: 10, letterSpacing: 2 },
  typingText: { color: '#ddd', fontSize: 12 },
  banner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 16, paddingVertical: 8, backgroundColor: GLASS,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)',
  },
  bannerText: { flex: 1, fontSize: 13, fontWeight: '600' },
  replyLabel: { color: '#A29BFE', fontSize: 11, fontWeight: '700' },
  replyContent: { color: '#ccc', fontSize: 12, marginTop: 2 },
  inputRow: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 6,
    paddingHorizontal: 10, paddingTop: 8, backgroundColor: GLASS,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)',
  },
  inputIconBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  inputContainer: {
    flex: 1, backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 22, paddingHorizontal: 14, paddingVertical: 9,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)',
  },
  input: { color: '#fff', fontSize: 15, maxHeight: 100 },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.3 },
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center', alignItems: 'center',
  },
  actionsModal: {
    backgroundColor: '#111120', borderRadius: 20, padding: 18, width: '88%',
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  reactionsGrid: {
    flexDirection: 'row', justifyContent: 'space-around', marginBottom: 16,
  },
  reactionOption: {
    width: 46, height: 46, borderRadius: 23,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  reactionOptionEmoji: { fontSize: 25 },
  actionsRow: {
    flexDirection: 'row', justifyContent: 'space-around',
    paddingTop: 14, borderTopWidth: 1, borderTopColor: '#1A1A2E',
  },
  actionBtn: { alignItems: 'center', gap: 4, minWidth: 64 },
  actionText: { color: '#fff', fontSize: 11 },
  sheet: {
    backgroundColor: '#111120', borderTopLeftRadius: 24,
    borderTopRightRadius: 24, padding: 24, width: '100%',
  },
  sheetTitle: {
    fontSize: 18, fontWeight: 'bold', color: '#fff',
    textAlign: 'center', marginBottom: 8,
  },
  sheetDesc: { fontSize: 13, color: '#777', textAlign: 'center', marginBottom: 18 },
  sheetOption: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: '#0D0D1A', borderRadius: 12, padding: 14,
    marginBottom: 8, borderWidth: 1, borderColor: '#1A1A2E',
  },
  sheetOptionActive: { borderColor: '#6C63FF', backgroundColor: '#1A1A3E' },
  sheetOptionText: { fontSize: 15, color: '#888' },
  sheetOptionTextActive: { color: '#6C63FF', fontWeight: '600' },
});
