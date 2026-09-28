import { Router, Request, Response, NextFunction } from 'express';
import { upload } from '../../middleware/upload.middleware.js';
import { uploadToCloudinary } from '../../config/cloudinary.js';
import { BadRequestError } from '../../shared/errors/app-error.js';

const router = Router();

/**
 * General file upload to Cloudinary
 * POST /api/upload
 */
router.post('/', upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const file = req.file;
    if (!file) {
      throw new BadRequestError('No file uploaded');
    }

    const folder = (req.body.folder as string) || 'slr-system/uploads';
    const resourceType = req.body.resourceType || 'auto';

    const result = await uploadToCloudinary(file.buffer, {
      folder,
      resource_type: resourceType as any,
    });

    res.status(200).json({
      success: true,
      isSuccess: true,
      data: {
        url: result.secure_url,
        secure_url: result.secure_url,
        public_id: result.public_id,
        format: result.format,
        bytes: result.bytes,
        original_filename: file.originalname,
      },
      message: 'File uploaded successfully to Cloudinary',
    });
  } catch (error) {
    next(error);
  }
});

export default router;
