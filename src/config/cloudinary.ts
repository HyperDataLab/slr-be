import pkg from 'cloudinary';
import type { UploadApiResponse, UploadApiOptions } from 'cloudinary';
const cloudinary = (pkg as any).v2 || pkg;
import { Readable } from 'stream';
import { env } from './env.js';
import { logger } from './logger.js';

// Configure Cloudinary
if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  logger.info('Cloudinary configured successfully');
} else {
  logger.warn('Cloudinary credentials missing in environment variables');
}

/**
 * Upload a Buffer to Cloudinary using upload_stream
 */
export async function uploadToCloudinary(
  buffer: Buffer,
  options: UploadApiOptions = {}
): Promise<UploadApiResponse> {
  return new Promise((resolve, reject) => {
    const uploadOptions: UploadApiOptions = {
      resource_type: 'auto',
      ...options,
    };

    const stream = cloudinary.uploader.upload_stream(uploadOptions, (error: any, result: any) => {
      if (error || !result) {
        logger.error({ err: error }, 'Cloudinary upload error');
        return reject(error || new Error('Cloudinary upload failed'));
      }
      logger.info({ publicId: result.public_id, url: result.secure_url }, 'Cloudinary upload successful');
      resolve(result);
    });

    const readable = new Readable();
    readable._read = () => {};
    readable.push(buffer);
    readable.push(null);
    readable.pipe(stream);
  });
}

/**
 * Delete a file from Cloudinary by public ID
 */
export async function deleteFromCloudinary(
  publicId: string,
  options: { resource_type?: 'image' | 'raw' | 'video' } = {}
): Promise<any> {
  try {
    const result = await cloudinary.uploader.destroy(publicId, {
      resource_type: options.resource_type || 'raw',
    });
    logger.info({ publicId, result }, 'Cloudinary file deleted');
    return result;
  } catch (error) {
    logger.error({ err: error, publicId }, 'Failed to delete file from Cloudinary');
    throw error;
  }
}

export { cloudinary };
