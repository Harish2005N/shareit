import axios from 'axios';

export const API_URL = import.meta.env.VITE_API_URL || '';
export const TOKEN_KEY = 'syncdrop_token';

export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};
export const setToken = (t) => {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {}
};

const api = axios.create({ baseURL: `${API_URL}/api`, timeout: 30000 });

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    const code = err.response?.data?.code;
    if (err.response?.status === 401 && (code === 'UNAUTHENTICATED' || code === 'DEVICE_REVOKED')) {
      window.dispatchEvent(new CustomEvent('syncdrop:unauthorized', { detail: code }));
    }
    return Promise.reject(err);
  },
);

export default api;
