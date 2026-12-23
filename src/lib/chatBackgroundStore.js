const cache = new Map();
const listeners = new Set();

export const getCachedBackground = (chatId) => cache.get(chatId);

export const setCachedBackground = (chatId, value) => {
  cache.set(chatId, value);
  listeners.forEach((fn) => fn(chatId, value));
};

export const subscribeBackground = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
