import { createContext, useContext, useState, useEffect } from 'react';
import api from '../api/axios';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem('caresync_token'));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (token) {
      const controller = new AbortController();
      api.get('/auth/me', { signal: controller.signal })
        .then(res => { if (!controller.signal.aborted) setUser(res.data.user); })
        .catch(() => {
          if (controller.signal.aborted) return;
          localStorage.removeItem('caresync_token');
          localStorage.removeItem('caresync_user');
          setToken(null);
          setUser(null);
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
      return () => controller.abort();
    } else {
      setLoading(false);
    }
  }, [token]);

  async function authenticate(path, body) {
    const { data } = await api.post(path, body);
    localStorage.setItem('caresync_token', data.token);
    localStorage.removeItem('caresync_user');
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }

  const login = (email, password) => authenticate('/auth/login', { email, password });
  const register = data => authenticate('/auth/register', data);

  const logout = () => {
    localStorage.removeItem('caresync_token');
    localStorage.removeItem('caresync_user');
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
