import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from './supabase';

export const makeClientId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// Вставка сообщения. Если такое уже сохранилось (потерялся ответ сети),
// вместо дубликата возвращаем уже существующее.
export async function insertMessage(payload) {
  const { data, error } = await supabase
    .from('messages')
    .insert(payload)
    .select()
    .single();
  if (!error) return { data, error: null };

  if (error.code === '23505' && payload.client_id) {
    const { data: existing } = await supabase
      .from('messages')
      .select('*')
      .eq('sender_id', payload.sender_id)
      .eq('client_id', payload.client_id)
      .maybeSingle();
    if (existing) return { data: existing, error: null };
  }
  return { data: null, error };
}

// Ошибка базы (права, схема) повторять бессмысленно. Обрыв сети повторяем.
export const isPermanentError = (error) => !!error?.code;

export async function uploadChatImage(uri, userId) {
  const ext = (uri.split('.').pop() || 'jpg').toLowerCase().split('?')[0];
  const fileName = `${userId}_${Date.now()}.${ext}`;
  const contentType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
  const { decode } = require('base64-arraybuffer');

  const { error } = await supabase.storage
    .from('chat-media')
    .upload(fileName, decode(base64), { contentType, upsert: true });
  if (error) throw error;

  const { data } = supabase.storage.from('chat-media').getPublicUrl(fileName);
  return data.publicUrl;
}
