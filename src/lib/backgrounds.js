export const BACKGROUNDS = {
  default: {
    name: 'Worldgram', emoji: '🌌',
    colors: ['#07070F', '#12122A', '#1E1E45'],
    bubbleMe: '#6C63FF', bubbleThem: '#1A1A2E',
  },
  purple_rain: {
    name: 'Purple Rain', emoji: '💜',
    colors: ['#1A0533', '#4B1D8F', '#7B2FF7'],
    bubbleMe: '#9D4EDD', bubbleThem: '#2D1B69',
  },
  midnight: {
    name: 'Midnight', emoji: '🌙',
    colors: ['#050816', '#14246B', '#2F56C9'],
    bubbleMe: '#4C6FFF', bubbleThem: '#16224F',
  },
  ocean: {
    name: 'Ocean', emoji: '🌊',
    colors: ['#021B3A', '#0369A1', '#38BDF8'],
    bubbleMe: '#0EA5E9', bubbleThem: '#0B3550',
  },
  forest: {
    name: 'Forest', emoji: '🌿',
    colors: ['#03170C', '#0B5D33', '#2FBF71'],
    bubbleMe: '#16A34A', bubbleThem: '#0B3D24',
  },
  sunset: {
    name: 'Sunset', emoji: '🌅',
    colors: ['#2B0A3D', '#B4195A', '#FF7A45'],
    bubbleMe: '#F97316', bubbleThem: '#5A1236',
  },
  aurora: {
    name: 'Aurora', emoji: '✨',
    colors: ['#001219', '#005F73', '#94D2BD'],
    bubbleMe: '#0A9396', bubbleThem: '#073B44',
  },
  rose: {
    name: 'Rose', emoji: '🌹',
    colors: ['#2A0A1A', '#8E1B4A', '#E94560'],
    bubbleMe: '#E94560', bubbleThem: '#4A1230',
  },
  graphite: {
    name: 'Graphite', emoji: '🖤',
    colors: ['#0B0B0B', '#1A1A1A', '#2E2E2E'],
    bubbleMe: '#6C63FF', bubbleThem: '#262626',
  },
  galaxy: {
    name: 'Galaxy', emoji: '🌠',
    colors: ['#05001A', '#1A0B5C', '#5B2A9D'],
    bubbleMe: '#7C5CFF', bubbleThem: '#1F1050',
  },
  neon: {
    name: 'Neon City', emoji: '🌆',
    colors: ['#000000', '#1A0033', '#C2009E'],
    bubbleMe: '#E500B8', bubbleThem: '#2A0A3F',
  },
  worldgram_branded: {
    name: 'Worldgram', emoji: '🌍', branded: true,
    colors: ['#07070F', '#1A1A2E', '#3B3480'],
    bubbleMe: '#6C63FF', bubbleThem: '#1A1A2E',
  },
};

// Своё фото: цвета нужны только как запасной вариант
export const PHOTO_BACKGROUND = {
  name: 'Своё фото', emoji: '🖼',
  colors: ['#07070F', '#12122A', '#1E1E45'],
  bubbleMe: '#6C63FF', bubbleThem: 'rgba(20,20,35,0.88)',
};

export const getBackground = (id) => {
  if (id === 'photo') return PHOTO_BACKGROUND;
  return BACKGROUNDS[id] || BACKGROUNDS.default;
};

export const BACKGROUND_LIST = Object.entries(BACKGROUNDS).map(
  ([id, value]) => ({ id, ...value })
);
