/**
 * utils/upload/providers/s3Provider.ts
 *
 * Uploads files to Amazon S3 using the AWS SDK v3.
 *
 * Install dependency:
 *   npm install @aws-sdk/client-s3
 *
 * Required env vars (set in .env.local):
 *   AWS_REGION
 *   AWS_S3_BUCKET
 *   AWS_ACCESS_KEY_ID
 *   AWS_SECRET_ACCESS_KEY
 *   AWS_S3_BASE_URL       ← e.g. https://my-bucket.s3.ap-south-1.amazonaws.com
 *                            or a CloudFront URL
 */

import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";

import { S3_CONFIG }                    from "../storageConfig";
import { UploadableFile, UploadResult } from "../types";

// ---------------------------------------------------------------------------
// Singleton S3 client – created once per process
// ---------------------------------------------------------------------------
let _s3Client: S3Client | null = null;

function getS3Client(): S3Client {
  if (!_s3Client) {
    if (!S3_CONFIG.bucket || !S3_CONFIG.accessKeyId || !S3_CONFIG.secretAccessKey) {
      throw new Error(
        "[s3Provider] Missing S3 credentials. " +
        "Set AWS_S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY in .env"
      );
    }
    _s3Client = new S3Client({
      region: S3_CONFIG.region,
      credentials: {
        accessKeyId:     S3_CONFIG.accessKeyId,
        secretAccessKey: S3_CONFIG.secretAccessKey,
      },
    });
  }
  return _s3Client;
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export async function s3Upload(
  file: UploadableFile,
  filename: string,
  subPath: string          // e.g. "images/pmts"
): Promise<UploadResult> {
  const key = `${subPath}/${filename}`;   // S3 object key

  await getS3Client().send(
    new PutObjectCommand({
      Bucket:      S3_CONFIG.bucket,
      Key:         key,
      Body:        file.buffer,
      ContentType: file.mimetype,
    })
  );

  if (!S3_CONFIG.baseUrl) {
    throw new Error(
      "[s3Provider] AWS_S3_BASE_URL is not set. " +
      "Provide your S3 bucket URL or CloudFront domain."
    );
  }

  const url = `${S3_CONFIG.baseUrl.replace(/\/$/, "")}/${key}`;

  return {
    url,
    absolutePath: key,   // for S3, "absolute path" = the object key
    filename,
    size:     file.size,
    mimetype: file.mimetype,
    provider: "s3",
  };
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

/**
 * @param filePathOrUrl - Either a full S3/CDN URL or just the S3 object key
 */
export async function s3Delete(filePathOrUrl: string): Promise<void> {
  // Derive the key from a full URL if needed
  const key = filePathOrUrl.startsWith("http")
    ? filePathOrUrl.replace(`${S3_CONFIG.baseUrl.replace(/\/$/, "")}/`, "")
    : filePathOrUrl;

  await getS3Client().send(
    new DeleteObjectCommand({ Bucket: S3_CONFIG.bucket, Key: key })
  );
}
