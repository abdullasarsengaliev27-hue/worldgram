export const formatCount = (n) => {
  const v = Number(n || 0);
  if (v >= 1000000) return `${(v / 1000000).toFixed(1).replace('.0', '')}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1).replace('.0', '')}K`;
  return String(v);
};

export const pluralSubs = (n) => {
  const v = Math.abs(Number(n || 0)) % 100;
  const d = v % 10;
  if (v > 10 && v < 20) return 'подписчиков';
  if (d === 1) return 'подписчик';
  if (d >= 2 && d <= 4) return 'подписчика';
  return 'подписчиков';
};

export const formatPostTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `сегодня, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `вчера, ${time}`;
  return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}, ${time}`;
};
