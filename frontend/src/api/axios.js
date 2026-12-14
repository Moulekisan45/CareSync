import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' }
});

// Attach JWT token to every request automatically
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('caresync_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle 401 responses globally (auto-logout on token expiry)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && error.config?.url !== '/auth/login') {
      localStorage.removeItem('caresync_token');
      localStorage.removeItem('caresync_user');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export async function loadHospitals(hospitalId, options) {
  const { data } = await api.get(hospitalId ? '/hospitals/' + hospitalId : '/hospitals', options);
  return hospitalId ? [data.hospital] : data.hospitals;
}

export default api;
