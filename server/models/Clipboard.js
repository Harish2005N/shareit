import mongoose from 'mongoose';

const clipboardSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  deviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Device', required: true },
  content: { type: String, required: true, maxlength: 100000 },
  contentType: { type: String, enum: ['text', 'url', 'code'], default: 'text' },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
});

clipboardSchema.index({ userId: 1, createdAt: -1 });
// Clipboard history only (never files): Mongo removes entries once retention has passed.
clipboardSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('Clipboard', clipboardSchema);
