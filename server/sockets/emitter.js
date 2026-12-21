let io = null;

export const setIO = (instance) => {
  io = instance;
};

export const emitToUser = (userId, event, payload) => io?.to(`user:${userId}`).emit(event, payload);
export const emitToDevice = (deviceId, event, payload) => io?.to(`device:${deviceId}`).emit(event, payload);

export async function disconnectDevice(deviceId) {
  if (!io) return;
  io.to(`device:${deviceId}`).emit('device:revoked', { deviceId: String(deviceId) });
  io.in(`device:${deviceId}`).disconnectSockets(true);
}

export async function isDeviceOnline(deviceId) {
  if (!io) return false;
  return (await io.in(`device:${deviceId}`).fetchSockets()).length > 0;
}
