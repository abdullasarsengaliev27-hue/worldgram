import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { supabase } from './supabase';
import { freshChannel } from './realtime';

const HEARTBEAT_MS = 45000;

let channel = null;
let appStateSub = null;
let heartbeat = null;
let currentUserId = null;
let onlineIds = new Set();
const listeners = new Set();

const notify = () => {
  listeners.forEach((fn) => fn(onlineIds));
};

export const getOnlineIds = () => onlineIds;

export const subscribeOnline = (fn) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

// Хук: множество id людей, которые сейчас в сети
export function useOnlineIds() {
  const [ids, setIds] = useState(onlineIds);
  useEffect(() => {
    setIds(onlineIds);
    return subscribeOnline(setIds);
  }, []);
  return ids;
}

export async function setOnline(userId) {
  if (!userId) return;
  try {
    await supabase.from('profiles').update({
      is_online: true,
      last_seen: new Date().toISOString(),
    }).eq('id', userId);
  } catch (e) { }
}

export async function setOffline(userId) {
  if (!userId) return;
  try {
    await supabase.from('profiles').update({
      is_online: false,
      last_seen: new Date().toISOString(),
    }).eq('id', userId);
  } catch (e) { }
}

function closeChannel() {
  if (channel) {
    try { supabase.removeChannel(channel); } catch (e) { }
    channel = null;
  }
  if (onlineIds.size > 0) {
    onlineIds = new Set();
    notify();
  }
}

async function openChannel(userId) {
  closeChannel();

  // Если человек скрыл статус «в сети», он не объявляет себя онлайн
  let visible = true;
  try {
    const { data } = await supabase
      .from('profiles')
      .select('online_visible')
      .eq('id', userId)
      .maybeSingle();
    visible = data?.online_visible !== false;
  } catch (e) { }

  if (currentUserId !== userId) return;

  const ch = freshChannel('worldgram-online', { presence: { key: userId } });
  ch.on('presence', { event: 'sync' }, () => {
    onlineIds = new Set(Object.keys(ch.presenceState()));
    notify();
  });
  ch.subscribe(async (status) => {
    if (status === 'SUBSCRIBED' && visible) {
      try {
        await ch.track({ user_id: userId, at: new Date().toISOString() });
      } catch (e) { }
    }
  });
  channel = ch;
}

function teardown() {
  if (heartbeat) {
    clearInterval(heartbeat);
    heartbeat = null;
  }
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
  closeChannel();
}

export function startPresence(userId) {
  if (!userId) return;
  if (currentUserId === userId && channel) return;

  teardown();
  currentUserId = userId;

  openChannel(userId);
  setOnline(userId);
  heartbeat = setInterval(() => setOnline(userId), HEARTBEAT_MS);

  appStateSub = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      if (!channel) openChannel(userId);
      setOnline(userId);
      if (!heartbeat) {
        heartbeat = setInterval(() => setOnline(userId), HEARTBEAT_MS);
      }
    } else if (state === 'background') {
      setOffline(userId);
      closeChannel();
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
    }
  });
}

export async function stopPresence(userId) {
  teardown();
  currentUserId = null;
  if (userId) await setOffline(userId);
}

export function formatLastSeen(lastSeen) {
  if (!lastSeen) return 'Давно';
  const diff = Date.now() - new Date(lastSeen).getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return 'Только что';
  if (mins < 60) return `${mins} мин назад`;
  if (hours < 24) return `${hours} ч назад`;
  return `${days} дн назад`;
}
