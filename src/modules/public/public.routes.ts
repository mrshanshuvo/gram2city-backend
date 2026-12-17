import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import {
  getPublicSettings,
  getPublicTracking,
  getProcessSteps,
  getLandingConfig,
  updateLandingConfig,
  getBanners,
  getServices,
  getFeatures,
  getPartners,
  getTestimonials,
  getStats,
  subscribeNewsletter,
  getNewsletterSubscribers,
  getWarehouses,
  applyMerchant,
  getMerchantProfile,
  getMerchantStats,
  createLandingItem,
  updateLandingItem,
  deleteLandingItem,
} from './public.controller';
import { verifyFBToken, verifyAdmin } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import {
  newsletterSchema,
  merchantApplicationSchema,
  bannerSchema,
  serviceSchema,
  featureSchema,
  partnerSchema,
  testimonialSchema,
  processStepSchema,
  landingConfigUpdateSchema,
} from './public.schema';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPEG, PNG, and WebP images are allowed'));
    }
  },
});

const parseNestedBody = (req: any, _res: any, next: any) => {
  if (req.body) {
    const result: any = {};
    for (const key in req.body) {
      const value = req.body[key];
      if (key.includes('[')) {
        const parts = key.split(/[\[\]]+/).filter(Boolean);
        const isArray = key.endsWith('[]');
        let current = result;
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          if (i === parts.length - 1) {
            if (isArray) {
              current[part] = current[part] || [];
              if (Array.isArray(value)) {
                current[part].push(...value);
              } else {
                current[part].push(value);
              }
            } else {
              current[part] = value;
            }
          } else {
            current[part] = current[part] || {};
            current = current[part];
          }
        }
      } else {
        result[key] = value;
      }
    }
    req.body = result;
  }
  next();
};

// ─── PUBLIC GENERAL ROUTES ──────────────────────────────────────────────────
router.get('/public/settings', getPublicSettings);
router.get('/public/tracking/:trackingId', getPublicTracking);

export const requireAdminForShowAll = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (req.query.all !== 'true') {
    return next();
  }
  try {
    return await verifyFBToken(req, res, () =>
      verifyAdmin(req, res, () => {
        res.locals.allowShowAll = true;
        next();
      }),
    );
  } catch (err) {
    return next(err);
  }
};

// ─── LANDING PAGE PUBLIC ROUTES ──────────────────────────────────────────────
router.get('/landing/process-steps', requireAdminForShowAll, getProcessSteps);
router.get('/landing/config', getLandingConfig);
router.get('/landing/banners', requireAdminForShowAll, getBanners);
router.get('/landing/services', requireAdminForShowAll, getServices);
router.get('/landing/features', requireAdminForShowAll, getFeatures);
router.get('/landing/partners', requireAdminForShowAll, getPartners);
router.get('/landing/testimonials', requireAdminForShowAll, getTestimonials);
router.get('/landing/stats', getStats);
router.post('/landing/subscribe', validate(newsletterSchema), subscribeNewsletter);
router.get('/landing/warehouses', getWarehouses);

// ─── LANDING CONFIG ADMIN ROUTES ─────────────────────────────────────────────
router.patch(
  '/landing/config',
  verifyFBToken,
  verifyAdmin,
  upload.single('ogImage'),
  parseNestedBody,
  validate(landingConfigUpdateSchema),
  updateLandingConfig,
);
router.get('/landing/newsletter', verifyFBToken, verifyAdmin, getNewsletterSubscribers);

// ─── MERCHANT ONBOARDING & PERFORMANCE ───────────────────────────────────────
router.post('/merchants', verifyFBToken, validate(merchantApplicationSchema), applyMerchant);
router.get('/merchants/me', verifyFBToken, getMerchantProfile);
router.get('/merchants/stats', verifyFBToken, getMerchantStats);

// ─── LANDING ELEMENTS CRUD ADMIN ROUTES ──────────────────────────────────────
const registerCRUD = (name: string, schema?: any, imageField?: string) => {
  const middleware: any[] = [];
  if (imageField) middleware.push(upload.single(imageField));
  if (schema) middleware.push(validate(schema));

  router.post(`/landing/${name}`, verifyFBToken, verifyAdmin, ...middleware, createLandingItem);
  router.patch(
    `/landing/${name}/:id`,
    verifyFBToken,
    verifyAdmin,
    ...middleware,
    updateLandingItem,
  );
  router.delete(`/landing/${name}/:id`, verifyFBToken, verifyAdmin, deleteLandingItem);
};

registerCRUD('banners', bannerSchema, 'image');
registerCRUD('services', serviceSchema, 'image');
registerCRUD('features', featureSchema, 'image');
registerCRUD('partners', partnerSchema, 'logo');
registerCRUD('process-steps', processStepSchema);
registerCRUD('testimonials', testimonialSchema, 'image');

// ─── Multer Error Handler ──────────────────────────────────────────────────
router.use((err: any, _req: any, res: any, next: any) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).send({ success: false, message: 'File too large. Max limit is 5MB.' });
    }
    return res.status(400).send({ success: false, message: err.message });
  } else if (err) {
    return res.status(400).send({ success: false, message: err.message });
  }
  next();
});

export default router;
