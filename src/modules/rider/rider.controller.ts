import { Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { RiderService } from './rider.service';
import { io } from '../../socket/socket';

export const submitApplication = async (req: Request, res: Response) => {
  try {
    const authEmail = req.user?.email;
    if (!authEmail) {
      return res.status(401).send({ success: false, message: 'Unauthorized' });
    }

    if (req.body?.email && req.body.email !== authEmail) {
      return res.status(403).send({
        success: false,
        message: 'Forbidden: Application email must match authenticated account.',
      });
    }

    const existing = await RiderService.getRiderByEmail(authEmail);
    if (existing) {
      return res.status(409).send({
        success: false,
        message: 'Rider application already exists.',
      });
    }

    const { name, phone, nid, age, bikeBrand, bikeRegNo, region, district, additionalInfo } =
      req.body || {};

    const application = {
      name,
      email: authEmail,
      phone,
      nid,
      age,
      bikeBrand,
      bikeRegNo,
      region,
      district,
      additionalInfo,
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
    };

    const result = await RiderService.submitApplication(application);

    if (io) {
      io.emit('new_rider_application', {
        name: application.name,
        email: application.email,
        district: application.district,
      });
    }

    res
      .status(201)
      .send({ success: true, insertedId: (result as any)._id || (result as any).insertedId });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).send({
        success: false,
        message: 'Rider application already exists.',
      });
    }
    res.status(500).send({ success: false, message: 'Failed to submit application' });
  }
};

export const getAllRiders = async (req: Request, res: Response) => {
  try {
    const { status } = req.query;
    const pageNum = parseInt(req.query.page as string) || 1;
    const sizeNum = parseInt(req.query.size as string) || 50;

    const { riders, totalItems } = await RiderService.getAllRiders(
      status as string,
      pageNum,
      sizeNum,
    );
    const totalPages = Math.ceil(totalItems / sizeNum);

    res.send({
      status: 'success',
      data: riders,
      pagination: {
        totalItems,
        totalPages,
        currentPage: pageNum,
        limit: sizeNum,
        hasNextPage: pageNum < totalPages,
        hasPrevPage: pageNum > 1,
      },
    });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch riders' });
  }
};

export const getAssignedParcels = async (req: Request, res: Response) => {
  try {
    const riderEmail = req.user?.email as string;
    const rider = await RiderService.getRiderByEmail(riderEmail);

    if (!rider)
      return res.status(404).send({ success: false, message: 'Rider profile not found.' });

    const parcels = await RiderService.getAssignedParcels(new ObjectId(String(rider._id)));
    res.send({ success: true, count: parcels.length, data: parcels });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch assigned parcels.' });
  }
};

export const updateParcelDeliveryStatus = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { delivery_status } = req.body;
    const riderEmail = req.user?.email as string;

    if (!ObjectId.isValid(String(id))) {
      return res.status(400).send({ success: false, message: 'Invalid parcel ID.' });
    }

    const rider = await RiderService.getRiderByEmail(riderEmail);
    if (!rider) return res.status(404).send({ success: false, message: 'Rider not found.' });

    const result = await RiderService.updateParcelDeliveryStatus(
      id as string,
      new ObjectId(String(rider._id)),
      delivery_status,
    );
    if (!result.success) {
      return res.status(result.statusCode || 404).send({
        success: false,
        message: result.message,
      });
    }
    res.send(result);
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to update status.' });
  }
};

export const getRiderReviews = async (req: Request, res: Response) => {
  try {
    const email = req.user?.email as string;
    const reviews = await RiderService.getRiderReviews(email);
    res.send({ success: true, count: reviews.length, data: reviews });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch reviews.' });
  }
};

export const getRiderStats = async (req: Request, res: Response) => {
  try {
    const email = req.user?.email as string;
    const stats = await RiderService.getRiderStats(email);
    res.send({ success: true, stats });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch stats.' });
  }
};

export const requestPayout = async (req: Request, res: Response) => {
  try {
    const email = req.user?.email as string;
    const { amount } = req.body;
    const rawKey = req.headers?.['idempotency-key'];
    const idempotencyKey = typeof rawKey === 'string' ? rawKey.trim() : '';

    if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      return res.status(400).send({
        success: false,
        message: 'Valid Idempotency-Key header is required.',
      });
    }

    if (
      typeof amount !== 'number' ||
      !Number.isFinite(amount) ||
      amount < 500 ||
      Math.abs(amount * 100 - Math.round(amount * 100)) >= 1e-9
    ) {
      return res.status(400).send({
        success: false,
        message: 'Minimum payout is 500 BDT.',
      });
    }

    const result = await RiderService.requestPayout(email, amount, idempotencyKey);
    if (!result.success) {
      return res.status(result.statusCode || 400).send({
        success: false,
        message: result.message,
      });
    }
    res.send(result);
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to request payout' });
  }
};
