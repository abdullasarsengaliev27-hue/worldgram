import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator,
  Alert, Switch, StatusBar, Linking
} from 'react-native';
import MapView, { Marker, Circle } from 'react-native-maps';
import * as Location from 'expo-location';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { getOrCreatePrivateChat } from '../lib/chats';

const PALETTE = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#A29BFE', '#FFC107'];
const WORLD = { latitude: 25, longitude: 20, latitudeDelta: 100, longitudeDelta: 100 };
const FRIENDS_REFRESH_MS = 30000;
const SAVE_EVERY_MS = 30000;

const colorFor = (key) => {
  const s = String(key || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

const nameOf = (p) =>
  p?.full_name || (p?.custom_username ? `@${p.custom_username}` : 'Пользователь');

const distanceText = (lat1, lon1, lat2, lon2) => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) ** 2;
  const d = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return d < 1 ? `${Math.round(d * 1000)} м` : `${d.toFixed(1)} км`;
};

const timeAgo = (iso) => {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'только что';
  if (mins < 60) return `${mins} мин назад`;
  return `${Math.floor(mins / 60)} ч назад`;
};

export default function FriendsMapScreen({ navigation }) {
  const insets = useSafeAreaInsets();

  const [myLoc, setMyLoc] = useState(null);
  const [sharing, setSharing] = useState(false);
  const [hasPermission, setHasPermission] = useState(false);
  const [friends, setFriends] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [error, setError] = useState(null);

  const mapRef = useRef(null);
  const myIdRef = useRef(null);
  const watchRef = useRef(null);
  const watchStartingRef = useRef(false);
  const lastSaveRef = useRef(0);
  const friendsTimer = useRef(null);
  const centeredRef = useRef(false);

  const centerOn = (c, delta = 0.05) => {
    mapRef.current?.animateToRegion(
      { latitude: c.latitude, longitude: c.longitude, latitudeDelta: delta, longitudeDelta: delta },
      800
    );
  };

  const saveLocation = async (c, force) => {
    const now = Date.now();
    if (!force && now - lastSaveRef.current < SAVE_EVERY_MS) return null;
    lastSaveRef.current = now;
    const { error: err } = await supabase.from('user_locations').upsert(
      {
        user_id: myIdRef.current,
        latitude: c.latitude,
        longitude: c.longitude,
        sharing: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );
    return err || null;
  };

  const startWatching = async () => {
    if (watchRef.current || watchStartingRef.current) return;
    watchStartingRef.current = true;
    try {
      watchRef.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, timeInterval: 15000, distanceInterval: 50 },
        (loc) => {
          const c = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
          setMyLoc(c);
          saveLocation(c, false);
        }
      );
    } catch (e) { }
    watchStartingRef.current = false;
  };

  const stopWatching = () => {
    try { watchRef.current?.remove?.(); } catch (e) { }
    watchRef.current = null;
  };

  const loadMine = async () => {
    const { data } = await supabase
      .from('user_locations')
      .select('latitude, longitude, sharing')
      .eq('user_id', myIdRef.current)
      .maybeSingle();
    const on = !!data?.sharing;
    setSharing(on);
    if (on && data?.latitude != null) {
      setMyLoc({ latitude: data.latitude, longitude: data.longitude });
    }
    return on;
  };

  const loadFriends = async () => {
    const { data, error: err } = await supabase
      .from('user_locations')
      .select('user_id, latitude, longitude, updated_at, profiles(full_name, custom_username, avatar_url, avatar_color)')
      .eq('sharing', true)
      .neq('user_id', myIdRef.current);

    if (err) {
      setError(err.message || 'Не удалось загрузить карту');
      return;
    }
    setError(null);
    const rows = (data || []).filter((r) => r.latitude != null && r.longitude != null);
    setFriends(rows);
    setSelectedId((cur) => (cur && rows.some((r) => r.user_id === cur) ? cur : null));
  };

  const onFocus = async () => {
    if (!myIdRef.current) return;
    clearInterval(friendsTimer.current);

    const isSharing = await loadMine();
    await loadFriends();

    const perm = await Location.getForegroundPermissionsAsync();
    setHasPermission(!!perm.granted);
    if (perm.granted) {
      if (!centeredRef.current) {
        try {
          const last = await Location.getLastKnownPositionAsync();
          if (last) {
            centeredRef.current = true;
            centerOn({ latitude: last.coords.latitude, longitude: last.coords.longitude }, 0.1);
          }
        } catch (e) { }
      }
      if (isSharing) startWatching();
    }

    friendsTimer.current = setInterval(loadFriends, FRIENDS_REFRESH_MS);
  };

  const onBlur = () => {
    clearInterval(friendsTimer.current);
    stopWatching();
  };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled || !session?.user) {
        setLoading(false);
        return;
      }
      myIdRef.current = session.user.id;
      await onFocus();
      if (!cancelled) setLoading(false);
    })();

    const unsubFocus = navigation.addListener('focus', onFocus);
    const unsubBlur = navigation.addListener('blur', onBlur);

    return () => {
      cancelled = true;
      unsubFocus();
      unsubBlur();
      onBlur();
    };
  }, []);

  const toggleSharing = async (value) => {
    if (busy || !myIdRef.current) return;
    setBusy(true);
    try {
      if (value) {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== 'granted') {
          Alert.alert(
            'Нет доступа к геолокации',
            'Разреши доступ в настройках телефона, чтобы делиться местоположением',
            [
              { text: 'Отмена', style: 'cancel' },
              { text: 'Открыть настройки', onPress: () => Linking.openSettings() },
            ]
          );
          return;
        }
        setHasPermission(true);

        const loc = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const c = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };

        const err = await saveLocation(c, true);
        if (err) {
          Alert.alert('Не удалось включить', err.message);
          return;
        }
        setMyLoc(c);
        setSharing(true);
        centerOn(c);
        startWatching();
        loadFriends();
      } else {
        stopWatching();
        const { error: err } = await supabase.from('user_locations').upsert(
          {
            user_id: myIdRef.current,
            latitude: null,
            longitude: null,
            sharing: false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' }
        );
        if (err) {
          Alert.alert('Не удалось выключить', err.message);
          startWatching();
          return;
        }
        setSharing(false);
        setMyLoc(null);
      }
    } catch (e) {
      Alert.alert('Ошибка', e?.message || 'Не удалось определить местоположение');
    } finally {
      setBusy(false);
    }
  };

  const selected = friends.find((f) => f.user_id === selectedId) || null;

  const openChat = async (friend) => {
    if (chatBusy) return;
    setChatBusy(true);
    try {
      const chatId = await getOrCreatePrivateChat(friend.user_id);
      navigation.navigate('Chat', {
        chatId,
        userName: nameOf(friend.profiles),
        userId: friend.user_id,
        avatarUrl: friend.profiles?.avatar_url || null,
      });
    } catch (e) {
      Alert.alert('Ошибка', 'Не удалось открыть чат');
    } finally {
      setChatBusy(false);
    }
  };

  const startCall = async (friend) => {
    if (chatBusy) return;
    setChatBusy(true);
    try {
      const chatId = await getOrCreatePrivateChat(friend.user_id);
      navigation.navigate('Call', {
        userName: nameOf(friend.profiles),
        chatId,
        isVideo: true,
      });
    } catch (e) {
      Alert.alert('Ошибка', 'Не удалось начать звонок');
    } finally {
      setChatBusy(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#6C63FF" />
        <Text style={styles.loadingText}>Загружаем карту...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.headerTitle}>Карта</Text>
        <View style={styles.countBadge}>
          <Ionicons name="people" size={13} color="#4CAF50" />
          <Text style={styles.countText}>{friends.length} на карте</Text>
        </View>
      </View>

      <View style={styles.mapWrap}>
        <MapView
          ref={mapRef}
          style={styles.map}
          initialRegion={myLoc
            ? { ...myLoc, latitudeDelta: 0.1, longitudeDelta: 0.1 }
            : WORLD}
          showsUserLocation={hasPermission}
          showsMyLocationButton={false}
          userInterfaceStyle="dark"
          onPress={() => setSelectedId(null)}
        >
          {sharing && myLoc ? (
            <Circle
              center={myLoc}
              radius={300}
              fillColor="rgba(108,99,255,0.12)"
              strokeColor="rgba(108,99,255,0.4)"
              strokeWidth={1}
            />
          ) : null}

          {friends.map((f) => (
            <Marker
              key={f.user_id}
              coordinate={{ latitude: f.latitude, longitude: f.longitude }}
              onPress={() => setSelectedId(f.user_id)}
              anchor={{ x: 0.5, y: 0.5 }}
              tracksViewChanges={false}
            >
              <View
                style={[
                  styles.pin,
                  { backgroundColor: f.profiles?.avatar_color || colorFor(f.user_id) },
                  selectedId === f.user_id && styles.pinSelected,
                ]}
              >
                <Text style={styles.pinText}>
                  {nameOf(f.profiles).replace('@', '')[0]?.toUpperCase() || '?'}
                </Text>
              </View>
            </Marker>
          ))}
        </MapView>

        {error ? (
          <View style={styles.errorBar}>
            <Text style={styles.errorText} numberOfLines={2}>{error}</Text>
            <TouchableOpacity onPress={loadFriends}>
              <Text style={styles.errorRetry}>Повторить</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {friends.length === 0 && !error ? (
          <View style={styles.hintCard}>
            <Text style={styles.hintText}>
              {sharing
                ? '👥 Пока никто из твоих собеседников не делится местоположением'
                : '📍 Включи «Делиться», чтобы тебя увидели собеседники'}
            </Text>
          </View>
        ) : null}

        {sharing && myLoc ? (
          <TouchableOpacity
            style={styles.locateBtn}
            onPress={() => centerOn(myLoc)}
          >
            <Ionicons name="locate" size={22} color="#6C63FF" />
          </TouchableOpacity>
        ) : null}

        {selected ? (
          <View style={styles.card}>
            <TouchableOpacity style={styles.cardClose} onPress={() => setSelectedId(null)}>
              <Ionicons name="close" size={18} color="#777" />
            </TouchableOpacity>

            <View style={styles.cardTop}>
              {selected.profiles?.avatar_url ? (
                <Image
                  source={{ uri: selected.profiles.avatar_url }}
                  style={styles.cardAvatar}
                  contentFit="cover"
                />
              ) : (
                <View
                  style={[
                    styles.cardAvatar,
                    styles.cardAvatarFallback,
                    { backgroundColor: selected.profiles?.avatar_color || colorFor(selected.user_id) },
                  ]}
                >
                  <Text style={styles.cardAvatarLetter}>
                    {nameOf(selected.profiles).replace('@', '')[0]?.toUpperCase() || '?'}
                  </Text>
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.cardName} numberOfLines={1}>
                  {nameOf(selected.profiles)}
                </Text>
                {myLoc ? (
                  <Text style={styles.cardLine}>
                    📍 {distanceText(
                      myLoc.latitude, myLoc.longitude,
                      selected.latitude, selected.longitude
                    )} от тебя
                  </Text>
                ) : null}
                <Text style={styles.cardLine}>🕐 Обновлено {timeAgo(selected.updated_at)}</Text>
              </View>
            </View>

            <View style={styles.cardActions}>
              <TouchableOpacity
                style={[styles.cardBtn, chatBusy && { opacity: 0.6 }]}
                onPress={() => openChat(selected)}
                disabled={chatBusy}
              >
                <Ionicons name="chatbubble" size={18} color="#fff" />
                <Text style={styles.cardBtnText}>Написать</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.cardBtn, styles.cardBtnAlt, chatBusy && { opacity: 0.6 }]}
                onPress={() => startCall(selected)}
                disabled={chatBusy}
              >
                <Ionicons name="videocam" size={18} color="#8F88FF" />
                <Text style={[styles.cardBtnText, { color: '#8F88FF' }]}>Позвонить</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </View>

      <View style={[styles.shareBar, { paddingBottom: 14 }]}>
        <Ionicons
          name={sharing ? 'location' : 'location-outline'}
          size={22}
          color={sharing ? '#4CAF50' : '#666'}
        />
        <View style={{ flex: 1 }}>
          <Text style={styles.shareTitle}>
            {sharing ? 'Ты делишься местоположением' : 'Местоположение скрыто'}
          </Text>
          <Text style={styles.shareSub}>
            {sharing
              ? 'Видят только те, с кем у тебя есть чат. Обновляется, пока приложение открыто'
              : 'Никто не видит, где ты'}
          </Text>
        </View>
        {busy ? (
          <ActivityIndicator color="#4CAF50" />
        ) : (
          <Switch
            value={sharing}
            onValueChange={toggleSharing}
            trackColor={{ false: '#1A1A2E', true: '#4CAF50' }}
            thumbColor="#fff"
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  loading: {
    flex: 1, backgroundColor: '#07070F', alignItems: 'center', justifyContent: 'center',
  },
  loadingText: { color: '#888', marginTop: 12 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 12,
    backgroundColor: '#07070F', borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  headerTitle: { fontSize: 26, fontWeight: '800', color: '#fff' },
  countBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(76,175,80,0.12)', borderRadius: 14,
    paddingHorizontal: 11, paddingVertical: 6,
    borderWidth: 1, borderColor: 'rgba(76,175,80,0.3)',
  },
  countText: { color: '#4CAF50', fontSize: 12, fontWeight: '700' },
  mapWrap: { flex: 1 },
  map: { flex: 1 },
  pin: {
    width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center',
    borderWidth: 3, borderColor: '#fff',
  },
  pinSelected: { width: 50, height: 50, borderRadius: 25, borderColor: '#6C63FF' },
  pinText: { color: '#fff', fontSize: 18, fontWeight: '800' },
  errorBar: {
    position: 'absolute', top: 12, left: 16, right: 16,
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: 'rgba(26,10,10,0.95)', borderRadius: 14, padding: 12,
    borderWidth: 1, borderColor: '#3A1A1A',
  },
  errorText: { flex: 1, color: '#FF8A8A', fontSize: 12 },
  errorRetry: { color: '#fff', fontSize: 13, fontWeight: '700' },
  hintCard: {
    position: 'absolute', top: 14, alignSelf: 'center', maxWidth: '90%',
    backgroundColor: 'rgba(17,17,32,0.94)', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 10,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  hintText: { color: '#aaa', fontSize: 13, textAlign: 'center' },
  locateBtn: {
    position: 'absolute', right: 16, bottom: 16,
    width: 46, height: 46, borderRadius: 23, backgroundColor: '#111120',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  card: {
    position: 'absolute', left: 16, right: 16, bottom: 16,
    backgroundColor: '#111120', borderRadius: 22, padding: 16,
    borderWidth: 1, borderColor: '#1A1A2E',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35, shadowRadius: 10, elevation: 10,
  },
  cardClose: { position: 'absolute', top: 12, right: 12, zIndex: 2, padding: 4 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  cardAvatar: { width: 54, height: 54, borderRadius: 27 },
  cardAvatarFallback: { alignItems: 'center', justifyContent: 'center' },
  cardAvatarLetter: { color: '#fff', fontSize: 22, fontWeight: '800' },
  cardName: { color: '#fff', fontSize: 17, fontWeight: '800', marginBottom: 3, paddingRight: 24 },
  cardLine: { color: '#888', fontSize: 12, marginTop: 1 },
  cardActions: { flexDirection: 'row', gap: 10 },
  cardBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, backgroundColor: '#6C63FF', borderRadius: 14, paddingVertical: 13,
  },
  cardBtnAlt: {
    backgroundColor: 'rgba(108,99,255,0.12)',
    borderWidth: 1, borderColor: 'rgba(108,99,255,0.35)',
  },
  cardBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  shareBar: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingTop: 14, backgroundColor: '#111120',
    borderTopWidth: 1, borderTopColor: '#1A1A2E',
  },
  shareTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  shareSub: { color: '#666', fontSize: 11, marginTop: 2, lineHeight: 15 },
});
