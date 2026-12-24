import React, { useState, useEffect, useMemo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList,
  ScrollView, ActivityIndicator, Alert, KeyboardAvoidingView, Platform
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';

const GROUP_AVATARS = ['👥', '🎮', '💼', '🎵', '🏀', '✈️', '🍕', '📚', '💪', '🎯', '🎬', '🌍'];
const PALETTE = ['#6C63FF', '#FF6B6B', '#00D2D3', '#FF9F43', '#4CAF50', '#A29BFE', '#FFC107'];
const MAX_MEMBERS = 49;

const nameOf = (u) => u.full_name || (u.custom_username ? `@${u.custom_username}` : 'Пользователь');

const colorFor = (u) => {
  if (u.avatar_color) return u.avatar_color;
  let h = 0;
  for (let i = 0; i < u.id.length; i++) h = (h * 31 + u.id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

function Avatar({ user, size = 46 }) {
  const style = { width: size, height: size, borderRadius: size / 2 };
  if (user.avatar_url) {
    return <Image source={{ uri: user.avatar_url }} style={style} contentFit="cover" />;
  }
  return (
    <View style={[style, styles.avatarFallback, { backgroundColor: colorFor(user) }]}>
      <Text style={[styles.avatarLetter, { fontSize: size * 0.42 }]}>
        {nameOf(user).replace('@', '')[0]?.toUpperCase() || '?'}
      </Text>
    </View>
  );
}

export default function CreateGroupScreen({ navigation }) {
  const insets = useSafeAreaInsets();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [selected, setSelected] = useState([]);
  const [search, setSearch] = useState('');
  const [step, setStep] = useState(1);
  const [groupName, setGroupName] = useState('');
  const [groupAvatar, setGroupAvatar] = useState('👥');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    loadUsers();
  }, []);

  const loadUsers = async () => {
    setLoading(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, custom_username, avatar_url, avatar_color')
      .neq('id', user.id)
      .eq('is_test_account', false)
      .order('full_name', { ascending: true })
      .limit(300);

    if (error) {
      setLoadError(error.message || 'Не удалось загрузить людей');
    } else {
      setLoadError(null);
      setUsers(data || []);
    }
    setLoading(false);
  };

  const selectedIds = useMemo(() => new Set(selected.map((s) => s.id)), [selected]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@/, '');
    if (!q) return users;
    return users.filter((u) =>
      (u.full_name || '').toLowerCase().includes(q) ||
      (u.custom_username || '').toLowerCase().includes(q)
    );
  }, [users, search]);

  const toggleUser = (u) => {
    if (selectedIds.has(u.id)) {
      setSelected((prev) => prev.filter((s) => s.id !== u.id));
    } else {
      if (selected.length >= MAX_MEMBERS) {
        Alert.alert('Предел группы', `В группе может быть не больше ${MAX_MEMBERS + 1} человек`);
        return;
      }
      setSelected((prev) => [...prev, u]);
    }
  };

  const createGroup = async () => {
    const title = groupName.trim();
    if (title.length < 2) {
      Alert.alert('Название', 'Введи название группы (минимум 2 символа)');
      return;
    }
    if (selected.length < 1) {
      Alert.alert('Участники', 'Выбери хотя бы одного участника');
      return;
    }

    setCreating(true);
    try {
      // Создатель попадает в группу автоматически как администратор
      const { data: chat, error } = await supabase
        .from('chats')
        .insert({ is_group: true, group_name: title, group_avatar: groupAvatar })
        .select()
        .single();
      if (error || !chat) throw error || new Error('Группа не создалась');

      const { error: memberError } = await supabase
        .from('chat_members')
        .insert(selected.map((s) => ({ chat_id: chat.id, user_id: s.id })));

      if (memberError) {
        // Не оставляем пустую группу
        await supabase.from('chats').delete().eq('id', chat.id);
        throw memberError;
      }

      navigation.replace('Chat', {
        chatId: chat.id,
        userName: title,
        isGroup: true,
        groupAvatar,
      });
    } catch (e) {
      Alert.alert(
        'Не удалось создать группу',
        e?.message || 'Проверь интернет и попробуй ещё раз'
      );
    } finally {
      setCreating(false);
    }
  };

  const goBack = () => {
    if (step === 2) setStep(1);
    else navigation.goBack();
  };

  const renderUser = ({ item }) => {
    const isSelected = selectedIds.has(item.id);
    return (
      <TouchableOpacity
        style={[styles.userRow, isSelected && styles.userRowSelected]}
        onPress={() => toggleUser(item)}
        activeOpacity={0.7}
      >
        <Avatar user={item} />
        <View style={styles.userInfo}>
          <Text style={styles.userName} numberOfLines={1}>{nameOf(item)}</Text>
          {item.custom_username && item.full_name ? (
            <Text style={styles.userSub}>@{item.custom_username}</Text>
          ) : null}
        </View>
        <View style={[styles.checkbox, isSelected && styles.checkboxOn]}>
          {isSelected && <Ionicons name="checkmark" size={16} color="#fff" />}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={goBack}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>
            {step === 1 ? 'Участники' : 'Новая группа'}
          </Text>
          <Text style={styles.headerSub}>
            {step === 1
              ? `Выбрано: ${selected.length}`
              : `${selected.length + 1} участников с тобой`}
          </Text>
        </View>
        {step === 1 && (
          <TouchableOpacity
            style={[styles.nextBtn, selected.length === 0 && { opacity: 0.35 }]}
            onPress={() => setStep(2)}
            disabled={selected.length === 0}
          >
            <Text style={styles.nextText}>Далее</Text>
            <Ionicons name="arrow-forward" size={16} color="#fff" />
          </TouchableOpacity>
        )}
      </View>

      {step === 1 ? (
        <>
          {/* Поиск */}
          <View style={styles.searchBox}>
            <Ionicons name="search" size={16} color="#666" />
            <TextInput
              style={styles.searchInput}
              placeholder="Поиск по имени или @username"
              placeholderTextColor="#666"
              value={search}
              onChangeText={setSearch}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch('')}>
                <Ionicons name="close-circle" size={16} color="#666" />
              </TouchableOpacity>
            )}
          </View>

          {/* Выбранные */}
          {selected.length > 0 && (
            <View style={styles.chipsWrap}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {selected.map((u) => (
                  <TouchableOpacity
                    key={u.id}
                    style={styles.chip}
                    onPress={() => toggleUser(u)}
                  >
                    <Avatar user={u} size={44} />
                    <View style={styles.chipRemove}>
                      <Ionicons name="close" size={10} color="#fff" />
                    </View>
                    <Text style={styles.chipName} numberOfLines={1}>
                      {nameOf(u).replace('@', '').split(' ')[0]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color="#6C63FF" />
            </View>
          ) : loadError ? (
            <View style={styles.center}>
              <Text style={styles.errorTitle}>Не удалось загрузить людей</Text>
              <Text style={styles.errorText}>{loadError}</Text>
              <TouchableOpacity style={styles.retryBtn} onPress={loadUsers}>
                <Text style={styles.retryText}>Повторить</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={filtered}
              renderItem={renderUser}
              keyExtractor={(u) => u.id}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.list}
              ListEmptyComponent={
                <View style={styles.center}>
                  <Text style={styles.emptyEmoji}>🔍</Text>
                  <Text style={styles.emptyText}>
                    {search ? 'Никого не найдено' : 'Пока некого добавить'}
                  </Text>
                </View>
              }
            />
          )}
        </>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.setup}
        >
          <View style={styles.preview}>
            <View style={styles.previewAvatar}>
              <Text style={styles.previewEmoji}>{groupAvatar}</Text>
            </View>
            <Text style={styles.previewName} numberOfLines={1}>
              {groupName.trim() || 'Название группы'}
            </Text>
            <Text style={styles.previewSub}>
              {selected.length + 1} участников
            </Text>
          </View>

          <Text style={styles.label}>Название</Text>
          <View style={styles.inputBox}>
            <Ionicons name="people-outline" size={18} color="#666" />
            <TextInput
              style={styles.input}
              placeholder="Например: Друзья"
              placeholderTextColor="#555"
              value={groupName}
              onChangeText={setGroupName}
              maxLength={50}
            />
          </View>

          <Text style={[styles.label, { marginTop: 18 }]}>Аватар группы</Text>
          <View style={styles.avatarGrid}>
            {GROUP_AVATARS.map((e) => (
              <TouchableOpacity
                key={e}
                style={[styles.avatarOption, groupAvatar === e && styles.avatarOptionOn]}
                onPress={() => setGroupAvatar(e)}
              >
                <Text style={styles.avatarOptionText}>{e}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.label, { marginTop: 18 }]}>Участники</Text>
          <View style={styles.membersWrap}>
            {selected.map((u) => (
              <View key={u.id} style={styles.memberChip}>
                <Avatar user={u} size={26} />
                <Text style={styles.memberName} numberOfLines={1}>{nameOf(u)}</Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            style={[styles.createBtn, creating && { opacity: 0.7 }]}
            onPress={createGroup}
            disabled={creating}
          >
            {creating
              ? <ActivityIndicator color="#fff" />
              : (
                <>
                  <Ionicons name="people" size={20} color="#fff" />
                  <Text style={styles.createText}>Создать группу</Text>
                </>
              )
            }
          </TouchableOpacity>

          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070F' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#1A1A2E', alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#fff' },
  headerSub: { fontSize: 12, color: '#6C63FF', marginTop: 1, fontWeight: '600' },
  nextBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#6C63FF', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 9,
  },
  nextText: { color: '#fff', fontSize: 14, fontWeight: '800' },

  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#111120', borderRadius: 14,
    marginHorizontal: 16, marginTop: 12, marginBottom: 8,
    paddingHorizontal: 14, paddingVertical: 11,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  searchInput: { flex: 1, color: '#fff', fontSize: 14 },

  chipsWrap: {
    paddingVertical: 8, paddingHorizontal: 12,
    borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  chip: { alignItems: 'center', marginHorizontal: 4, width: 56 },
  chipRemove: {
    position: 'absolute', top: -2, right: 2,
    width: 16, height: 16, borderRadius: 8, backgroundColor: '#FF4444',
    alignItems: 'center', justifyContent: 'center',
  },
  chipName: { color: '#aaa', fontSize: 10, marginTop: 4, maxWidth: 56 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  errorTitle: { color: '#FF6B6B', fontSize: 15, fontWeight: '700', marginBottom: 6 },
  errorText: { color: '#aaa', fontSize: 12, textAlign: 'center', marginBottom: 12 },
  retryBtn: {
    backgroundColor: '#6C63FF', borderRadius: 12,
    paddingHorizontal: 20, paddingVertical: 10,
  },
  retryText: { color: '#fff', fontWeight: '700' },
  emptyEmoji: { fontSize: 44, marginBottom: 10 },
  emptyText: { color: '#777', fontSize: 15 },

  list: { padding: 16, paddingTop: 8 },
  userRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#111120', borderRadius: 16, padding: 12, marginBottom: 8,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  userRowSelected: { borderColor: '#6C63FF', backgroundColor: '#14142B' },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: '#fff', fontWeight: '700' },
  userInfo: { flex: 1 },
  userName: { fontSize: 16, fontWeight: '600', color: '#fff' },
  userSub: { fontSize: 12, color: '#8F88FF', marginTop: 2 },
  checkbox: {
    width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: '#333',
    alignItems: 'center', justifyContent: 'center',
  },
  checkboxOn: { backgroundColor: '#6C63FF', borderColor: '#6C63FF' },

  setup: { padding: 16 },
  preview: { alignItems: 'center', paddingVertical: 20 },
  previewAvatar: {
    width: 92, height: 92, borderRadius: 46, backgroundColor: '#1A1A2E',
    alignItems: 'center', justifyContent: 'center', marginBottom: 12,
    borderWidth: 2, borderColor: '#6C63FF',
  },
  previewEmoji: { fontSize: 44 },
  previewName: { fontSize: 20, fontWeight: '800', color: '#fff', maxWidth: '90%' },
  previewSub: { fontSize: 13, color: '#666', marginTop: 4 },
  label: {
    color: '#777', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', marginBottom: 8,
  },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#111120', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 14,
    borderWidth: 1, borderColor: '#1A1A2E',
  },
  input: { flex: 1, color: '#fff', fontSize: 15 },
  avatarGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  avatarOption: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: '#111120',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#1A1A2E',
  },
  avatarOptionOn: { borderColor: '#6C63FF', backgroundColor: '#1A1A3E' },
  avatarOptionText: { fontSize: 25 },
  membersWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  memberChip: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#111120', borderRadius: 20,
    paddingLeft: 5, paddingRight: 12, paddingVertical: 5,
    borderWidth: 1, borderColor: '#1A1A2E', maxWidth: '100%',
  },
  memberName: { color: '#fff', fontSize: 13, maxWidth: 140 },
  createBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: '#6C63FF', borderRadius: 16, padding: 16, marginTop: 26,
    shadowColor: '#6C63FF', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4, shadowRadius: 10, elevation: 10,
  },
  createText: { color: '#fff', fontSize: 16, fontWeight: '800' },
});
