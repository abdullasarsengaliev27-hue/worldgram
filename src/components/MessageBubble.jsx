import React, { memo, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';

// Свайп для ответа. Если библиотека жестов недоступна, сообщение просто без свайпа.
let Swipeable = null;
try {
  Swipeable = require('react-native-gesture-handler/ReanimatedSwipeable').default;
} catch (e) { }
if (!Swipeable) {
  try {
    Swipeable = require('react-native-gesture-handler').Swipeable;
  } catch (e) { }
}

const isLocalId = (id) => String(id).startsWith('local-');

const formatTime = (iso) =>
  new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

const formatStamp = (iso) => {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return formatTime(iso);
  return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}, ${formatTime(iso)}`;
};

const getStatus = (m) => {
  if (m._status === 'failed') return 'failed';
  if (m._status === 'sending' || isLocalId(m.id)) return 'sending';
  if (m.is_read) return 'read';
  if (m.is_delivered) return 'delivered';
  return 'sent';
};

function StatusIcon({ status }) {
  switch (status) {
    case 'sending':
      return <Ionicons name="time-outline" size={13} color="rgba(255,255,255,0.7)" />;
    case 'failed':
      return <Ionicons name="alert-circle" size={14} color="#FF5252" />;
    case 'sent':
      return <Ionicons name="checkmark" size={14} color="rgba(255,255,255,0.7)" />;
    case 'delivered':
      return <Ionicons name="checkmark-done" size={15} color="rgba(255,255,255,0.7)" />;
    case 'read':
      return <Ionicons name="checkmark-done" size={15} color="#4FC3F7" />;
    default:
      return null;
  }
}

const replyPreview = (content) => {
  if (!content) return '';
  if (content.startsWith('[IMAGE]')) return '📸 Фото';
  return content.length > 40 ? `${content.substring(0, 40)}...` : content;
};

function renderText(content) {
  const parts = (content || '').split(/(@[\w.]+)/g);
  return (
    <Text style={styles.text}>
      {parts.map((part, i) =>
        part.startsWith('@')
          ? <Text key={i} style={styles.mention}>{part}</Text>
          : <Text key={i}>{part}</Text>
      )}
    </Text>
  );
}

const renderReplyAction = () => (
  <View style={styles.swipeAction}>
    <Ionicons name="return-up-back" size={20} color="#fff" />
  </View>
);

function MessageBubble({
  message, isMe, theme, showStamp, reactions, myId,
  senderName, onLongPress, onReact, onRetry, onReply,
}) {
  const swipeRef = useRef(null);
  const status = getStatus(message);
  const failed = status === 'failed';
  const isImage = typeof message.content === 'string' && message.content.startsWith('[IMAGE]');
  const imageUri = isImage ? message.content.slice(7) : null;
  const hasReactions = reactions && Object.keys(reactions).length > 0;

  const footer = (overImage) => (
    <View style={[styles.footer, overImage && styles.footerOnImage]}>
      {message.self_destruct_at ? <Text style={styles.footerText}>💣</Text> : null}
      {message.is_edited ? <Text style={styles.footerText}>изм.</Text> : null}
      <Text style={styles.footerText}>{formatTime(message.created_at)}</Text>
      {isMe ? <StatusIcon status={status} /> : null}
    </View>
  );

  const body = (
    <View style={[styles.row, isMe && styles.rowMe]}>
      <View style={[styles.column, isMe && styles.columnMe]}>
        <TouchableOpacity
          activeOpacity={0.85}
          delayLongPress={250}
          onPress={failed ? () => onRetry(message) : undefined}
          onLongPress={() => onLongPress(message)}
        >
          {isImage ? (
            <View style={[styles.imageBubble, isMe ? styles.imageBubbleMe : styles.imageBubbleThem]}>
              {message.reply_to_content ? (
                <View style={[styles.replyBox, { margin: 6 }]}>
                  <Text style={styles.replyText}>↩ {replyPreview(message.reply_to_content)}</Text>
                </View>
              ) : null}
              <Image
                source={{ uri: imageUri }}
                style={styles.image}
                contentFit="cover"
                transition={150}
              />
              {footer(true)}
            </View>
          ) : (
            <View
              style={[
                styles.bubble,
                { backgroundColor: isMe ? theme.bubbleMe : theme.bubbleThem },
                isMe ? styles.bubbleMe : styles.bubbleThem,
              ]}
            >
              {senderName && !isMe ? (
                <Text style={styles.senderName} numberOfLines={1}>{senderName}</Text>
              ) : null}
              {message.reply_to_content ? (
                <View style={styles.replyBox}>
                  <Text style={styles.replyText}>↩ {replyPreview(message.reply_to_content)}</Text>
                </View>
              ) : null}
              {renderText(message.content)}
              {footer(false)}
            </View>
          )}
        </TouchableOpacity>

        {failed ? (
          <Text style={styles.failedText}>Не отправлено. Нажми, чтобы повторить</Text>
        ) : null}

        {hasReactions ? (
          <View style={[styles.reactionsRow, isMe && styles.reactionsRowMe]}>
            {Object.entries(reactions).map(([emoji, users]) => (
              <TouchableOpacity
                key={emoji}
                style={[styles.reactionChip, users.includes(myId) && styles.reactionChipActive]}
                onPress={() => onReact(message, emoji)}
              >
                <Text style={styles.reactionEmoji}>{emoji}</Text>
                <Text style={styles.reactionCount}>{users.length}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );

  const stamp = showStamp ? (
    <Text style={styles.stamp}>{formatStamp(message.created_at)}</Text>
  ) : null;

  if (!Swipeable || isLocalId(message.id)) {
    return (
      <View>
        {stamp}
        {body}
      </View>
    );
  }

  return (
    <View>
      {stamp}
      <Swipeable
        ref={swipeRef}
        friction={2}
        leftThreshold={46}
        overshootLeft={false}
        renderLeftActions={renderReplyAction}
        onSwipeableOpen={() => {
          swipeRef.current?.close?.();
          onReply(message);
        }}
      >
        {body}
      </Swipeable>
    </View>
  );
}

export default memo(MessageBubble);

const styles = StyleSheet.create({
  stamp: {
    textAlign: 'center', color: 'rgba(255,255,255,0.55)',
    fontSize: 11, marginVertical: 10,
  },
  row: { width: '100%', paddingHorizontal: 12, marginBottom: 4, alignItems: 'flex-start' },
  rowMe: { alignItems: 'flex-end' },
  column: { maxWidth: '80%', alignItems: 'flex-start' },
  columnMe: { alignItems: 'flex-end' },
  bubble: { borderRadius: 18, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 5 },
  bubbleMe: { borderBottomRightRadius: 4 },
  bubbleThem: { borderBottomLeftRadius: 4 },
  senderName: { color: '#D0CCFF', fontSize: 12, fontWeight: '700', marginBottom: 3 },
  replyBox: {
    backgroundColor: 'rgba(0,0,0,0.22)', borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 5, marginBottom: 6,
    borderLeftWidth: 2, borderLeftColor: 'rgba(255,255,255,0.5)',
  },
  replyText: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
  text: { color: '#fff', fontSize: 15, lineHeight: 21 },
  mention: { color: '#D0CCFF', fontWeight: 'bold' },
  footer: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end',
    gap: 4, marginTop: 2,
  },
  footerOnImage: {
    position: 'absolute', right: 8, bottom: 8,
    backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 10,
    paddingHorizontal: 7, paddingVertical: 2, marginTop: 0,
  },
  footerText: { color: 'rgba(255,255,255,0.7)', fontSize: 10 },
  imageBubble: { borderRadius: 16, overflow: 'hidden', backgroundColor: 'rgba(0,0,0,0.25)' },
  imageBubbleMe: { borderBottomRightRadius: 4 },
  imageBubbleThem: { borderBottomLeftRadius: 4 },
  image: { width: 230, height: 190 },
  failedText: { color: '#FF5252', fontSize: 11, marginTop: 3 },
  reactionsRow: { flexDirection: 'row', gap: 4, marginTop: 3, flexWrap: 'wrap' },
  reactionsRowMe: { justifyContent: 'flex-end' },
  reactionChip: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 12,
    paddingHorizontal: 7, paddingVertical: 3,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  reactionChipActive: { backgroundColor: 'rgba(108,99,255,0.5)', borderColor: '#6C63FF' },
  reactionEmoji: { fontSize: 14 },
  reactionCount: { fontSize: 11, color: '#fff' },
  swipeAction: {
    width: 56, alignItems: 'center', justifyContent: 'center',
  },
});
