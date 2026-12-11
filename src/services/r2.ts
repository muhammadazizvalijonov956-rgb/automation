import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config/env.js';
import fs from 'fs';
import path from 'path';

// Configure R2 client (S3-compatible)
const r2Client = new S3Client({
  region: 'auto',
  endpoint: `https://${config.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
  },
});

/**
 * Uploads a file to Cloudflare R2
 */
export async function uploadToR2(filePath: string, key: string): Promise<string> {
  const fileBuffer = fs.readFileSync(filePath);
  const contentType = getContentType(filePath);

  await r2Client.send(new PutObjectCommand({
    Bucket: config.R2_BUCKET_NAME,
    Key: key,
    Body: fileBuffer,
    ContentType: contentType,
    CacheControl: 'public, max-age=31536000',
  }));

  const publicUrl = `${config.R2_PUBLIC_BASE_URL}/${key}`;
  console.log(`☁️ Uploaded to R2: ${publicUrl}`);

  return publicUrl;
}

/**
 * Deletes a file from Cloudflare R2
 */
export async function deleteFromR2(key: string): Promise<void> {
  await r2Client.send(new DeleteObjectCommand({
    Bucket: config.R2_BUCKET_NAME,
    Key: key,
  }));
  console.log(`🗑️ Deleted from R2: ${key}`);
}

/**
 * Generates a presigned URL for temporary access
 */
export async function getPresignedUrl(key: string, expiresIn: number = 3600): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: config.R2_BUCKET_NAME,
    Key: key,
  });

  return getSignedUrl(r2Client, command, { expiresIn });
}

/**
 * Generates a unique key for a video file
 */
export function generateR2Key(jobId: number, extension: string = 'mp4'): string {
  const date = new Date();
  const dateStr = date.toISOString().split('T')[0].replace(/-/g, '/');
  return `videos/${dateStr}/job_${jobId}_${Date.now()}.${extension}`;
}

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4': return 'video/mp4';
    case '.mp3': return 'audio/mpeg';
    case '.webm': return 'video/webm';
    case '.mov': return 'video/quicktime';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.png': return 'image/png';
    default: return 'application/octet-stream';
  }
}