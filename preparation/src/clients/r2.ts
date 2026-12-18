/** R2 through the S3 API (Preparation §2.3): single-request puts, so ETags are MD5s. */
import {createHash} from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type {Bucket, Listed} from '../context.ts';
import {OpError} from '../errors.ts';

export interface R2Credentials {
  accountId: string;
  tokenId: string;
  token: string;
}

/** The S3 client of the preparation token: secret key is the SHA-256 hex of the token. */
export function r2Client({accountId, tokenId, token}: R2Credentials): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: tokenId,
      secretAccessKey: createHash('sha256').update(token).digest('hex'),
    },
    maxAttempts: 4,
  });
}

/** A bounded, safe failure: operation, error name and HTTP status, never a key or body. */
function failure(operation: string, error: unknown): OpError {
  const e = error as {name?: string; $metadata?: {httpStatusCode?: number}};
  const status = e.$metadata?.httpStatusCode;
  return new OpError(
    'provider',
    `R2 ${operation} failed: ${e.name ?? 'Error'}${status ? ` (HTTP ${status})` : ''}`,
  );
}

export function r2Bucket(client: S3Client, name: string): Bucket {
  return {
    async get(key) {
      try {
        const out = await client.send(
          new GetObjectCommand({Bucket: name, Key: key}),
        );
        return await out.Body!.transformToByteArray();
      } catch (error) {
        if ((error as {name?: string}).name === 'NoSuchKey') return null;
        throw failure('get', error);
      }
    },
    async put(key, body) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: name,
            Key: key,
            Body: body,
            ContentLength: body.length,
          }),
        );
      } catch (error) {
        throw failure('put', error);
      }
    },
    async delete(key) {
      try {
        await client.send(new DeleteObjectCommand({Bucket: name, Key: key}));
      } catch (error) {
        throw failure('delete', error);
      }
    },
    async list(prefix) {
      const items: Listed[] = [];
      let token: string | undefined;
      try {
        do {
          const page = await client.send(
            new ListObjectsV2Command({
              Bucket: name,
              Prefix: prefix,
              ContinuationToken: token,
            }),
          );
          for (const item of page.Contents ?? [])
            items.push({
              key: item.Key!,
              etag: (item.ETag ?? '').replaceAll('"', ''),
            });
          token = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (token);
      } catch (error) {
        throw failure('list', error);
      }
      return items.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
  };
}
