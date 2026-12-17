import { Router } from 'express';
import {
  submitApplication,
  getAllRiders,
  getAssignedParcels,
  updateParcelDeliveryStatus,
  getRiderReviews,
  getRiderStats,
  requestPayout,
} from './rider.controller';
import { verifyFBToken, verifyAdmin, verifyRider } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import {
  riderApplicationSchema,
  updateParcelDeliveryStatusSchema,
  requestPayoutSchema,
} from './rider.schema';

const router = Router();

router.post('/riders', verifyFBToken, validate(riderApplicationSchema), submitApplication);
router.get('/riders', verifyFBToken, verifyAdmin, getAllRiders);
router.get('/rider/parcels', verifyFBToken, verifyRider, getAssignedParcels);
router.patch(
  '/rider/parcels/:id/status',
  verifyFBToken,
  verifyRider,
  validate(updateParcelDeliveryStatusSchema),
  updateParcelDeliveryStatus,
);
router.get('/reviews', verifyFBToken, verifyRider, getRiderReviews);
router.get('/rider/stats', verifyFBToken, verifyRider, getRiderStats);
router.post('/payout', verifyFBToken, verifyRider, validate(requestPayoutSchema), requestPayout);

export default router;
