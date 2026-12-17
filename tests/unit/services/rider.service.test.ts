import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

vi.mock('../../../src/db/models', () => ({
  RiderModel: {
    create: vi.fn(),
    countDocuments: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    updateOne: vi.fn(),
  },
  ParcelModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
    aggregate: vi.fn(),
  },
  CashoutModel: {
    aggregate: vi.fn(),
    create: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  NotificationModel: {
    create: vi.fn(),
  },
  ReviewModel: {
    find: vi.fn(),
  },
  TrackingModel: {
    create: vi.fn(),
  },
}));

import { RiderService } from '../../../src/modules/rider/rider.service';
import {
  RiderModel,
  ParcelModel,
  CashoutModel,
  NotificationModel,
  ReviewModel,
  TrackingModel,
} from '../../../src/db/models';

describe('RiderService', () => {
  const riderId = new ObjectId();
  const parcelId = new ObjectId().toHexString();
  const riderEmail = 'rider@gram2city.com';

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('submitApplication', () => {
    it('creates a rider application via RiderModel.create', async () => {
      const app = { name: 'Kamal', email: riderEmail, phone: '01712345678', status: 'pending' as const };
      vi.mocked(RiderModel.create).mockResolvedValueOnce({ _id: riderId, ...app } as never);

      const res = await RiderService.submitApplication(app);

      expect(RiderModel.create).toHaveBeenCalledWith(app);
      expect(res).toMatchObject({ _id: riderId, email: riderEmail });
    });
  });

  describe('getAllRiders', () => {
    it('maps status="available" to status="approved" and applies pagination', async () => {
      const lean = vi.fn().mockResolvedValueOnce([{ email: riderEmail }]);
      const limit = vi.fn().mockReturnValueOnce({ lean });
      const skip = vi.fn().mockReturnValueOnce({ limit });
      vi.mocked(RiderModel.countDocuments).mockResolvedValueOnce(12);
      vi.mocked(RiderModel.find).mockReturnValueOnce({ skip } as never);

      const res = await RiderService.getAllRiders('available', 2, 5);

      expect(RiderModel.countDocuments).toHaveBeenCalledWith({ status: 'approved' });
      expect(RiderModel.find).toHaveBeenCalledWith({ status: 'approved' });
      expect(skip).toHaveBeenCalledWith(5);
      expect(limit).toHaveBeenCalledWith(5);
      expect(res).toEqual({ riders: [{ email: riderEmail }], totalItems: 12 });
    });

    it('uses empty query when status is omitted and explicit status when provided', async () => {
      const lean = vi.fn().mockResolvedValueOnce([]);
      const limit = vi.fn().mockReturnValueOnce({ lean });
      const skip = vi.fn().mockReturnValueOnce({ limit });
      vi.mocked(RiderModel.countDocuments).mockResolvedValueOnce(0);
      vi.mocked(RiderModel.find).mockReturnValueOnce({ skip } as never);

      await RiderService.getAllRiders(undefined, 1, 50);
      expect(RiderModel.find).toHaveBeenCalledWith({});

      const lean2 = vi.fn().mockResolvedValueOnce([]);
      const limit2 = vi.fn().mockReturnValueOnce({ lean: lean2 });
      const skip2 = vi.fn().mockReturnValueOnce({ limit: limit2 });
      vi.mocked(RiderModel.countDocuments).mockResolvedValueOnce(0);
      vi.mocked(RiderModel.find).mockReturnValueOnce({ skip: skip2 } as never);

      await RiderService.getAllRiders('pending', 1, 50);
      expect(RiderModel.find).toHaveBeenCalledWith({ status: 'pending' });
    });
  });

  describe('getRiderByEmail & getAssignedParcels', () => {
    it('getRiderByEmail returns lean rider or null', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({ lean } as never);

      await expect(RiderService.getRiderByEmail(riderEmail)).resolves.toBeNull();
      expect(RiderModel.findOne).toHaveBeenCalledWith({ email: riderEmail });
    });

    it('getAssignedParcels queries by assigned_rider_id and active delivery statuses', async () => {
      const lean = vi.fn().mockResolvedValueOnce([{ trackingId: 'G2C-1' }]);
      const sort = vi.fn().mockReturnValueOnce({ lean });
      vi.mocked(ParcelModel.find).mockReturnValueOnce({ sort } as never);

      const res = await RiderService.getAssignedParcels(riderId);

      expect(ParcelModel.find).toHaveBeenCalledWith({
        assigned_rider_id: riderId,
        delivery_status: { $in: ['assigned', 'on_the_way', 'delivered'] },
      });
      expect(sort).toHaveBeenCalledWith({ creation_date: -1 });
      expect(res).toEqual([{ trackingId: 'G2C-1' }]);
    });
  });

  describe('updateParcelDeliveryStatus (atomic transitions)', () => {
    it('returns 400 on invalid ObjectId or invalid delivery_status without DB calls', async () => {
      await expect(
        RiderService.updateParcelDeliveryStatus('bad-id', riderId, 'delivered'),
      ).resolves.toEqual({ success: false, statusCode: 400, message: 'Invalid parcel ID.' });

      await expect(
        RiderService.updateParcelDeliveryStatus(parcelId, riderId, 'cancelled'),
      ).resolves.toEqual({ success: false, statusCode: 400, message: 'Invalid delivery status.' });

      expect(ParcelModel.updateOne).not.toHaveBeenCalled();
    });

    it('returns 404 and performs no side effects when parcel is not assigned to rider', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 0 } as never);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);

      const res = await RiderService.updateParcelDeliveryStatus(parcelId, riderId, 'on_the_way');

      expect(res).toEqual({
        success: false,
        statusCode: 404,
        message: 'Parcel not assigned to you.',
      });
      expect(RiderModel.updateOne).not.toHaveBeenCalled();
      expect(TrackingModel.create).not.toHaveBeenCalled();
      expect(NotificationModel.create).not.toHaveBeenCalled();
    });

    it('returns 409 on repeated/stale transition and does NOT increment total_delivered or write tracking', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 0 } as never);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(parcelId),
          delivery_status: 'delivered',
        }),
      } as never);

      const res = await RiderService.updateParcelDeliveryStatus(parcelId, riderId, 'delivered');

      expect(ParcelModel.updateOne).toHaveBeenCalledWith(
        {
          _id: new ObjectId(parcelId),
          assigned_rider_id: riderId,
          delivery_status: 'on_the_way',
        },
        { $set: expect.objectContaining({ delivery_status: 'delivered' }) },
      );
      expect(res).toEqual({
        success: false,
        statusCode: 409,
        message: "Invalid parcel status transition from 'delivered'.",
      });
      expect(RiderModel.updateOne).not.toHaveBeenCalled();
      expect(TrackingModel.create).not.toHaveBeenCalled();
      expect(NotificationModel.create).not.toHaveBeenCalled();
    });

    it('atomically transitions assigned -> on_the_way without incrementing total_delivered', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(parcelId),
          trackingId: 'G2C-10',
          parcelName: 'Shoes',
          created_by: 'buyer@gram2city.com',
        }),
      } as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(NotificationModel.create).mockResolvedValueOnce({} as never);

      const res = await RiderService.updateParcelDeliveryStatus(parcelId, riderId, 'on_the_way');

      expect(ParcelModel.updateOne).toHaveBeenCalledWith(
        {
          _id: new ObjectId(parcelId),
          assigned_rider_id: riderId,
          delivery_status: 'assigned',
        },
        { $set: { delivery_status: 'on_the_way' } },
      );
      expect(RiderModel.updateOne).not.toHaveBeenCalled();
      expect(TrackingModel.create).toHaveBeenCalledTimes(1);
      expect(NotificationModel.create).toHaveBeenCalledTimes(1);
      expect(res).toEqual({ success: true, message: 'Status updated to on_the_way.' });
    });

    it('atomically transitions on_the_way -> delivered and increments total_delivered after update', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(parcelId),
          trackingId: 'G2C-11',
          parcelName: 'Phone',
          created_by: 'buyer@gram2city.com',
        }),
      } as never);
      vi.mocked(RiderModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(NotificationModel.create).mockResolvedValueOnce({} as never);

      const res = await RiderService.updateParcelDeliveryStatus(parcelId, riderId, 'delivered');

      expect(ParcelModel.updateOne).toHaveBeenCalledWith(
        {
          _id: new ObjectId(parcelId),
          assigned_rider_id: riderId,
          delivery_status: 'on_the_way',
        },
        {
          $set: expect.objectContaining({
            delivery_status: 'delivered',
            delivered_at: expect.any(String),
          }),
        },
      );
      expect(RiderModel.updateOne).toHaveBeenCalledWith(
        { _id: riderId },
        { $inc: { total_delivered: 1 } },
      );
      expect(res).toEqual({ success: true, message: 'Status updated to delivered.' });
    });

    it('propagates errors if TrackingModel or NotificationModel fails after parcel update', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(parcelId),
          trackingId: 'G2C-12',
          parcelName: 'Watch',
          created_by: 'buyer@gram2city.com',
        }),
      } as never);
      vi.mocked(TrackingModel.create).mockRejectedValueOnce(new Error('Tracking write failed'));

      await expect(
        RiderService.updateParcelDeliveryStatus(parcelId, riderId, 'on_the_way'),
      ).rejects.toThrow('Tracking write failed');
      expect(NotificationModel.create).not.toHaveBeenCalled();

      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(parcelId),
          trackingId: 'G2C-13',
          parcelName: 'Bag',
          created_by: 'buyer@gram2city.com',
        }),
      } as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(NotificationModel.create).mockRejectedValueOnce(new Error('Notification failed'));

      await expect(
        RiderService.updateParcelDeliveryStatus(parcelId, riderId, 'on_the_way'),
      ).rejects.toThrow('Notification failed');
    });
  });

  describe('getRiderReviews & getRiderStats', () => {
    it('getRiderReviews queries ReviewModel sorted by date desc', async () => {
      const lean = vi.fn().mockResolvedValueOnce([{ rating: 5 }]);
      const sort = vi.fn().mockReturnValueOnce({ lean });
      vi.mocked(ReviewModel.find).mockReturnValueOnce({ sort } as never);

      const res = await RiderService.getRiderReviews(riderEmail);

      expect(ReviewModel.find).toHaveBeenCalledWith({ rider_email: riderEmail });
      expect(sort).toHaveBeenCalledWith({ date: -1 });
      expect(res).toEqual([{ rating: 5 }]);
    });

    it('getRiderStats combines ParcelModel aggregation and RiderModel profile with zero fallbacks', async () => {
      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([
        { totalEarnings: 450, totalDelivered: 6 },
      ] as never);
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({ total_delivered: 8, average_rating: 4.8 }),
      } as never);

      await expect(RiderService.getRiderStats(riderEmail)).resolves.toEqual({
        totalEarnings: 450,
        totalDelivered: 8,
        averageRating: 4.8,
      });

      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([] as never);
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);

      await expect(RiderService.getRiderStats('new@gram2city.com')).resolves.toEqual({
        totalEarnings: 0,
        totalDelivered: 0,
        averageRating: 0,
      });
    });
  });

  describe('requestPayout (validation, idempotency & fenced reservation)', () => {
    const idempotencyKey = '11111111-1111-4111-8111-111111111111';

    it.each(['600', NaN, Infinity, -Infinity, 0, -50, 499, 500.123])(
      'rejects invalid amount %p independently in service without DB calls',
      async (badAmount) => {
        const res = await RiderService.requestPayout(
          riderEmail,
          badAmount as number,
          idempotencyKey,
        );

        expect(res).toEqual({
          success: false,
          statusCode: 400,
          message: 'Invalid payout amount. Minimum payout is 500 BDT with up to 2 decimal places.',
        });
        expect(RiderModel.findOne).not.toHaveBeenCalled();
        expect(CashoutModel.create).not.toHaveBeenCalled();
      },
    );

    it('rejects missing or invalid idempotencyKey without DB calls', async () => {
      const res = await RiderService.requestPayout(riderEmail, 500, 'short');
      expect(res).toEqual({
        success: false,
        statusCode: 400,
        message: 'Valid Idempotency-Key header is required.',
      });
      expect(RiderModel.findOne).not.toHaveBeenCalled();
    });

    it('returns 404 when rider does not exist', async () => {
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);

      const res = await RiderService.requestPayout('missing@gram2city.com', 500, idempotencyKey);

      expect(res).toEqual({ success: false, statusCode: 404, message: 'Rider not found' });
      expect(CashoutModel.create).not.toHaveBeenCalled();
    });

    it.each(['pending', 'rejected'] as const)(
      'independently rejects %s rider profile with 403',
      async (status) => {
        vi.mocked(RiderModel.findOne).mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status }),
        } as never);

        const res = await RiderService.requestPayout(riderEmail, 500, idempotencyKey);

        expect(res).toEqual({
          success: false,
          statusCode: 403,
          message: 'Rider account is not approved for payouts.',
        });
        expect(CashoutModel.create).not.toHaveBeenCalled();
      },
    );

    it.each(['pending', 'approved'] as const)(
      'returns existing success for repeated idempotency key with same amount when status is %s',
      async (existingStatus) => {
        vi.mocked(RiderModel.findOne).mockReturnValueOnce({
          lean: vi
            .fn()
            .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
        } as never);
        vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({
            _id: new ObjectId(),
            rider_email: riderEmail,
            idempotency_key: idempotencyKey,
            amount: 500,
            status: existingStatus,
          }),
        } as never);

        const res = await RiderService.requestPayout(riderEmail, 500, idempotencyKey);

        expect(res).toEqual({
          success: true,
          message: 'Payout request submitted successfully.',
        });
        expect(CashoutModel.create).not.toHaveBeenCalled();
      },
    );

    it('returns 409 when same idempotency key is reused with a different amount', async () => {
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(),
          rider_email: riderEmail,
          idempotency_key: idempotencyKey,
          amount: 500,
          status: 'pending',
        }),
      } as never);

      const res = await RiderService.requestPayout(riderEmail, 700, idempotencyKey);

      expect(res).toEqual({
        success: false,
        statusCode: 409,
        message: 'Idempotency key already used with a different payout amount.',
      });
      expect(CashoutModel.create).not.toHaveBeenCalled();
    });

    it('returns 409 when same idempotency key has an unexpired initializing reservation', async () => {
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(),
          rider_email: riderEmail,
          idempotency_key: idempotencyKey,
          amount: 500,
          status: 'initializing',
          reservation_expires_at: new Date(Date.now() + 20_000),
        }),
      } as never);

      const res = await RiderService.requestPayout(riderEmail, 500, idempotencyKey);

      expect(res).toEqual({
        success: false,
        statusCode: 409,
        message: 'A payout request is already in progress. Please try again.',
      });
      expect(CashoutModel.create).not.toHaveBeenCalled();
    });

    it('returns 409 terminal error when same idempotency key already ended in aborted or rejected', async () => {
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(),
          rider_email: riderEmail,
          idempotency_key: idempotencyKey,
          amount: 500,
          status: 'aborted',
        }),
      } as never);

      const res = await RiderService.requestPayout(riderEmail, 500, idempotencyKey);

      expect(res).toEqual({
        success: false,
        statusCode: 409,
        message: "Payout request with this idempotency key already ended with status 'aborted'.",
      });
      expect(CashoutModel.create).not.toHaveBeenCalled();
    });

    it('reclaims expired initializing reservation on same key and commits cleanly', async () => {
      const expiredId = new ObjectId();
      const newId = new ObjectId();
      const expiredAt = new Date(Date.now() - 5000);

      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: expiredId,
          rider_email: riderEmail,
          idempotency_key: idempotencyKey,
          amount: 500,
          status: 'initializing',
          reservation_expires_at: expiredAt,
        }),
      } as never);
      vi.mocked(CashoutModel.updateOne)
        .mockResolvedValueOnce({ modifiedCount: 1 } as never) // reclaim expired
        .mockResolvedValueOnce({ modifiedCount: 1 } as never); // commit new
      vi.mocked(CashoutModel.create).mockResolvedValueOnce({ _id: newId } as never);
      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([{ total: 1000 }] as never);
      vi.mocked(CashoutModel.aggregate).mockResolvedValueOnce([] as never);

      const res = await RiderService.requestPayout(riderEmail, 500, idempotencyKey);

      expect(res).toEqual({ success: true, message: 'Payout request submitted successfully.' });
      expect(CashoutModel.updateOne).toHaveBeenNthCalledWith(
        1,
        {
          _id: expiredId,
          status: 'initializing',
          reservation_expires_at: expiredAt,
        },
        {
          $set: { status: 'aborted', processed_at: expect.any(String) },
          $unset: { idempotency_key: 1 },
        },
      );
    });

    it('resolves duplicate-key race on idempotency_key by re-reading existing record', async () => {
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne)
        .mockReturnValueOnce({ lean: vi.fn().mockResolvedValueOnce(null) } as never)
        .mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({
            _id: new ObjectId(),
            rider_email: riderEmail,
            idempotency_key: idempotencyKey,
            amount: 500,
            status: 'pending',
          }),
        } as never);
      vi.mocked(CashoutModel.create).mockRejectedValueOnce({ code: 11000 });

      const res = await RiderService.requestPayout(riderEmail, 500, idempotencyKey);

      expect(res).toEqual({ success: true, message: 'Payout request submitted successfully.' });
    });

    it('scopes idempotency lookup by rider_email so different riders can use the same key', async () => {
      const otherRider = 'other@gram2city.com';
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Rahim', email: otherRider, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);
      vi.mocked(CashoutModel.create).mockResolvedValueOnce({ _id: new ObjectId() } as never);
      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([{ total: 1000 }] as never);
      vi.mocked(CashoutModel.aggregate).mockResolvedValueOnce([] as never);
      vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const res = await RiderService.requestPayout(otherRider, 500, idempotencyKey);

      expect(CashoutModel.findOne).toHaveBeenCalledWith({
        rider_email: otherRider,
        idempotency_key: idempotencyKey,
      });
      expect(res).toEqual({ success: true, message: 'Payout request submitted successfully.' });
    });

    it('rejects payout when amount exceeds available balance and aborts only its own reservation', async () => {
      const reservationId = new ObjectId();
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);
      vi.mocked(CashoutModel.create).mockResolvedValueOnce({ _id: reservationId } as never);
      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([{ total: 1000 }] as never);
      vi.mocked(CashoutModel.aggregate).mockResolvedValueOnce([{ total: 600 }] as never);
      vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const res = await RiderService.requestPayout(riderEmail, 500, idempotencyKey);

      expect(res).toEqual({
        success: false,
        statusCode: 400,
        message: 'Insufficient balance.',
      });

      const createdToken = (
        vi.mocked(CashoutModel.create).mock.calls[0][0] as { reservation_token: string }
      ).reservation_token;
      expect(CashoutModel.updateOne).toHaveBeenCalledTimes(1);
      expect(CashoutModel.updateOne).toHaveBeenCalledWith(
        {
          _id: reservationId,
          status: 'initializing',
          reservation_token: createdToken,
        },
        {
          $set: {
            status: 'aborted',
            processed_at: expect.any(String),
          },
        },
      );
    });

    it('prevents two concurrent requests from committing duplicate payouts (mocked unit test)', async () => {
      const reservationId = new ObjectId();
      vi.mocked(RiderModel.findOne).mockReturnValue({
        lean: vi.fn().mockResolvedValue({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne)
        .mockReturnValueOnce({ lean: vi.fn().mockResolvedValueOnce(null) } as never)
        .mockReturnValueOnce({ lean: vi.fn().mockResolvedValueOnce(null) } as never)
        .mockReturnValueOnce({ lean: vi.fn().mockResolvedValueOnce(null) } as never)
        .mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({
            _id: reservationId,
            status: 'initializing',
            reservation_expires_at: new Date(Date.now() + 20_000),
          }),
        } as never);
      vi.mocked(CashoutModel.create)
        .mockResolvedValueOnce({ _id: reservationId } as never)
        .mockRejectedValueOnce({ code: 11000 });
      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([{ total: 1000 }] as never);
      vi.mocked(CashoutModel.aggregate).mockResolvedValueOnce([] as never);
      vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const [res1, res2] = await Promise.all([
        RiderService.requestPayout(riderEmail, 800, '11111111-1111-4111-8111-111111111111'),
        RiderService.requestPayout(riderEmail, 800, '22222222-2222-4222-8222-222222222222'),
      ]);

      expect([res1.success, res2.success].sort()).toEqual([false, true]);
      expect(res2).toEqual({
        success: false,
        statusCode: 409,
        message: 'A payout request is already in progress. Please try again.',
      });
      expect(CashoutModel.updateOne).toHaveBeenCalledTimes(1);
    });

    it('fails fenced commit with 409 when Request A pauses past expiry and Request B reclaims it', async () => {
      const staleId = new ObjectId();
      const reclaimedId = new ObjectId();
      const staleExpiry = new Date(Date.now() - 1000);

      vi.mocked(RiderModel.findOne).mockReturnValue({
        lean: vi.fn().mockResolvedValue({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne)
        .mockReturnValueOnce({ lean: vi.fn().mockResolvedValueOnce(null) } as never)
        .mockReturnValueOnce({ lean: vi.fn().mockResolvedValueOnce(null) } as never)
        .mockReturnValueOnce({ lean: vi.fn().mockResolvedValueOnce(null) } as never)
        .mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({
            _id: staleId,
            status: 'initializing',
            reservation_expires_at: staleExpiry,
          }),
        } as never);

      vi.mocked(CashoutModel.create)
        .mockResolvedValueOnce({ _id: staleId } as never)
        .mockRejectedValueOnce({ code: 11000 })
        .mockResolvedValueOnce({ _id: reclaimedId } as never);

      let releaseA!: () => void;
      const pauseA = new Promise<void>((resolve) => {
        releaseA = resolve;
      });
      vi.mocked(ParcelModel.aggregate)
        .mockImplementationOnce((async () => {
          await pauseA;
          return [{ total: 1000 }];
        }) as never)
        .mockResolvedValueOnce([{ total: 1000 }] as never);

      vi.mocked(CashoutModel.aggregate)
        .mockResolvedValueOnce([] as never)
        .mockResolvedValueOnce([] as never);

      vi.mocked(CashoutModel.updateOne)
        .mockResolvedValueOnce({ modifiedCount: 1 } as never)
        .mockResolvedValueOnce({ modifiedCount: 1 } as never)
        .mockResolvedValueOnce({ modifiedCount: 0 } as never);

      const promiseA = RiderService.requestPayout(
        riderEmail,
        800,
        '11111111-1111-4111-8111-111111111111',
      );
      const resB = await RiderService.requestPayout(
        riderEmail,
        800,
        '22222222-2222-4222-8222-222222222222',
      );
      releaseA();
      const resA = await promiseA;

      expect(resB).toEqual({ success: true, message: 'Payout request submitted successfully.' });
      expect(resA).toEqual({
        success: false,
        statusCode: 409,
        message: 'Payout reservation expired or was superseded. Please try again.',
      });
    });

    it('counts all committed statuses via $nin [rejected, aborted, initializing] and commits pending', async () => {
      const reservationId = new ObjectId();
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);
      vi.mocked(CashoutModel.create).mockResolvedValueOnce({ _id: reservationId } as never);
      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([{ total: 1200 }] as never);
      vi.mocked(CashoutModel.aggregate).mockResolvedValueOnce([{ total: 500 }] as never);
      vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const res = await RiderService.requestPayout(riderEmail, 700, idempotencyKey);
      const createdToken = (
        vi.mocked(CashoutModel.create).mock.calls[0][0] as { reservation_token: string }
      ).reservation_token;

      expect(CashoutModel.aggregate).toHaveBeenCalledWith([
        {
          $match: {
            rider_email: riderEmail,
            status: { $nin: ['rejected', 'aborted', 'initializing'] },
          },
        },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]);
      expect(CashoutModel.updateOne).toHaveBeenCalledWith(
        {
          _id: reservationId,
          status: 'initializing',
          reservation_token: createdToken,
        },
        {
          $set: {
            status: 'pending',
            requested_at: expect.any(String),
          },
          $unset: {
            reservation_expires_at: 1,
          },
        },
      );
      expect(res).toEqual({ success: true, message: 'Payout request submitted successfully.' });
    });

    it('aborts reservation by token and propagates error when CashoutModel.aggregate fails', async () => {
      const reservationId = new ObjectId();
      vi.mocked(RiderModel.findOne).mockReturnValueOnce({
        lean: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Kamal', email: riderEmail, status: 'approved' }),
      } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);
      vi.mocked(CashoutModel.create).mockResolvedValueOnce({ _id: reservationId } as never);
      vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([{ total: 1000 }] as never);
      vi.mocked(CashoutModel.aggregate).mockRejectedValueOnce(new Error('Cashout aggregate error'));
      vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      await expect(RiderService.requestPayout(riderEmail, 500, idempotencyKey)).rejects.toThrow(
        'Cashout aggregate error',
      );
      const createdToken = (
        vi.mocked(CashoutModel.create).mock.calls[0][0] as { reservation_token: string }
      ).reservation_token;
      expect(CashoutModel.updateOne).toHaveBeenCalledWith(
        {
          _id: reservationId,
          status: 'initializing',
          reservation_token: createdToken,
        },
        {
          $set: {
            status: 'aborted',
            processed_at: expect.any(String),
          },
        },
      );
    });
  });
});
