import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { ObjectId } from 'mongodb';

vi.mock('../../../src/modules/rider/rider.service', () => ({
  RiderService: {
    submitApplication: vi.fn(),
    getAllRiders: vi.fn(),
    getRiderByEmail: vi.fn(),
    getAssignedParcels: vi.fn(),
    updateParcelDeliveryStatus: vi.fn(),
    getRiderReviews: vi.fn(),
    getRiderStats: vi.fn(),
    requestPayout: vi.fn(),
  },
}));

vi.mock('../../../src/socket/socket', () => ({
  io: { emit: vi.fn() },
}));

import {
  submitApplication,
  getAllRiders,
  getAssignedParcels,
  updateParcelDeliveryStatus,
  getRiderReviews,
  getRiderStats,
  requestPayout,
} from '../../../src/modules/rider/rider.controller';
import { RiderService } from '../../../src/modules/rider/rider.service';
import {
  riderApplicationSchema,
  updateParcelDeliveryStatusSchema,
  requestPayoutSchema,
} from '../../../src/modules/rider/rider.schema';
import { io } from '../../../src/socket/socket';

const createMockRes = () => {
  const res = {
    status: vi.fn(),
    send: vi.fn(),
  };
  res.status.mockReturnValue(res);
  res.send.mockReturnValue(res);
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  };
};

describe('RiderController', () => {
  const riderObjectId = new ObjectId();
  const parcelId = new ObjectId().toHexString();
  const riderEmail = 'rider@gram2city.com';

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('Zod schemas', () => {
    it('riderApplicationSchema validates valid applications and rejects invalid fields', () => {
      expect(
        riderApplicationSchema.safeParse({
          body: {
            name: 'Kamal',
            email: riderEmail,
            phone: '01712345678',
            nid: '1234567890',
            age: '25',
            bikeBrand: 'Yamaha',
            bikeRegNo: 'DHK-12345',
            region: 'Dhaka',
            district: 'Dhaka',
          },
        }).success,
      ).toBe(true);

      expect(
        riderApplicationSchema.safeParse({
          body: { name: 'K', email: 'bad', phone: '123', nid: '123', age: 15 },
        }).success,
      ).toBe(false);
    });

    it('updateParcelDeliveryStatusSchema allows only on_the_way and delivered', () => {
      expect(
        updateParcelDeliveryStatusSchema.safeParse({ body: { delivery_status: 'on_the_way' } })
          .success,
      ).toBe(true);
      expect(
        updateParcelDeliveryStatusSchema.safeParse({ body: { delivery_status: 'delivered' } })
          .success,
      ).toBe(true);
      expect(
        updateParcelDeliveryStatusSchema.safeParse({ body: { delivery_status: 'cancelled' } })
          .success,
      ).toBe(false);
    });

    it('requestPayoutSchema enforces Idempotency-Key header and finite JSON numbers >= 500 with <= 2 decimals', () => {
      const headers = { 'idempotency-key': '11111111-1111-4111-8111-111111111111' };
      expect(requestPayoutSchema.safeParse({ headers, body: { amount: 500 } }).success).toBe(true);
      expect(requestPayoutSchema.safeParse({ headers, body: { amount: 500.25 } }).success).toBe(true);
      expect(requestPayoutSchema.safeParse({ headers: {}, body: { amount: 500 } }).success).toBe(false);
      expect(requestPayoutSchema.safeParse({ headers: { 'idempotency-key': 'short' }, body: { amount: 500 } }).success).toBe(false);
      expect(requestPayoutSchema.safeParse({ headers, body: { amount: '600' } }).success).toBe(false);
      expect(requestPayoutSchema.safeParse({ headers, body: { amount: 499 } }).success).toBe(false);
      expect(requestPayoutSchema.safeParse({ headers, body: { amount: 500.123 } }).success).toBe(false);
    });
  });

  describe('submitApplication', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = createMockRes();
      await submitApplication({ body: {} } as Request, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(RiderService.submitApplication).not.toHaveBeenCalled();
    });

    it('rejects spoofed email mismatching authenticated user with 403', async () => {
      const res = createMockRes();
      await submitApplication(
        {
          user: { email: riderEmail },
          body: { name: 'Kamal', email: 'other@gram2city.com' },
        } as unknown as Request,
        res,
      );
      expect(res.status).toHaveBeenCalledWith(403);
      expect(RiderService.submitApplication).not.toHaveBeenCalled();
    });

    it('rejects duplicate application with 409 (pre-check and concurrent 11000)', async () => {
      vi.mocked(RiderService.getRiderByEmail).mockResolvedValueOnce({ email: riderEmail } as never);
      const resDup = createMockRes();
      await submitApplication(
        { user: { email: riderEmail }, body: { name: 'Kamal', email: riderEmail } } as unknown as Request,
        resDup,
      );
      expect(resDup.status).toHaveBeenCalledWith(409);
      expect(RiderService.submitApplication).not.toHaveBeenCalled();

      vi.mocked(RiderService.getRiderByEmail).mockResolvedValueOnce(null);
      vi.mocked(RiderService.submitApplication).mockRejectedValueOnce({ code: 11000 });
      const resRace = createMockRes();
      await submitApplication(
        { user: { email: riderEmail }, body: { name: 'Kamal', email: riderEmail } } as unknown as Request,
        resRace,
      );
      expect(resRace.status).toHaveBeenCalledWith(409);
    });

    it('strips privileged fields, derives email from auth, emits socket event, and returns 201', async () => {
      vi.mocked(RiderService.getRiderByEmail).mockResolvedValueOnce(null);
      vi.mocked(RiderService.submitApplication).mockResolvedValueOnce({
        _id: riderObjectId,
      } as never);

      const req = {
        user: { email: riderEmail },
        body: {
          name: 'Kamal',
          district: 'Dhaka',
          status: 'approved',
          total_delivered: 999,
          role: 'admin',
        },
      } as unknown as Request;
      const res = createMockRes();

      await submitApplication(req, res);

      const submittedArg = vi.mocked(RiderService.submitApplication).mock.calls[0][0] as unknown as Record<
        string,
        unknown
      >;
      expect(submittedArg.email).toBe(riderEmail);
      expect(submittedArg.status).toBe('pending');
      expect(submittedArg.total_delivered).toBeUndefined();
      expect(submittedArg.role).toBeUndefined();
      expect(io.emit).toHaveBeenCalledWith('new_rider_application', {
        name: 'Kamal',
        email: riderEmail,
        district: 'Dhaka',
      });
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.send).toHaveBeenCalledWith({ success: true, insertedId: riderObjectId });
    });

    it('returns 500 when submitApplication throws unexpected error', async () => {
      vi.mocked(RiderService.getRiderByEmail).mockRejectedValueOnce(new Error('DB error'));
      const res = createMockRes();

      await submitApplication({ user: { email: riderEmail }, body: {} } as unknown as Request, res);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe('getAllRiders', () => {
    it('returns riders with computed pagination metadata', async () => {
      vi.mocked(RiderService.getAllRiders).mockResolvedValueOnce({
        riders: [{ email: riderEmail }] as never,
        totalItems: 25,
      });
      const req = {
        query: { status: 'approved', page: '2', size: '10' },
      } as unknown as Request;
      const res = createMockRes();

      await getAllRiders(req, res);

      expect(RiderService.getAllRiders).toHaveBeenCalledWith('approved', 2, 10);
      expect(res.send).toHaveBeenCalledWith({
        status: 'success',
        data: [{ email: riderEmail }],
        pagination: {
          totalItems: 25,
          totalPages: 3,
          currentPage: 2,
          limit: 10,
          hasNextPage: true,
          hasPrevPage: true,
        },
      });
    });

    it('returns 500 when getAllRiders throws', async () => {
      vi.mocked(RiderService.getAllRiders).mockRejectedValueOnce(new Error('DB fail'));
      const res = createMockRes();

      await getAllRiders({ query: {} } as Request, res);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe('getAssignedParcels & updateParcelDeliveryStatus', () => {
    it('getAssignedParcels returns 404 when missing and 500 on DB error', async () => {
      vi.mocked(RiderService.getRiderByEmail).mockResolvedValueOnce(null);
      const res404 = createMockRes();
      await getAssignedParcels({ user: { email: riderEmail } } as unknown as Request, res404);
      expect(res404.status).toHaveBeenCalledWith(404);
      expect(RiderService.getAssignedParcels).not.toHaveBeenCalled();

      vi.mocked(RiderService.getRiderByEmail).mockRejectedValueOnce(new Error('DB fail'));
      const res500 = createMockRes();
      await getAssignedParcels({ user: { email: riderEmail } } as unknown as Request, res500);
      expect(res500.status).toHaveBeenCalledWith(500);
    });

    it('getAssignedParcels fetches parcels for verified rider ObjectId', async () => {
      vi.mocked(RiderService.getRiderByEmail).mockResolvedValueOnce({
        _id: riderObjectId,
        email: riderEmail,
      } as never);
      vi.mocked(RiderService.getAssignedParcels).mockResolvedValueOnce([
        { trackingId: 'G2C-1' },
      ] as never);
      const res = createMockRes();

      await getAssignedParcels({ user: { email: riderEmail } } as unknown as Request, res);

      expect(RiderService.getAssignedParcels).toHaveBeenCalledWith(riderObjectId);
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        count: 1,
        data: [{ trackingId: 'G2C-1' }],
      });
    });

    it('updateParcelDeliveryStatus rejects malformed ObjectId with 400 and handles 404/409/200/500', async () => {
      const res400 = createMockRes();
      await updateParcelDeliveryStatus(
        {
          params: { id: 'bad-id' },
          body: { delivery_status: 'delivered' },
          user: { email: riderEmail },
        } as unknown as Request,
        res400,
      );
      expect(res400.status).toHaveBeenCalledWith(400);
      expect(RiderService.getRiderByEmail).not.toHaveBeenCalled();

      vi.mocked(RiderService.getRiderByEmail).mockResolvedValueOnce({
        _id: riderObjectId,
        email: riderEmail,
      } as never);
      vi.mocked(RiderService.updateParcelDeliveryStatus).mockResolvedValueOnce({
        success: false,
        statusCode: 409,
        message: "Invalid parcel status transition from 'delivered'.",
      });
      const res409 = createMockRes();
      await updateParcelDeliveryStatus(
        {
          params: { id: parcelId },
          body: { delivery_status: 'delivered' },
          user: { email: riderEmail },
        } as unknown as Request,
        res409,
      );
      expect(res409.status).toHaveBeenCalledWith(409);

      vi.mocked(RiderService.getRiderByEmail).mockResolvedValueOnce({
        _id: riderObjectId,
        email: riderEmail,
      } as never);
      vi.mocked(RiderService.updateParcelDeliveryStatus).mockResolvedValueOnce({
        success: true,
        message: 'Status updated to delivered.',
      });
      const res200 = createMockRes();
      await updateParcelDeliveryStatus(
        {
          params: { id: parcelId },
          body: { delivery_status: 'delivered' },
          user: { email: riderEmail },
        } as unknown as Request,
        res200,
      );
      expect(res200.send).toHaveBeenCalledWith({
        success: true,
        message: 'Status updated to delivered.',
      });

      vi.mocked(RiderService.getRiderByEmail).mockRejectedValueOnce(new Error('DB fail'));
      const res500 = createMockRes();
      await updateParcelDeliveryStatus(
        {
          params: { id: parcelId },
          body: { delivery_status: 'delivered' },
          user: { email: riderEmail },
        } as unknown as Request,
        res500,
      );
      expect(res500.status).toHaveBeenCalledWith(500);
    });
  });

  describe('getRiderReviews, getRiderStats & requestPayout', () => {
    it('getRiderReviews and getRiderStats return data and 500 on error', async () => {
      vi.mocked(RiderService.getRiderReviews).mockResolvedValueOnce([{ rating: 5 }] as never);
      const resRev = createMockRes();
      await getRiderReviews({ user: { email: riderEmail } } as unknown as Request, resRev);
      expect(resRev.send).toHaveBeenCalledWith({ success: true, count: 1, data: [{ rating: 5 }] });

      vi.mocked(RiderService.getRiderReviews).mockRejectedValueOnce(new Error('DB fail'));
      const resRevErr = createMockRes();
      await getRiderReviews({ user: { email: riderEmail } } as unknown as Request, resRevErr);
      expect(resRevErr.status).toHaveBeenCalledWith(500);

      vi.mocked(RiderService.getRiderStats).mockResolvedValueOnce({
        totalEarnings: 1000,
        totalDelivered: 10,
        averageRating: 4.9,
      });
      const resStats = createMockRes();
      await getRiderStats({ user: { email: riderEmail } } as unknown as Request, resStats);
      expect(resStats.send).toHaveBeenCalledWith({
        success: true,
        stats: { totalEarnings: 1000, totalDelivered: 10, averageRating: 4.9 },
      });

      vi.mocked(RiderService.getRiderStats).mockRejectedValueOnce(new Error('DB fail'));
      const resStatsErr = createMockRes();
      await getRiderStats({ user: { email: riderEmail } } as unknown as Request, resStatsErr);
      expect(resStatsErr.status).toHaveBeenCalledWith(500);
    });

    it('requestPayout rejects missing or short Idempotency-Key with 400 without calling service', async () => {
      const resMissing = createMockRes();
      await requestPayout(
        { user: { email: riderEmail }, headers: {}, body: { amount: 500 } } as unknown as Request,
        resMissing,
      );
      expect(resMissing.status).toHaveBeenCalledWith(400);

      const resShort = createMockRes();
      await requestPayout(
        {
          user: { email: riderEmail },
          headers: { 'idempotency-key': 'short' },
          body: { amount: 500 },
        } as unknown as Request,
        resShort,
      );
      expect(resShort.status).toHaveBeenCalledWith(400);
      expect(RiderService.requestPayout).not.toHaveBeenCalled();
    });

    it.each(['600', NaN, Infinity, 499, 500.123])(
      'requestPayout rejects invalid amount %p with 400 without calling service',
      async (badAmount) => {
        const res = createMockRes();
        await requestPayout(
          {
            user: { email: riderEmail },
            headers: { 'idempotency-key': '11111111-1111-4111-8111-111111111111' },
            body: { amount: badAmount },
          } as unknown as Request,
          res,
        );
        expect(res.status).toHaveBeenCalledWith(400);
        expect(RiderService.requestPayout).not.toHaveBeenCalled();
      },
    );

    it('requestPayout forwards Idempotency-Key and handles 409 conflict, 200 success, and 500 error', async () => {
      const idempotencyKey = '11111111-1111-4111-8111-111111111111';

      vi.mocked(RiderService.requestPayout).mockResolvedValueOnce({
        success: false,
        statusCode: 409,
        message: 'A payout request is already in progress. Please try again.',
      });
      const res409 = createMockRes();
      await requestPayout(
        {
          user: { email: riderEmail },
          headers: { 'idempotency-key': idempotencyKey },
          body: { amount: 500 },
        } as unknown as Request,
        res409,
      );
      expect(RiderService.requestPayout).toHaveBeenCalledWith(riderEmail, 500, idempotencyKey);
      expect(res409.status).toHaveBeenCalledWith(409);

      vi.mocked(RiderService.requestPayout).mockResolvedValueOnce({
        success: true,
        message: 'Payout request submitted successfully.',
      });
      const resOk = createMockRes();
      await requestPayout(
        {
          user: { email: riderEmail },
          headers: { 'idempotency-key': idempotencyKey },
          body: { amount: 500 },
        } as unknown as Request,
        resOk,
      );
      expect(resOk.send).toHaveBeenCalledWith({
        success: true,
        message: 'Payout request submitted successfully.',
      });

      vi.mocked(RiderService.requestPayout).mockRejectedValueOnce(new Error('DB fail'));
      const res500 = createMockRes();
      await requestPayout(
        {
          user: { email: riderEmail },
          headers: { 'idempotency-key': idempotencyKey },
          body: { amount: 500 },
        } as unknown as Request,
        res500,
      );
      expect(res500.status).toHaveBeenCalledWith(500);
    });
  });
});
