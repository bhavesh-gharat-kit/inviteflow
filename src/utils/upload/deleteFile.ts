/**
 * utils/upload/deleteFile.ts
 *
 * Provider-aware file deletion.
 * Routes to the correct provider based on ACTIVE_PROVIDER.
 */

import { ACTIVE_PROVIDER }  from "./storageConfig";
import { localDelete }      from "./providers/localProvider";
import { s3Delete }         from "./providers/s3Provider";
import { mediaHostDelete }  from "./providers/mediaHostProvider";
import type { StorageProvider } from "./storageConfig";
import type { DeleteResult }    from "./types";

export type { DeleteResult };

interface DeleteOptions {
  /**
   * Override the active provider for this delete.
   * Useful when migrating: old files may be on a different provider.
   */
  provider?: StorageProvider;
}

/**
 * deleteFile
 *
 * Pass the URL/path exactly as it came from UploadResult.url.
 *
 * - local:     /uploads/images/file.jpg
 * - s3:        https://cdn.example.com/images/file.jpg
 * - mediahost: https://media.kumarinfotech.com/media/inviteflow/file.jpg
 */
export async function deleteFile(
  filePath: string,
  options: DeleteOptions = {}
): Promise<DeleteResult> {
  const provider = options.provider ?? ACTIVE_PROVIDER;

  try {
    switch (provider) {
      case "local":     await localDelete(filePath);     break;
      case "s3":        await s3Delete(filePath);        break;
      case "mediahost": await mediaHostDelete(filePath); break;
      default: throw new Error(`Unknown provider: "${provider}"`);
    }
    return { success: true, path: filePath, message: "File deleted." };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    throw new Error(`Failed to delete "${filePath}": ${message}`);
  }
}

/**
 * deleteFiles – delete multiple files in parallel.
 */
export async function deleteFiles(
  filePaths: string[],
  options: DeleteOptions = {}
): Promise<DeleteResult[]> {
  return Promise.all(filePaths.map((p) => deleteFile(p, options)));
}
