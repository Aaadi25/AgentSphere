import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config';

export interface Storage {
  presignPut(key: string, contentType: string, size: number): Promise<string>;
  presignGet(key: string, filename: string): Promise<string>;
  head(key: string): Promise<{ size: number } | null>;
  remove(key: string): Promise<void>;
}
export const PUT_EXPIRES = 300;
/** S3-compatible (AWS S3, MinIO, R2). Files go browser -> bucket directly via presigned URLs; the API never proxies bytes. */
export class S3Storage implements Storage {
  private c = new S3Client({ region: config.S3_REGION, endpoint: config.S3_ENDPOINT, forcePathStyle: !!config.S3_ENDPOINT,
    credentials: { accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! }, maxAttempts: 2, requestHandler: { requestTimeout: 5000 } as any });
  private bucket = config.S3_BUCKET!;
  presignPut(key: string, contentType: string, size: number) { return getSignedUrl(this.c, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: size }), { expiresIn: PUT_EXPIRES }); }
  presignGet(key: string, filename: string) {
    const safe = filename.replace(/[^\w. -]/g, '_');
    return getSignedUrl(this.c, new GetObjectCommand({ Bucket: this.bucket, Key: key, ResponseContentDisposition: `attachment; filename="${safe}"` }), { expiresIn: 300 });
  }
  async head(key: string) {
    try { const r = await this.c.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key })); return { size: Number(r.ContentLength ?? 0) }; }
    catch (e: any) { if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return null; throw e; }
  }
  async remove(key: string) { await this.c.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })); }
}
let current: Storage | null | undefined;
export function getStorage(): Storage | null {
  if (current === undefined) current = config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY ? new S3Storage() : null;
  return current;
}
export const setStorage = (s: Storage | null | undefined) => { current = s; };
