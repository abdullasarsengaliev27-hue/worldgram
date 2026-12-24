import 'react-native-gesture-handler';
import React, { useEffect, useRef } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AppNavigator from './src/navigation/AppNavigator';
import { registerForPushNotifications } from './src/lib/notifications';
import { startPresence, stopPresence } from './src/lib/presence';
import { supabase } from './src/lib/supabase';

export default function App() {
  const userIdRef = useRef(null);

  useEffect(() => {
    const begin = (user) => {
      if (!user || userIdRef.current === user.id) return;
      userIdRef.current = user.id;
      startPresence(user.id);
      registerForPushNotifications();
    };

    supabase.auth.getSession().then(({ data: { session } }) => {
      begin(session?.user);
    });

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      // Не делаем запросы к Supabase прямо внутри обработчика, это может зависнуть
      setTimeout(() => {
        if (event === 'SIGNED_IN' && session?.user) {
          begin(session.user);
        } else if (event === 'SIGNED_OUT') {
          const uid = userIdRef.current;
          userIdRef.current = null;
          stopPresence(uid);
        }
      }, 0);
    });

    return () => {
      const uid = userIdRef.current;
      if (uid) stopPresence(uid);
      data?.subscription?.unsubscribe();
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppNavigator />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
