import { io } from 'socket.io-client';
import { API_URL } from './api.js';

export function createSocket(token, deviceId) {
  return io(API_URL || undefined, {
    auth: { token, deviceId },
    transports: ['websocket', 'polling'],
    reconnectionDelayMax: 5000,
  });
}
