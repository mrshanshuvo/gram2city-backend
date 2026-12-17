import { Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { ParcelService } from './parcel.service';
import { Parcel } from './parcel.interface';
import { io } from '../../socket/socket';
import { uploadToCloudinary } from '../../utils/upload';
import { usersCollection, ridersCollection, merchantsCollection } from '../../db/db';

export const getMyParcels = async (req: Request, res: Response) => {
  try {
    const email = req.user?.email as string;
    const { payment_status, delivery_status } = req.query;

    const parcels = await ParcelService.getMyParcels(
      email,
      payment_status as string,
      delivery_status as string,
    );

    res.send({ success: true, count: parcels.length, data: parcels });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch your parcels.' });
  }
};

export const getMyParcelStats = async (req: Request, res: Response) => {
  try {
    const email = req.user?.email as string;
    const stats = await ParcelService.getMyParcelStats(email);
    res.send({ success: true, stats });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to calculate stats.' });
  }
};

export const bookParcel = async (req: Request, res: Response) => {
  try {
    const {
      parcelName,
      parcelType,
      weight,
      receiverName,
      receiverPhone,
      deliveryAddress,
      receiverDistrict,
      senderPhone,
      deliveryDate,
      requiredVehicle = 'bike',
      merchantId,
      codAmount,
    } = req.body;

    if (
      !parcelName ||
      !weight ||
      !receiverName ||
      !receiverPhone ||
      !deliveryAddress ||
      !receiverDistrict
    ) {
      return res.status(400).send({ success: false, message: 'Missing required fields.' });
    }

    const weightNum = Number(weight);
    const { totalCost, riderEarning, adminProfit } = await ParcelService.calculateCost(
      weightNum,
      requiredVehicle as string,
    );

    const trackingId = `G2C-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const newParcel: Parcel = {
      trackingId,
      parcelName,
      parcelType,
      created_by: req.user?.email as string,
      creation_date: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      weight: weightNum,
      parcelWeight: weightNum,
      receiverName,
      receiverPhone,
      receiverPhoneNumber: receiverPhone,
      deliveryAddress,
      receiverDistrict,
      receiverRegion: receiverDistrict,
      senderPhone,
      senderContact: senderPhone,
      senderDistrict: req.body.senderDistrict || '',
      senderRegion: req.body.senderDistrict || '',
      senderName: req.body.senderName || req.user?.name || 'Anonymous',
      deliveryDate,
      cost: totalCost,
      rider_earning: riderEarning,
      admin_profit: adminProfit,
      payment_status: 'unpaid',
      delivery_status: 'pending',
      requiredVehicle: requiredVehicle as any,
      merchantId: merchantId ? new ObjectId(String(merchantId)) : undefined,
      codAmount: codAmount ? Number(codAmount) : undefined,
    };

    const result = await ParcelService.bookParcel(newParcel);

    if (io) {
      io.emit('new_parcel', {
        trackingId,
        sender: newParcel.senderName,
        destination: newParcel.receiverDistrict,
        cost: totalCost,
      });
    }

    res.status(201).send({
      success: true,
      message: 'Parcel booked successfully!',
      trackingId,
      cost: totalCost,
      id: result.insertedId,
    });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to book parcel.' });
  }
};

export const getParcelById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const email = req.user?.email as string;

    if (!ObjectId.isValid(String(id))) {
      return res.status(400).send({ success: false, message: 'Invalid parcel ID.' });
    }

    const parcel = await ParcelService.getParcelById(id as string);

    if (!parcel) {
      return res.status(404).send({ success: false, message: 'Parcel not found.' });
    }

    if (parcel.created_by !== email) {
      const currentUser = await usersCollection.findOne({ email });
      if (currentUser?.role !== 'admin') {
        return res.status(403).send({ success: false, message: 'Unauthorized access.' });
      }
    }

    res.send({ success: true, data: parcel });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch parcel.' });
  }
};

export const updateParcel = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const email = req.user?.email as string;
    const updateData = req.body;

    if (!ObjectId.isValid(String(id))) {
      return res.status(400).send({ success: false, message: 'Invalid parcel ID.' });
    }

    const parcel = await ParcelService.getParcelById(id as string);

    if (!parcel) {
      return res.status(404).send({ success: false, message: 'Parcel not found.' });
    }

    if (parcel.created_by !== email) {
      return res.status(403).send({ success: false, message: 'Unauthorized.' });
    }

    if (parcel.delivery_status !== 'pending') {
      return res.status(400).send({
        success: false,
        message: 'Cannot update a parcel that is already in transit.',
      });
    }

    if (updateData.weight) {
      const weightNum = Number(updateData.weight);
      const { totalCost, riderEarning, adminProfit } = await ParcelService.calculateCost(
        weightNum,
        parcel.requiredVehicle,
      );

      updateData.cost = totalCost;
      updateData.rider_earning = riderEarning;
      updateData.admin_profit = adminProfit;
      updateData.parcelWeight = weightNum;
    }

    if (updateData.receiverPhone) updateData.receiverPhoneNumber = updateData.receiverPhone;
    if (updateData.receiverDistrict) updateData.receiverRegion = updateData.receiverDistrict;

    await ParcelService.updateParcel(id as string, updateData);

    res.send({ success: true, message: 'Parcel updated successfully.' });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to update parcel.' });
  }
};

export const deleteParcel = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const email = req.user?.email as string;

    if (!ObjectId.isValid(String(id))) {
      return res.status(400).send({ success: false, message: 'Invalid parcel ID.' });
    }

    const parcel = await ParcelService.getParcelById(id as string);

    if (!parcel) return res.status(404).send({ success: false, message: 'Parcel not found.' });

    if (parcel.created_by !== email) {
      return res.status(403).send({
        success: false,
        message: 'Unauthorized to cancel this parcel.',
      });
    }

    if (parcel.delivery_status !== 'pending') {
      return res.status(400).send({
        success: false,
        message: 'Cannot cancel a parcel that is already assigned or in transit.',
      });
    }

    await ParcelService.deleteParcel(id as string);
    res.send({ success: true, message: 'Parcel cancelled successfully.' });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to cancel parcel.' });
  }
};

const ALLOWED_VEHICLES = ['bike', 'car', 'mini_pickup', 'large_pickup'] as const;

const authorizeRiderOrAdminParcelAction = async (
  id: string,
  email: string | undefined,
  expectedStatus: 'assigned' | 'on_the_way',
): Promise<
  | { error: { status: number; message: string }; riderScope?: never }
  | { error: null; riderScope?: { email: string; riderId?: ObjectId } }
> => {
  if (!email) {
    return { error: { status: 401, message: 'Unauthorized' } };
  }

  const currentUser = await usersCollection.findOne({ email });
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'superAdmin';
  if (!currentUser || (currentUser.role !== 'rider' && !isAdmin)) {
    return { error: { status: 403, message: 'Forbidden: Rider or admin access required.' } };
  }

  if (!ObjectId.isValid(String(id))) {
    return { error: { status: 400, message: 'Invalid parcel ID.' } };
  }

  const parcel = await ParcelService.getParcelById(id);
  if (!parcel) {
    return { error: { status: 404, message: 'Parcel not found' } };
  }

  let riderScope: { email: string; riderId?: ObjectId } | undefined;
  if (currentUser.role === 'rider') {
    const riderProfile = await ridersCollection.findOne({ email });
    const matchesEmail = parcel.assigned_rider_email === email;
    const matchesId =
      Boolean(riderProfile?._id) &&
      Boolean(parcel.assigned_rider_id) &&
      String(parcel.assigned_rider_id) === String(riderProfile?._id);

    if (!matchesEmail && !matchesId) {
      return { error: { status: 403, message: 'Forbidden: Parcel is not assigned to you.' } };
    }
    riderScope = {
      email,
      riderId: riderProfile?._id as ObjectId | undefined,
    };
  }

  if (parcel.delivery_status !== expectedStatus) {
    return {
      error: {
        status: 400,
        message: `Invalid parcel status transition from '${parcel.delivery_status || 'unknown'}'.`,
      },
    };
  }

  return { error: null, riderScope };
};

export const markPicked = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const email = req.user?.email;

    const auth = await authorizeRiderOrAdminParcelAction(id as string, email, 'assigned');
    if (auth.error) {
      return res.status(auth.error.status).send({ success: false, message: auth.error.message });
    }

    const result = await ParcelService.markPicked(id as string, auth.riderScope);

    if (result.modifiedCount === 0) {
      return res.status(409).send({
        success: false,
        message: 'Parcel status or assignment changed concurrently.',
      });
    }

    res.send({ success: true, message: 'Parcel picked up successfully.' });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to mark as picked' });
  }
};

export const bulkIngestParcels = async (req: Request, res: Response) => {
  try {
    const email = req.user?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: 'Unauthorized' });
    }

    const currentUser = await usersCollection.findOne({ email });
    const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'superAdmin';
    if (!currentUser || (currentUser.role !== 'merchant' && !isAdmin)) {
      return res.status(403).send({
        success: false,
        message: 'Forbidden: Merchant or admin access required.',
      });
    }

    const { parcels, merchantId } = req.body;
    if (!Array.isArray(parcels) || parcels.length === 0) {
      return res.status(400).send({ success: false, message: 'Invalid data format' });
    }

    let resolvedMerchantId: ObjectId | undefined;
    if (currentUser.role === 'merchant') {
      const merchantProfile = await merchantsCollection.findOne({ email });
      if (!merchantProfile) {
        return res.status(403).send({
          success: false,
          message: 'Forbidden: Merchant profile not found.',
        });
      }
      if (merchantId) {
        if (!ObjectId.isValid(String(merchantId))) {
          return res.status(400).send({ success: false, message: 'Invalid merchant ID.' });
        }
        if (String(merchantProfile._id) !== String(merchantId)) {
          return res.status(403).send({
            success: false,
            message: 'Forbidden: You cannot ingest parcels for another merchant.',
          });
        }
      }
      resolvedMerchantId = merchantProfile._id as ObjectId;
    } else if (merchantId) {
      if (!ObjectId.isValid(String(merchantId))) {
        return res.status(400).send({ success: false, message: 'Invalid merchant ID.' });
      }
      resolvedMerchantId = new ObjectId(String(merchantId));
    }

    const newParcels: Parcel[] = [];
    for (const p of parcels) {
      if (
        !p?.parcelName ||
        !p?.receiverName ||
        !p?.receiverPhone ||
        !p?.deliveryAddress ||
        !p?.receiverDistrict
      ) {
        return res.status(400).send({
          success: false,
          message: 'Missing required parcel fields in bulk payload.',
        });
      }

      const weightNum = Number(p.weight);
      if (!Number.isFinite(weightNum) || weightNum <= 0) {
        return res.status(400).send({
          success: false,
          message: 'Invalid parcel weight: must be a positive finite number.',
        });
      }

      const codNum = p.codAmount !== undefined ? Number(p.codAmount) : 0;
      if (!Number.isFinite(codNum) || codNum < 0) {
        return res.status(400).send({
          success: false,
          message: 'Invalid COD amount: must be a non-negative finite number.',
        });
      }

      const vehicle = p.requiredVehicle || 'bike';
      if (!ALLOWED_VEHICLES.includes(vehicle)) {
        return res.status(400).send({
          success: false,
          message: 'Invalid requiredVehicle.',
        });
      }

      const { totalCost, riderEarning, adminProfit } = await ParcelService.calculateCost(
        weightNum,
        vehicle,
      );

      newParcels.push({
        trackingId: `G2C-B-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
        parcelName: p.parcelName,
        parcelType: p.parcelType || 'Package',
        created_by: email,
        creation_date: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        weight: weightNum,
        parcelWeight: weightNum,
        receiverName: p.receiverName,
        receiverPhone: p.receiverPhone,
        receiverPhoneNumber: p.receiverPhone,
        deliveryAddress: p.deliveryAddress,
        receiverDistrict: p.receiverDistrict,
        receiverRegion: p.receiverDistrict,
        senderName: req.user?.name || 'Merchant',
        senderPhone: p.senderPhone || '',
        cost: totalCost,
        rider_earning: riderEarning,
        admin_profit: adminProfit,
        payment_status: 'unpaid' as const,
        delivery_status: 'pending' as const,
        requiredVehicle: vehicle,
        merchantId: resolvedMerchantId,
        codAmount: codNum,
      } as Parcel);
    }

    await ParcelService.bulkIngestParcels(newParcels, email);

    res.status(201).send({
      success: true,
      message: `${newParcels.length} parcels uploaded successfully.`,
    });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to process bulk upload' });
  }
};

export const markDelivered = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const email = req.user?.email;

    const auth = await authorizeRiderOrAdminParcelAction(id as string, email, 'on_the_way');
    if (auth.error) {
      return res.status(auth.error.status).send({ success: false, message: auth.error.message });
    }

    const result = await ParcelService.markDelivered(id as string, auth.riderScope);

    if (result.modifiedCount === 0) {
      return res.status(409).send({
        success: false,
        message: 'Parcel status or assignment changed concurrently.',
      });
    }

    res.send({ success: true, message: 'Parcel delivered successfully.' });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to mark as delivered' });
  }
};

export const getTrackingHistory = async (req: Request, res: Response) => {
  try {
    const { trackingId } = req.params;
    const updates = await ParcelService.getTrackingHistory(trackingId as string);

    if (updates.length === 0) {
      return res.status(404).send({
        success: false,
        message: 'No tracking history found for this ID.',
      });
    }

    res.send({ success: true, trackingId, history: updates });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch tracking info.' });
  }
};

export const getRecentTrackings = async (req: Request, res: Response) => {
  try {
    const recentUpdates = await ParcelService.getRecentTrackings();
    res.send({ success: true, history: recentUpdates });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch recent trackings' });
  }
};

export const addManualTrackingUpdate = async (req: Request, res: Response) => {
  try {
    const { trackingId, status, details, location } = req.body;

    if (!trackingId || !status || !details) {
      return res.status(400).send({ success: false, message: 'Missing required fields' });
    }

    const result = await ParcelService.addManualTrackingUpdate(
      trackingId,
      status,
      details,
      location,
    );
    res.status(201).send({
      success: true,
      message: 'Tracking update added.',
      id: (result as any)._id || (result as any).insertedId,
    });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Server error' });
  }
};

export const uploadImage = async (req: Request, res: Response) => {
  if (!req.file) {
    return res.status(400).send({
      success: false,
      message: 'No file uploaded or file type not supported',
    });
  }

  try {
    const url = await uploadToCloudinary(req.file, 'gram2city/parcels');
    res.send({ success: true, url });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to upload image' });
  }
};
