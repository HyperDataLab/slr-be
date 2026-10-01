import { Router, Request, Response, NextFunction } from 'express';
import { upload } from '../../middleware/upload.middleware.js';
import { uploadToFirebaseStorage } from '../../config/firebase-storage.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';

const router = Router();
router.use(requireAuth);

/**
 * General file upload to Firebase Storage
 * POST /api/upload
 */
router.post('/', requireGlobalAdmin, upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const file = req.file;
    if (!file) {
      throw new BadRequestError('No file uploaded');
    }

    const folder = (req.body.folder as string) || 'slr-system/uploads';
    const fileName = `${Date.now()}-${file.originalname}`;

    const result = await uploadToFirebaseStorage(
      file.buffer,
      folder,
      fileName,
      file.mimetype
    );

    res.status(200).json({
      success: true,
      isSuccess: true,
      data: {
        url: result.secure_url,
        secure_url: result.secure_url,
        public_id: result.public_id,
        bytes: file.size,
        original_filename: file.originalname,
      },
      message: 'File uploaded successfully to Firebase Storage',
    });
  } catch (error) {
    next(error);
  }
});

export default router;
