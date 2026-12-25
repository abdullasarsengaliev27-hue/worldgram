import { supabase } from './supabase';

// Сохраняем поля своего профиля без upsert:
// сначала обычное обновление, и только если строки нет, создаём её.
export async function updateMyProfile(patch) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return { error: { message: 'Нужно войти в аккаунт' } };

  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', uid)
    .select('id');

  if (error) return { error };
  if (data && data.length > 0) return { error: null };

  const { error: insertError } = await supabase
    .from('profiles')
    .insert({ id: uid, ...patch });
  return { error: insertError || null };
}
