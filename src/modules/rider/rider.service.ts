import { ObjectId } from 'mongodb';
import { randomUUID } from 'crypto';
import {
  RiderModel,
  ParcelModel,
  CashoutModel,
  NotificationModel,
  ReviewModel,
  TrackingModel,
} from '../../db/models';
import { Rider, Cashout } from './rider.interface';
import { Parcel } from '../parcel/parcel.interface';

export class RiderService {
  static async submitApplication(application: Omit<Rider, '_id'>) {
    return RiderModel.create(application);
  }

  static async getAllRiders(status?: string, pageNum: number = 1, sizeNum: number = 50) {
    const query: any = {};
    if (status === 'available') {
      query.status = 'approved';
    } else if (status) {
      query.status = status;
    }

    const totalItems = await RiderModel.countDocuments(query);
    const riders = (await RiderModel.find(query)
      .skip((pageNum - 1) * sizeNum)
      .limit(sizeNum)
      .lean()) as unknown as Rider[];

    return { riders, totalItems };
  }

  static async getRiderByEmail(email: string): Promise<Rider | null> {
    return RiderModel.findOne({ email }).lean() as unknown as Rider | null;
  }

  static async getAssignedParcels(riderId: ObjectId): Promise<Parcel[]> {
    return ParcelModel.find({
      assigned_rider_id: riderId,
      delivery_status: { $in: ['assigned', 'on_the_way', 'delivered'] },
    })
      .sort({ creation_date: -1 })
      .lean() as unknown as Parcel[];
  }

  static async updateParcelDeliveryStatus(id: string, riderId: ObjectId, delivery_status: string) {
    if (!ObjectId.isValid(String(id))) {
      return { success: false, statusCode: 400, message: 'Invalid parcel ID.' };
    }

    if (delivery_status !== 'on_the_way' && delivery_status !== 'delivered') {
      return { success: false, statusCode: 400, message: 'Invalid delivery status.' };
    }

    const expectedPrevStatus = delivery_status === 'on_the_way' ? 'assigned' : 'on_the_way';
    const parcelObjectId = new ObjectId(String(id));

    const updateFields: any = { delivery_status };
    if (delivery_status === 'delivered') {
      updateFields.delivered_at = new Date().toISOString();
    }

    // Atomic conditional update: enforces assignment AND expected previous status
    const updateResult = await ParcelModel.updateOne(
      {
        _id: parcelObjectId,
        assigned_rider_id: riderId,
        delivery_status: expectedPrevStatus,
      },
      { $set: updateFields },
    );

    if (updateResult.modifiedCount === 0) {
      const existingParcel = await ParcelModel.findOne({
        _id: parcelObjectId,
        assigned_rider_id: riderId,
      }).lean();

      if (!existingParcel) {
        return { success: false, statusCode: 404, message: 'Parcel not assigned to you.' };
      }

      return {
        success: false,
        statusCode: 409,
        message: `Invalid parcel status transition from '${existingParcel.delivery_status || 'unknown'}'.`,
      };
    }

    const parcel = await ParcelModel.findOne({ _id: parcelObjectId }).lean();

    if (delivery_status === 'delivered') {
      // Increment rider delivered count ONLY after the atomic status transition succeeds
      await RiderModel.updateOne({ _id: riderId }, { $inc: { total_delivered: 1 } });
    }

    const statusMsg = delivery_status === 'delivered' ? 'delivered successfully' : 'now on the way';
    if (parcel) {
      await TrackingModel.create({
        trackingId: parcel.trackingId,
        status: delivery_status,
        details: `Parcel has been ${statusMsg}.`,
        location: 'Transit Center',
        time: new Date().toISOString(),
      });

      await NotificationModel.create({
        email: parcel.created_by,
        message: `Status Update: Your parcel "${parcel.parcelName}" is ${statusMsg}!`,
        time: new Date().toISOString(),
        isRead: false,
        type: 'status_update',
      });
    }

    return { success: true, message: `Status updated to ${delivery_status}.` };
  }

  static async getRiderReviews(email: string): Promise<any[]> {
    return ReviewModel.find({ rider_email: email }).sort({ date: -1 }).lean();
  }

  static async getRiderStats(email: string) {
    const deliveryStats = await ParcelModel.aggregate([
      {
        $match: { assigned_rider_email: email, delivery_status: 'delivered' },
      },
      {
        $group: {
          _id: null,
          totalEarnings: { $sum: '$rider_earning' },
          totalDelivered: { $sum: 1 },
        },
      },
    ]);

    const rider = await this.getRiderByEmail(email);

    return {
      totalEarnings: deliveryStats[0]?.totalEarnings || 0,
      totalDelivered: rider?.total_delivered || deliveryStats[0]?.totalDelivered || 0,
      averageRating: rider?.average_rating || 0,
    };
  }

  static async requestPayout(email: string, amount: number, idempotencyKey: string) {
    if (
      typeof amount !== 'number' ||
      !Number.isFinite(amount) ||
      amount < 500 ||
      Math.abs(amount * 100 - Math.round(amount * 100)) >= 1e-9
    ) {
      return {
        success: false,
        statusCode: 400,
        message: 'Invalid payout amount. Minimum payout is 500 BDT with up to 2 decimal places.',
      };
    }

    const normalizedKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
    if (normalizedKey.length < 8 || normalizedKey.length > 128) {
      return {
        success: false,
        statusCode: 400,
        message: 'Valid Idempotency-Key header is required.',
      };
    }

    const rider = await this.getRiderByEmail(email);
    if (!rider) {
      return { success: false, statusCode: 404, message: 'Rider not found' };
    }
    if (rider.status !== 'approved') {
      return {
        success: false,
        statusCode: 403,
        message: 'Rider account is not approved for payouts.',
      };
    }

    const reclaimExpiredInitializing = async (existingInit: Cashout) => {
      const isExpired =
        existingInit.reservation_expires_at != null &&
        new Date(existingInit.reservation_expires_at).getTime() <= Date.now();
      if (!isExpired) return false;

      const reclaimResult = await CashoutModel.updateOne(
        {
          _id: existingInit._id,
          status: 'initializing',
          reservation_expires_at: existingInit.reservation_expires_at,
        },
        {
          $set: {
            status: 'aborted',
            processed_at: new Date().toISOString(),
          },
          $unset: {
            idempotency_key: 1,
          },
        },
      );
      return reclaimResult.modifiedCount === 1;
    };

    const resolveExistingIdempotency = async (existing: Cashout) => {
      if (existing.amount !== Number(amount)) {
        return {
          done: true as const,
          response: {
            success: false,
            statusCode: 409,
            message: 'Idempotency key already used with a different payout amount.',
          },
        };
      }

      if (existing.status === 'pending' || existing.status === 'approved') {
        return {
          done: true as const,
          response: {
            success: true,
            message: 'Payout request submitted successfully.',
          },
        };
      }

      if (existing.status === 'rejected' || existing.status === 'aborted') {
        return {
          done: true as const,
          response: {
            success: false,
            statusCode: 409,
            message: `Payout request with this idempotency key already ended with status '${existing.status}'.`,
          },
        };
      }

      // existing.status === 'initializing'
      const reclaimed = await reclaimExpiredInitializing(existing);
      if (reclaimed) {
        return { done: false as const };
      }

      return {
        done: true as const,
        response: {
          success: false,
          statusCode: 409,
          message: 'A payout request is already in progress. Please try again.',
        },
      };
    };

    const existingByKey = (await CashoutModel.findOne({
      rider_email: email,
      idempotency_key: normalizedKey,
    }).lean()) as Cashout | null;

    if (existingByKey) {
      const resolved = await resolveExistingIdempotency(existingByKey);
      if (resolved.done) {
        return resolved.response;
      }
    }

    const PAYOUT_RESERVATION_TTL_MS = 30_000;
    const reservationToken = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PAYOUT_RESERVATION_TTL_MS);

    const createReservation = () =>
      CashoutModel.create({
        rider_email: email,
        rider_name: rider.name,
        amount: Number(amount),
        status: 'initializing' as const,
        idempotency_key: normalizedKey,
        reservation_token: reservationToken,
        reservation_expires_at: expiresAt,
        requested_at: now.toISOString(),
      });

    let reservation: Awaited<ReturnType<typeof createReservation>> | null = null;
    try {
      reservation = await createReservation();
    } catch (err: unknown) {
      if ((err as { code?: number })?.code !== 11000) {
        throw err;
      }

      // Check if duplicate-key race was on (rider_email, idempotency_key)
      const racedByKey = (await CashoutModel.findOne({
        rider_email: email,
        idempotency_key: normalizedKey,
      }).lean()) as Cashout | null;

      if (racedByKey) {
        const resolved = await resolveExistingIdempotency(racedByKey);
        if (resolved.done) {
          return resolved.response;
        }
        try {
          reservation = await createReservation();
        } catch (retryErr: unknown) {
          if ((retryErr as { code?: number })?.code !== 11000) {
            throw retryErr;
          }
        }
      } else {
        // Duplicate-key conflict on uniq_rider_initializing_cashout from another key
        const existingInit = (await CashoutModel.findOne({
          rider_email: email,
          status: 'initializing',
        }).lean()) as Cashout | null;

        if (existingInit && (await reclaimExpiredInitializing(existingInit))) {
          try {
            reservation = await createReservation();
          } catch (retryErr: unknown) {
            if ((retryErr as { code?: number })?.code !== 11000) {
              throw retryErr;
            }
          }
        }
      }
    }

    if (!reservation) {
      return {
        success: false,
        statusCode: 409,
        message: 'A payout request is already in progress. Please try again.',
      };
    }

    const abortOwnReservation = () =>
      CashoutModel.updateOne(
        {
          _id: reservation._id,
          status: 'initializing',
          reservation_token: reservationToken,
        },
        {
          $set: {
            status: 'aborted',
            processed_at: new Date().toISOString(),
          },
        },
      );

    try {
      // Calculate actual earnings minus all committed cashouts (excludes rejected, aborted, and initializing)
      const deliveryStats = await ParcelModel.aggregate([
        {
          $match: { assigned_rider_email: email, delivery_status: 'delivered' },
        },
        { $group: { _id: null, total: { $sum: '$rider_earning' } } },
      ]);

      const cashedOut = await CashoutModel.aggregate([
        {
          $match: {
            rider_email: email,
            status: { $nin: ['rejected', 'aborted', 'initializing'] },
          },
        },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]);

      const available = (deliveryStats[0]?.total || 0) - (cashedOut[0]?.total || 0);

      if (amount > available) {
        await abortOwnReservation();
        return { success: false, statusCode: 400, message: 'Insufficient balance.' };
      }

      // Fenced commit: only transitions if this caller's initializing reservation is still active
      const commitResult = await CashoutModel.updateOne(
        {
          _id: reservation._id,
          status: 'initializing',
          reservation_token: reservationToken,
        },
        {
          $set: {
            status: 'pending',
            requested_at: new Date().toISOString(),
          },
          $unset: {
            reservation_expires_at: 1,
          },
        },
      );

      if (commitResult.modifiedCount !== 1) {
        return {
          success: false,
          statusCode: 409,
          message: 'Payout reservation expired or was superseded. Please try again.',
        };
      }

      return { success: true, message: 'Payout request submitted successfully.' };
    } catch (err) {
      await abortOwnReservation().catch(() => {});
      throw err;
    }
  }
}
