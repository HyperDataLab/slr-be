import { storage } from './firebase.js';
import { createLogger } from './logger.js';
import { env } from './env.js';

const logger = createLogger('STORAGE');

interface UploadResult {
  public_id: string; // Keep same interface as Cloudinary for compatibility
  secure_url: string;
}

/**
 * Upload a Buffer to Firebase Storage
 */
export async function uploadToFirebaseStorage(
  buffer: Buffer,
  folder: string,
  fileName: string,
  contentType: string = 'application/pdf'
): Promise<UploadResult> {
  try {
    const bucket = storage.bucket();
    const filePath = `${folder}/${fileName}`;
    const file = bucket.file(filePath);

    await file.save(buffer, {
      metadata: {
        contentType: contentType,
      },
      resumable: false, // For small files buffer upload
    });

    const emulatorHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    let publicUrl: string;
    if (emulatorHost) {
      publicUrl = `http://localhost:${emulatorHost.split(':').pop() || '9199'}/v0/b/${encodeURIComponent(bucket.name)}/o/${encodeURIComponent(filePath)}?alt=media`;
    } else {
      await file.makePublic();
      publicUrl = file.publicUrl();
    }

    logger.info({ filePath, url: publicUrl }, 'Firebase Storage upload successful');

    return {
      public_id: filePath,
      secure_url: publicUrl,
    };
  } catch (error) {
    logger.error({ err: error }, 'Firebase Storage upload error');
    throw error;
  }
}

/**
 * Delete a file from Firebase Storage
 */
export async function deleteFromFirebaseStorage(filePath: string): Promise<void> {
  try {
    const bucket = storage.bucket();
    const file = bucket.file(filePath);
    await file.delete();
    logger.info({ filePath }, 'Firebase Storage file deleted');
  } catch (error: any) {
    // Ignore error if file doesn't exist
    if (error.code === 404) {
      logger.info({ filePath }, 'File not found in Firebase Storage to delete');
      return;
    }
    logger.error({ err: error, filePath }, 'Failed to delete file from Firebase Storage');
    throw error;
  }
}
