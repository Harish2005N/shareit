import test from 'node:test';
import assert from 'node:assert/strict';
import { runCleanup, backoffMs } from '../services/cleanupService.js';
import { validateFileMeta } from '../utils/fileRules.js';

// In-memory stand-in for the FileTransfer model, implementing only what runCleanup uses.
function fakeModel(docs) {
  return {
    docs,
    findOneAndUpdate(filter, update) {
      const now = filter.expiresAt.$lte;
      const doc = docs.find(
        (d) =>
          d.expiresAt <= now &&
          filter.deletionStatus.$in.includes(d.deletionStatus) &&
          d.nextDeletionAt <= filter.nextDeletionAt.$lte,
      );
      if (doc) {
        Object.assign(doc, update.$set);
        doc.deletionAttempts = (doc.deletionAttempts || 0) + update.$inc.deletionAttempts;
      }
      return { select: async () => doc || null };
    },
    async deleteOne({ _id }) {
      docs.splice(docs.findIndex((d) => d._id === _id), 1);
    },
    async updateOne({ _id }, update) {
      Object.assign(docs.find((d) => d._id === _id), update.$set);
    },
  };
}

const silent = { error() {} };
const mk = (id, expiresAt) => ({ _id: id, storageKey: `k${id}`, expiresAt, nextDeletionAt: expiresAt, deletionStatus: 'pending', deletionAttempts: 0 });

test('deletes expired files and removes metadata only after storage confirms', async () => {
  const now = new Date();
  const model = fakeModel([mk(1, new Date(now - 1000)), mk(2, new Date(now.getTime() + 60_000))]);
  const deleted = [];
  const r = await runCleanup({ FileTransfer: model, storage: { deleteObject: async (k) => deleted.push(k) }, now, log: silent });
  assert.deepEqual(r, { deleted: 1, failed: 0 });
  assert.deepEqual(deleted, ['k1']);
  assert.equal(model.docs.length, 1);
  assert.equal(model.docs[0]._id, 2); // unexpired file untouched
});

test('failed deletion keeps metadata, records the error and schedules a retry', async () => {
  const now = new Date();
  const model = fakeModel([mk(1, new Date(now - 1000))]);
  const failing = { deleteObject: async () => { throw new Error('provider down'); } };
  const r = await runCleanup({ FileTransfer: model, storage: failing, now, log: silent });
  assert.deepEqual(r, { deleted: 0, failed: 1 });
  const doc = model.docs[0];
  assert.equal(doc.deletionStatus, 'failed');
  assert.match(doc.lastDeletionError, /provider down/);
  assert.ok(doc.nextDeletionAt > now);

  // Retry once the backoff has passed and the provider recovers.
  const later = new Date(doc.nextDeletionAt.getTime() + 1);
  const ok = await runCleanup({ FileTransfer: model, storage: { deleteObject: async () => {} }, now: later, log: silent });
  assert.deepEqual(ok, { deleted: 1, failed: 0 });
  assert.equal(model.docs.length, 0);
});

test('backoff grows and is capped at 5 minutes', () => {
  assert.equal(backoffMs(1), 5000);
  assert.equal(backoffMs(2), 10000);
  assert.equal(backoffMs(20), 300000);
});

test('file validation enforces type, mismatch and size', () => {
  const max = 100 * 1048576;
  assert.equal(validateFileMeta({ name: 'a.pdf', mime: 'application/pdf', size: 10 }, max), null);
  assert.match(validateFileMeta({ name: 'a.exe', mime: '', size: 10 }, max), /not supported/);
  assert.match(validateFileMeta({ name: 'a.png', mime: 'application/pdf', size: 10 }, max), /does not match/);
  assert.match(validateFileMeta({ name: 'a.zip', mime: 'application/zip', size: max + 1 }, max), /limit/);
});
