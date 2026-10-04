/**
 * /intelligence — DEPRECATED route (Jun 2026).
 *
 * Home Intelligence è ora una PRESENCE renderizzata INLINE sopra la Home,
 * non più una pagina separata (vedi
 * `src/components/HomeIntelligencePresence.tsx`). Questo file resta
 * SOLO come safety net per eventuali deep link che puntino ancora a
 * `/intelligence`: redirige silenziosamente alla Home. L'overlay HI
 * reale viene aperto dal Hero sulla Home.
 */
import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { View } from 'react-native';

export default function IntelligenceScreenDeprecated() {
  const router = useRouter();
  useEffect(() => {
    // Replace (not push) so the stack doesn't retain a dangling entry.
    router.replace('/(tabs)/home');
  }, [router]);
  return <View />;
}
