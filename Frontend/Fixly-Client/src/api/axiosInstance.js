import axios from 'axios';

// Axios instance configured for Fixly backend API
// withCredentials is required because the backend stores JWT in an httpOnly cookie
// Accept either a backend origin or an API base ending in /api.
const configuredUrl = import.meta.env.VITE_API_URL?.trim() || 'http://localhost:5000';
const API_BASE_URL = `${configuredUrl.replace(/\/+$/, '').replace(/(?:\/api)+$/i, '')}/api`;

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

export default api;