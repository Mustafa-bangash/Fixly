import { io } from 'socket.io-client';
import api from '../api/axiosInstance.js';

// HTTP and Socket.IO share the configured backend origin and cookie authority.
const socket = io(new URL(api.defaults.baseURL, globalThis.location?.origin).origin, {
  withCredentials: true,
  autoConnect: false,
});

export default socket;
