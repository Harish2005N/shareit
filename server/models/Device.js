import mongoose from 'mongoose';

export const DEVICE_TYPES = ['desktop', 'laptop', 'phone', 'tablet', 'other'];

const deviceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  deviceName: { type: String, required: true, trim: true, maxlength: 80 },
  deviceType: { type: String, enum: DEVICE_TYPES, default: 'other' },
  deviceIdentifier: { type: String, required: true, maxlength: 100 },
  connectionStatus: { type: String, enum: ['online', 'offline'], default: 'offline' },
  lastActive: { type: Date, default: Date.now },
  pairedAt: { type: Date, default: Date.now },
});

deviceSchema.index({ userId: 1, deviceIdentifier: 1 }, { unique: true });

export default mongoose.model('Device', deviceSchema);
