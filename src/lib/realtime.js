import { supabase } from './supabase';

// Возвращает свежий канал: старый с тем же именем удаляется.
// Без этого Supabase отдаёт уже подписанный канал, и .on() падает с ошибкой.
export function freshChannel(name, config) {
  const topic = `realtime:${name}`;
  supabase
    .getChannels()
    .filter((c) => c.topic === topic)
    .forEach((c) => supabase.removeChannel(c));
  return config ? supabase.channel(name, { config }) : supabase.channel(name);
}
