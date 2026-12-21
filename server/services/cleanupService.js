const LEASE_MS = 60_000;
const MAX_BACKOFF_MS = 5 * 60_000;

export const backoffMs = (attempts) => Math.min(MAX_BACKOFF_MS, 5000 * 2 ** Math.max(0, attempts - 1));

/**
 * Deletes every expired cloud copy. Dependencies are injected so the logic is unit-testable.
 *
 * Each record is claimed atomically with a short lease, so overlapping runs (or a crash
 * mid-delete) can never skip or double-process a file. Metadata is removed ONLY after the
 * storage provider has confirmed the object is gone; failures are recorded and retried
 * with exponential backoff and are never reported as deleted.
 */
export async function runCleanup({ FileTransfer, storage, onDeleted = () => {}, now = new Date(), limit = 100, log = console }) {
  const result = { deleted: 0, failed: 0 };
  for (let i = 0; i < limit; i += 1) {
    const doc = await FileTransfer.findOneAndUpdate(
      {
        expiresAt: { $lte: now },
        deletionStatus: { $in: ['pending', 'failed', 'deleting'] },
        nextDeletionAt: { $lte: now },
      },
      {
        $set: { deletionStatus: 'deleting', nextDeletionAt: new Date(now.getTime() + LEASE_MS) },
        $inc: { deletionAttempts: 1 },
      },
      { new: true, sort: { expiresAt: 1 } },
    ).select('+storageKey');
    if (!doc) break;

    try {
      await storage.deleteObject(doc.storageKey);
      await FileTransfer.deleteOne({ _id: doc._id });
      result.deleted += 1;
      onDeleted(doc);
    } catch (err) {
      result.failed += 1;
      log.error(`[cleanup] delete failed for file ${doc._id} (attempt ${doc.deletionAttempts}): ${err.message}`);
      await FileTransfer.updateOne(
        { _id: doc._id },
        {
          $set: {
            deletionStatus: 'failed',
            lastDeletionError: String(err.message).slice(0, 300),
            nextDeletionAt: new Date(now.getTime() + backoffMs(doc.deletionAttempts)),
          },
        },
      );
    }
  }
  return result;
}
