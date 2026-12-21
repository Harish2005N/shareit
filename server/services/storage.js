import {
  S3Client,
  DeleteObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  PutBucketLifecycleConfigurationCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env, storageConfigured } from '../config/env.js';

// Works with any S3-compatible provider: AWS S3, Cloudflare R2, MinIO, Backblaze B2, etc.
// Objects are always private; access is only via short-lived signed URLs.
let client;
const getClient = () => {
  if (!client) {
    client = new S3Client({
      region: env.storage.region,
      endpoint: env.storage.endpoint,
      forcePathStyle: env.storage.forcePathStyle,
      credentials: { accessKeyId: env.storage.accessKeyId, secretAccessKey: env.storage.secretAccessKey },
    });
  }
  return client;
};

const isNotFound = (err) => err?.name === 'NotFound' || err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404;

export const storage = {
  isConfigured: storageConfigured,

  async uploadStream(key, stream) {
    const upload = new Upload({
      client: getClient(),
      params: { Bucket: env.storage.bucket, Key: key, Body: stream, ContentType: 'application/octet-stream' },
    });
    await upload.done();
  },

  /** Deletes the object and then verifies it is really gone. Throws if it is not. */
  async deleteObject(key) {
    const c = getClient();
    await c.send(new DeleteObjectCommand({ Bucket: env.storage.bucket, Key: key }));
    try {
      await c.send(new HeadObjectCommand({ Bucket: env.storage.bucket, Key: key }));
    } catch (err) {
      if (isNotFound(err)) return true;
      throw err;
    }
    throw new Error('Object still present after delete');
  },

  async signedDownloadUrl(key, fileName, seconds) {
    const safeName = encodeURIComponent(fileName).replace(/['()]/g, escape);
    return getSignedUrl(
      getClient(),
      new GetObjectCommand({
        Bucket: env.storage.bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename*=UTF-8''${safeName}`,
      }),
      { expiresIn: Math.max(1, Math.floor(seconds)) },
    );
  },

  /**
   * Extra safeguard: bucket lifecycle rule for orphaned objects. S3 lifecycle granularity is
   * 1 day, so this is only a backstop; the cleanup worker is what enforces the 5-minute limit.
   */
  async applyLifecycle() {
    await getClient().send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: env.storage.bucket,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: 'syncdrop-expire-transfers',
              Status: 'Enabled',
              Filter: { Prefix: 'transfers/' },
              Expiration: { Days: 1 },
              AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
            },
          ],
        },
      }),
    );
  },
};
