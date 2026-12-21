import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api, { getToken, setToken } from '../services/api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [deviceScoped, setDeviceScoped] = useState(false);
  const [loading, setLoading] = useState(Boolean(getToken()));

  const clear = useCallback(() => {
    setToken(null);
    setUser(null);
    setDeviceScoped(false);
  }, []);

  useEffect(() => {
    if (!getToken()) return undefined;
    api
      .get('/auth/me')
      .then(({ data }) => {
        setUser(data.user);
        setDeviceScoped(data.deviceScoped);
      })
      .catch(() => clear())
      .finally(() => setLoading(false));
    return undefined;
  }, [clear]);

  useEffect(() => {
    const onUnauthorized = () => clear();
    window.addEventListener('syncdrop:unauthorized', onUnauthorized);
    return () => window.removeEventListener('syncdrop:unauthorized', onUnauthorized);
  }, [clear]);

  const value = useMemo(
    () => ({
      user,
      deviceScoped,
      loading,
      async login(email, password) {
        const { data } = await api.post('/auth/login', { email, password });
        setToken(data.token);
        setUser(data.user);
        setDeviceScoped(false);
      },
      async register(name, email, password) {
        const { data } = await api.post('/auth/register', { name, email, password });
        setToken(data.token);
        setUser(data.user);
        setDeviceScoped(false);
      },
      async logout() {
        try {
          await api.post('/auth/logout');
        } catch {}
        clear();
      },
      // Used after a QR pairing is approved: installs a device-scoped session.
      startPairedSession(token, pairedUser) {
        setToken(token);
        setUser(pairedUser);
        setDeviceScoped(true);
      },
    }),
    [user, deviceScoped, loading, clear],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
