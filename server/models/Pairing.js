import mongoose from 'mongoose';

const pairingSchema = new mongoose.Schema({
  pairingTokenHash: { type: String, required: true, unique: true },
  pollSecretHash: { type: String, default: null },
  initiatingUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  deviceInformation: {
    deviceName: String,
    deviceType: String,
    deviceIdentifier: String,
  },
  deviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Device', default: null },
  pairingStatus: {
    type: String,
    enum: ['pending', 'scanned', 'approved', 'rejected', 'claimed'],
    default: 'pending',
  },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
});

// Logical expiry is enforced in code; Mongo cleans the leftovers 10 minutes later.
pairingSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 600 });

export default mongoose.model('Pairing', pairingSchema);
