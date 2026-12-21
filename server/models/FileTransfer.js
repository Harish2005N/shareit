import mongoose from 'mongoose';

// Metadata for the TEMPORARY cloud fallback only. File bytes are never stored in MongoDB,
// and there is deliberately NO Mongo TTL index here: the record holds the storage key
// needed to retry a failed deletion, so it is removed only after the object is confirmed gone.
const fileSchema = new mongoose.Schema({
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receiverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  senderDeviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Device', required: true },
  receiverDeviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Device', default: null },
  fileName: { type: String, required: true, maxlength: 255 },
  fileType: { type: String, default: 'application/octet-stream', maxlength: 150 },
  fileSize: { type: Number, required: true },
  storageKey: { type: String, required: true, select: false },
  transferStatus: { type: String, enum: ['available', 'downloaded', 'cancelled'], default: 'available' },
  uploadedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
  deletionStatus: { type: String, enum: ['pending', 'deleting', 'failed'], default: 'pending' },
  deletionAttempts: { type: Number, default: 0 },
  lastDeletionError: { type: String, default: null },
  nextDeletionAt: { type: Date, required: true },
});

fileSchema.index({ expiresAt: 1, nextDeletionAt: 1, deletionStatus: 1 });
fileSchema.index({ senderId: 1, expiresAt: 1 });
fileSchema.index({ receiverId: 1, expiresAt: 1 });

export default mongoose.model('FileTransfer', fileSchema);
