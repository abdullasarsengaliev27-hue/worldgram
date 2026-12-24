import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';

const PROJECT_ID = 'c998e22e-a15e-4367-81ac-f4258af82aad';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

let currentToken = null;

// Получаем разрешение, токен и отдаём его в закрытую таблицу через функцию базы
export async function registerForPushNotifications() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return null;

    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;

    const token = await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID });
    if (!token?.data) return null;

    const { error } = await supabase.rpc('register_push_token', {
      tok: token.data,
      plat: Platform.OS,
    });
    if (error) {
      console.log('Push token register error:', error.message);
      return null;
    }

    currentToken = token.data;
    return token.data;
  } catch (error) {
    console.log('Push token error:', error?.message);
    return null;
  }
}

// Вызывать ДО выхода из аккаунта, чтобы телефон перестал получать чужие уведомления
export async function unregisterPushToken() {
  try {
    let tok = currentToken;
    if (!tok) {
      const t = await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID });
      tok = t?.data || null;
    }
    if (tok) {
      await supabase.rpc('unregister_push_token', { tok });
    }
    currentToken = null;
  } catch (error) {
    console.log('Push token unregister error:', error?.message);
  }
}

export async function showLocalNotification(title, body, data = {}) {
  await Notifications.scheduleNotificationAsync({
    content: { title, body, data, sound: true },
    trigger: null,
  });
}

export async function notifyNewMessage(senderName, message) {
  const preview = message.startsWith('[IMAGE]')
    ? '📸 Фото'
    : message.length > 50
      ? `${message.substring(0, 50)}...`
      : message;

  await showLocalNotification(`💬 ${senderName}`, preview, { type: 'message', senderName });
}

export async function notifyIncomingCall(callerName) {
  await showLocalNotification(
    '📹 Входящий звонок',
    `${callerName} звонит тебе...`,
    { type: 'call', callerName }
  );
}

export async function notifyAchievement(title, points) {
  await showLocalNotification(
    '🏆 Новое достижение!',
    `${title} — +${points} очков`,
    { type: 'achievement' }
  );
}

// Раньше телефон сам рассылал уведомления по чужим токенам.
// Теперь это делает база при каждом новом сообщении, а эта функция оставлена
// пустой, чтобы старый код, который её вызывает, не сломался.
export async function sendPushToUser() {
  return;
}
