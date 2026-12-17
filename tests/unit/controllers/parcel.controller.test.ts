import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { ObjectId } from 'mongodb';

vi.mock('../../../src/modules/parcel/parcel.service', () => ({
  ParcelService: {
    getMyParcels: vi.fn(),
    getMyParcelStats: vi.fn(),
    calculateCost: vi.fn(),
    bookParcel: vi.fn(),
    getParcelById: vi.fn(),
    updateParcel: vi.fn(),
    deleteParcel: vi.fn(),
    markPicked: vi.fn(),
    bulkIngestParcels: vi.fn(),
    markDelivered: vi.fn(),
    getTrackingHistory: vi.fn(),
    getRecentTrackings: vi.fn(),
    addManualTrackingUpdate: vi.fn(),
  },
}));

vi.mock('../../../src/db/db', () => ({
  usersCollection: {
    findOne: vi.fn(),
  },
  ridersCollection: {
    findOne: vi.fn(),
  },
  merchantsCollection: {
    findOne: vi.fn(),
  },
}));

vi.mock('../../../src/socket/socket', () => ({
  io: { emit: vi.fn(), to: vi.fn() },
}));

vi.mock('../../../src/utils/upload', () => ({
  uploadToCloudinary: vi.fn(),
}));

import {
  getMyParcels,
  getMyParcelStats,
  bookParcel,
  getParcelById,
  updateParcel,
  deleteParcel,
  markPicked,
  bulkIngestParcels,
  markDelivered,
  getTrackingHistory,
  getRecentTrackings,
  addManualTrackingUpdate,
  uploadImage,
} from '../../../src/modules/parcel/parcel.controller';
import { ParcelService } from '../../../src/modules/parcel/parcel.service';
import { usersCollection, ridersCollection, merchantsCollection } from '../../../src/db/db';
import { io } from '../../../src/socket/socket';
import { uploadToCloudinary } from '../../../src/utils/upload';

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

describe('ParcelController', () => {
  const validParcelId = new ObjectId().toHexString();
  const sampleParcel = {
    _id: validParcelId,
    parcelName: 'Docs',
    created_by: 'owner@gram2city.com',
    delivery_status: 'pending',
    requiredVehicle: 'bike',
  };

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('getMyParcels & getMyParcelStats', () => {
    it('getMyParcels returns count and parcels for authenticated user', async () => {
      vi.mocked(ParcelService.getMyParcels).mockResolvedValueOnce([sampleParcel] as never);
      const req = {
        user: { email: 'owner@gram2city.com' },
        query: { payment_status: 'unpaid', delivery_status: 'pending' },
      } as unknown as Request;
      const res = createMockRes();

      await getMyParcels(req, res);

      expect(ParcelService.getMyParcels).toHaveBeenCalledWith(
        'owner@gram2city.com',
        'unpaid',
        'pending',
      );
      expect(res.send).toHaveBeenCalledWith({ success: true, count: 1, data: [sampleParcel] });
    });

    it('getMyParcelStats returns stats and handles errors with 500', async () => {
      vi.mocked(ParcelService.getMyParcelStats).mockResolvedValueOnce({ totalParcels: 3 } as never);
      const res1 = createMockRes();
      await getMyParcelStats({ user: { email: 'owner@gram2city.com' } } as unknown as Request, res1);
      expect(res1.send).toHaveBeenCalledWith({ success: true, stats: { totalParcels: 3 } });

      vi.mocked(ParcelService.getMyParcelStats).mockRejectedValueOnce(new Error('DB fail'));
      const res2 = createMockRes();
      await getMyParcelStats({ user: { email: 'owner@gram2city.com' } } as unknown as Request, res2);
      expect(res2.status).toHaveBeenCalledWith(500);
    });
  });

  describe('bookParcel', () => {
    it('returns 400 when required fields are missing without calling ParcelService', async () => {
      const req = {
        user: { email: 'owner@gram2city.com' },
        body: { parcelName: 'Box' },
      } as unknown as Request;
      const res = createMockRes();

      await bookParcel(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Missing required fields.' });
      expect(ParcelService.calculateCost).not.toHaveBeenCalled();
      expect(ParcelService.bookParcel).not.toHaveBeenCalled();
    });

    it('calculates cost, books parcel, emits new_parcel socket event, and returns 201', async () => {
      const merchantId = new ObjectId().toHexString();
      vi.mocked(ParcelService.calculateCost).mockResolvedValueOnce({
        totalCost: 110,
        riderEarning: 16.5,
        adminProfit: 93.5,
      });
      vi.mocked(ParcelService.bookParcel).mockResolvedValueOnce({ insertedId: 'new-p-1' } as never);

      const req = {
        user: { email: 'owner@gram2city.com', name: 'Shuvo' },
        body: {
          parcelName: 'Books',
          weight: '4',
          receiverName: 'Karim',
          receiverPhone: '01712345678',
          deliveryAddress: 'Road 10, Mirpur',
          receiverDistrict: 'Dhaka',
          requiredVehicle: 'bike',
          merchantId,
          codAmount: '500',
        },
      } as unknown as Request;
      const res = createMockRes();

      await bookParcel(req, res);

      expect(ParcelService.calculateCost).toHaveBeenCalledWith(4, 'bike');
      expect(ParcelService.bookParcel).toHaveBeenCalledWith(
        expect.objectContaining({
          created_by: 'owner@gram2city.com',
          cost: 110,
          payment_status: 'unpaid',
          delivery_status: 'pending',
          codAmount: 500,
        }),
      );
      expect(io.emit).toHaveBeenCalledWith(
        'new_parcel',
        expect.objectContaining({ destination: 'Dhaka', cost: 110 }),
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, cost: 110, id: 'new-p-1' }),
      );
    });
  });

  describe('getParcelById (live role authorization)', () => {
    it('returns 400 for malformed ObjectId without calling ParcelService', async () => {
      const req = {
        params: { id: 'not-an-objectid' },
        user: { email: 'owner@gram2city.com' },
      } as unknown as Request;
      const res = createMockRes();

      await getParcelById(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(ParcelService.getParcelById).not.toHaveBeenCalled();
    });

    it('returns 404 when valid ObjectId parcel does not exist', async () => {
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(null);
      const req = {
        params: { id: validParcelId },
        user: { email: 'owner@gram2city.com' },
      } as unknown as Request;
      const res = createMockRes();

      await getParcelById(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('allows the parcel owner without checking admin role in DB', async () => {
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(sampleParcel as never);
      const req = {
        params: { id: validParcelId },
        user: { email: 'owner@gram2city.com' },
      } as unknown as Request;
      const res = createMockRes();

      await getParcelById(req, res);

      expect(usersCollection.findOne).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith({ success: true, data: sampleParcel });
    });

    it('allows a Firebase-token admin (no role in token) via live DB role lookup', async () => {
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(sampleParcel as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
        role: 'admin',
      } as never);

      const req = {
        params: { id: validParcelId },
        user: { email: 'admin@gram2city.com', uid: 'fb-admin-1' },
      } as unknown as Request;
      const res = createMockRes();

      await getParcelById(req, res);

      expect(usersCollection.findOne).toHaveBeenCalledWith({ email: 'admin@gram2city.com' });
      expect(res.send).toHaveBeenCalledWith({ success: true, data: sampleParcel });
    });

    it('immediately rejects a demoted admin even if their JWT still has role="admin"', async () => {
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(sampleParcel as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'demoted@gram2city.com',
        role: 'user',
      } as never);

      const req = {
        params: { id: validParcelId },
        user: { email: 'demoted@gram2city.com', role: 'admin' },
      } as unknown as Request;
      const res = createMockRes();

      await getParcelById(req, res);

      expect(usersCollection.findOne).toHaveBeenCalledWith({ email: 'demoted@gram2city.com' });
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Unauthorized access.' });
    });
  });

  describe('updateParcel & deleteParcel', () => {
    it('returns 400 on malformed ObjectId for updateParcel and deleteParcel', async () => {
      const resUpd = createMockRes();
      await updateParcel(
        { params: { id: 'bad-id' }, user: { email: 'owner@gram2city.com' }, body: {} } as unknown as Request,
        resUpd,
      );
      expect(resUpd.status).toHaveBeenCalledWith(400);

      const resDel = createMockRes();
      await deleteParcel(
        { params: { id: 'bad-id' }, user: { email: 'owner@gram2city.com' } } as unknown as Request,
        resDel,
      );
      expect(resDel.status).toHaveBeenCalledWith(400);
      expect(ParcelService.getParcelById).not.toHaveBeenCalled();
    });

    it('updateParcel rejects non-owner (403) and non-pending parcels (400) before updating', async () => {
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(sampleParcel as never);
      const res403 = createMockRes();
      await updateParcel(
        { params: { id: validParcelId }, user: { email: 'other@gram2city.com' }, body: {} } as unknown as Request,
        res403,
      );
      expect(res403.status).toHaveBeenCalledWith(403);
      expect(ParcelService.updateParcel).not.toHaveBeenCalled();

      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'on_the_way',
      } as never);
      const res400 = createMockRes();
      await updateParcel(
        { params: { id: validParcelId }, user: { email: 'owner@gram2city.com' }, body: {} } as unknown as Request,
        res400,
      );
      expect(res400.status).toHaveBeenCalledWith(400);
      expect(ParcelService.updateParcel).not.toHaveBeenCalled();
    });

    it('updateParcel recalculates cost when weight changes and syncs alias fields', async () => {
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(sampleParcel as never);
      vi.mocked(ParcelService.calculateCost).mockResolvedValueOnce({
        totalCost: 90,
        riderEarning: 13.5,
        adminProfit: 76.5,
      });
      vi.mocked(ParcelService.updateParcel).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const req = {
        params: { id: validParcelId },
        user: { email: 'owner@gram2city.com' },
        body: { weight: 3, receiverPhone: '01812345678', receiverDistrict: 'Chattogram' },
      } as unknown as Request;
      const res = createMockRes();

      await updateParcel(req, res);

      expect(ParcelService.calculateCost).toHaveBeenCalledWith(3, 'bike');
      expect(ParcelService.updateParcel).toHaveBeenCalledWith(
        validParcelId,
        expect.objectContaining({
          cost: 90,
          parcelWeight: 3,
          receiverPhoneNumber: '01812345678',
          receiverRegion: 'Chattogram',
        }),
      );
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Parcel updated successfully.',
      });
    });

    it('deleteParcel enforces ownership and pending status before deleting', async () => {
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(null);
      const res404 = createMockRes();
      await deleteParcel(
        { params: { id: validParcelId }, user: { email: 'owner@gram2city.com' } } as unknown as Request,
        res404,
      );
      expect(res404.status).toHaveBeenCalledWith(404);

      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(sampleParcel as never);
      const res403 = createMockRes();
      await deleteParcel(
        { params: { id: validParcelId }, user: { email: 'other@gram2city.com' } } as unknown as Request,
        res403,
      );
      expect(res403.status).toHaveBeenCalledWith(403);
      expect(ParcelService.deleteParcel).not.toHaveBeenCalled();

      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'assigned',
      } as never);
      const res400 = createMockRes();
      await deleteParcel(
        { params: { id: validParcelId }, user: { email: 'owner@gram2city.com' } } as unknown as Request,
        res400,
      );
      expect(res400.status).toHaveBeenCalledWith(400);
      expect(ParcelService.deleteParcel).not.toHaveBeenCalled();

      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(sampleParcel as never);
      vi.mocked(ParcelService.deleteParcel).mockResolvedValueOnce({ deletedCount: 1 } as never);
      const res200 = createMockRes();
      await deleteParcel(
        { params: { id: validParcelId }, user: { email: 'owner@gram2city.com' } } as unknown as Request,
        res200,
      );
      expect(res200.send).toHaveBeenCalledWith({
        success: true,
        message: 'Parcel cancelled successfully.',
      });
    });
  });

  describe('markPicked, markDelivered & bulkIngestParcels', () => {
    it('rejects ordinary users attempting markPicked or markDelivered with 403 and zero writes', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'user@gram2city.com',
        role: 'user',
      } as never);
      const resPick = createMockRes();
      await markPicked(
        { params: { id: validParcelId }, user: { email: 'user@gram2city.com' } } as unknown as Request,
        resPick,
      );
      expect(resPick.status).toHaveBeenCalledWith(403);
      expect(ParcelService.markPicked).not.toHaveBeenCalled();

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'user@gram2city.com',
        role: 'user',
      } as never);
      const resDel = createMockRes();
      await markDelivered(
        { params: { id: validParcelId }, user: { email: 'user@gram2city.com' } } as unknown as Request,
        resDel,
      );
      expect(resDel.status).toHaveBeenCalledWith(403);
      expect(ParcelService.markDelivered).not.toHaveBeenCalled();
    });

    it('rejects a rider updating a parcel not assigned to them with 403', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'rider2@gram2city.com',
        role: 'rider',
      } as never);
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'assigned',
        assigned_rider_email: 'rider1@gram2city.com',
        assigned_rider_id: new ObjectId(),
      } as never);
      vi.mocked(ridersCollection.findOne).mockResolvedValueOnce({
        _id: new ObjectId(),
        email: 'rider2@gram2city.com',
      } as never);

      const res = createMockRes();
      await markPicked(
        { params: { id: validParcelId }, user: { email: 'rider2@gram2city.com' } } as unknown as Request,
        res,
      );

      expect(res.status).toHaveBeenCalledWith(403);
      expect(ParcelService.markPicked).not.toHaveBeenCalled();
    });

    it('returns 400 for malformed ObjectId and 404 for nonexistent parcel in markPicked/markDelivered', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
        role: 'admin',
      } as never);
      const res400 = createMockRes();
      await markPicked(
        { params: { id: 'bad-id' }, user: { email: 'admin@gram2city.com' } } as unknown as Request,
        res400,
      );
      expect(res400.status).toHaveBeenCalledWith(400);
      expect(ParcelService.markPicked).not.toHaveBeenCalled();

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
        role: 'admin',
      } as never);
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce(null);
      const res404 = createMockRes();
      await markDelivered(
        { params: { id: validParcelId }, user: { email: 'admin@gram2city.com' } } as unknown as Request,
        res404,
      );
      expect(res404.status).toHaveBeenCalledWith(404);
      expect(ParcelService.markDelivered).not.toHaveBeenCalled();
    });

    it('rejects invalid status transitions in markPicked and markDelivered with 400', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
        role: 'admin',
      } as never);
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'delivered',
      } as never);

      const resPick = createMockRes();
      await markPicked(
        { params: { id: validParcelId }, user: { email: 'admin@gram2city.com' } } as unknown as Request,
        resPick,
      );
      expect(resPick.status).toHaveBeenCalledWith(400);
      expect(ParcelService.markPicked).not.toHaveBeenCalled();

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
        role: 'admin',
      } as never);
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'assigned',
      } as never);

      const resDel = createMockRes();
      await markDelivered(
        { params: { id: validParcelId }, user: { email: 'admin@gram2city.com' } } as unknown as Request,
        resDel,
      );
      expect(resDel.status).toHaveBeenCalledWith(400);
      expect(ParcelService.markDelivered).not.toHaveBeenCalled();
    });

    it('allows assigned rider and admin to markPicked and markDelivered on valid transitions', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'rider1@gram2city.com',
        role: 'rider',
      } as never);
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'assigned',
        assigned_rider_email: 'rider1@gram2city.com',
      } as never);
      vi.mocked(ridersCollection.findOne).mockResolvedValueOnce(null);
      vi.mocked(ParcelService.markPicked).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const resPick = createMockRes();
      await markPicked(
        { params: { id: validParcelId }, user: { email: 'rider1@gram2city.com' } } as unknown as Request,
        resPick,
      );
      expect(resPick.send).toHaveBeenCalledWith({
        success: true,
        message: 'Parcel picked up successfully.',
      });

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
        role: 'admin',
      } as never);
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'on_the_way',
      } as never);
      vi.mocked(ParcelService.markDelivered).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const resDel = createMockRes();
      await markDelivered(
        { params: { id: validParcelId }, user: { email: 'admin@gram2city.com' } } as unknown as Request,
        resDel,
      );
      expect(resDel.send).toHaveBeenCalledWith({
        success: true,
        message: 'Parcel delivered successfully.',
      });
    });

    it('returns 409 on concurrent status/assignment change and allows superAdmin', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'super@gram2city.com',
        role: 'superAdmin',
      } as never);
      vi.mocked(ParcelService.getParcelById).mockResolvedValueOnce({
        ...sampleParcel,
        delivery_status: 'assigned',
      } as never);
      vi.mocked(ParcelService.markPicked).mockResolvedValueOnce({ modifiedCount: 0 } as never);

      const res409 = createMockRes();
      await markPicked(
        { params: { id: validParcelId }, user: { email: 'super@gram2city.com' } } as unknown as Request,
        res409,
      );
      expect(res409.status).toHaveBeenCalledWith(409);
      expect(res409.send).toHaveBeenCalledWith({
        success: false,
        message: 'Parcel status or assignment changed concurrently.',
      });
    });

    it('bulkIngestParcels rejects unauthorized users (403) and foreign merchantId (403)', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'user@b.com',
        role: 'user',
      } as never);
      const resUser = createMockRes();
      await bulkIngestParcels(
        { user: { email: 'user@b.com' }, body: { parcels: [] } } as unknown as Request,
        resUser,
      );
      expect(resUser.status).toHaveBeenCalledWith(403);
      expect(ParcelService.bulkIngestParcels).not.toHaveBeenCalled();

      const foreignMerchantId = new ObjectId().toHexString();
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'm1@b.com',
        role: 'merchant',
      } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce({
        _id: new ObjectId(),
        email: 'm1@b.com',
      } as never);
      const resForeign = createMockRes();
      await bulkIngestParcels(
        {
          user: { email: 'm1@b.com' },
          body: { merchantId: foreignMerchantId, parcels: [{ parcelName: 'A' }] },
        } as unknown as Request,
        resForeign,
      );
      expect(resForeign.status).toHaveBeenCalledWith(403);
      expect(ParcelService.bulkIngestParcels).not.toHaveBeenCalled();
    });

    it('bulkIngestParcels rejects merchant without profile and derives merchantId when omitted', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'noprofile@b.com',
        role: 'merchant',
      } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce(null);
      const resNoProf = createMockRes();
      await bulkIngestParcels(
        { user: { email: 'noprofile@b.com' }, body: { parcels: [{ parcelName: 'A' }] } } as unknown as Request,
        resNoProf,
      );
      expect(resNoProf.status).toHaveBeenCalledWith(403);
      expect(ParcelService.bulkIngestParcels).not.toHaveBeenCalled();

      const dbMerchantId = new ObjectId();
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'm@b.com',
        role: 'merchant',
      } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce({
        _id: dbMerchantId,
        email: 'm@b.com',
      } as never);
      vi.mocked(ParcelService.calculateCost).mockResolvedValueOnce({
        totalCost: 50,
        riderEarning: 7.5,
        adminProfit: 42.5,
      });
      vi.mocked(ParcelService.bulkIngestParcels).mockResolvedValueOnce(undefined);

      const resDerived = createMockRes();
      await bulkIngestParcels(
        {
          user: { email: 'm@b.com' },
          body: {
            parcels: [
              {
                parcelName: 'Box',
                receiverName: 'Ali',
                receiverPhone: '01712345678',
                deliveryAddress: 'Dhaka',
                receiverDistrict: 'Dhaka',
                weight: 1,
                cost: 1,
                rider_earning: 999,
                admin_profit: 0,
              },
            ],
          },
        } as unknown as Request,
        resDerived,
      );
      expect(resDerived.status).toHaveBeenCalledWith(201);
      expect(ParcelService.bulkIngestParcels).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            merchantId: dbMerchantId,
            cost: 50,
            rider_earning: 7.5,
            admin_profit: 42.5,
          }),
        ]),
        'm@b.com',
      );
    });

    it('bulkIngestParcels rejects invalid requiredVehicle', async () => {
      const myMerchantId = new ObjectId().toHexString();
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'm@b.com',
        role: 'merchant',
      } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce({
        _id: new ObjectId(myMerchantId),
        email: 'm@b.com',
      } as never);

      const res = createMockRes();
      await bulkIngestParcels(
        {
          user: { email: 'm@b.com' },
          body: {
            merchantId: myMerchantId,
            parcels: [
              {
                parcelName: 'Box',
                receiverName: 'Ali',
                receiverPhone: '01712345678',
                deliveryAddress: 'Dhaka',
                receiverDistrict: 'Dhaka',
                weight: 2,
                requiredVehicle: 'rocket',
              },
            ],
          },
        } as unknown as Request,
        res,
      );
      expect(res.status).toHaveBeenCalledWith(400);
      expect(ParcelService.bulkIngestParcels).not.toHaveBeenCalled();
    });

    it('bulkIngestParcels rejects invalid pricing inputs and computes cost server-side', async () => {
      const myMerchantId = new ObjectId().toHexString();
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'm@b.com',
        role: 'merchant',
      } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce({
        _id: new ObjectId(myMerchantId),
        email: 'm@b.com',
      } as never);
      const resBadWeight = createMockRes();
      await bulkIngestParcels(
        {
          user: { email: 'm@b.com' },
          body: {
            merchantId: myMerchantId,
            parcels: [
              {
                parcelName: 'Shirt',
                receiverName: 'Ali',
                receiverPhone: '01712345678',
                deliveryAddress: 'Dhaka',
                receiverDistrict: 'Dhaka',
                weight: -5,
              },
            ],
          },
        } as unknown as Request,
        resBadWeight,
      );
      expect(resBadWeight.status).toHaveBeenCalledWith(400);
      expect(ParcelService.bulkIngestParcels).not.toHaveBeenCalled();

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'm@b.com',
        role: 'merchant',
      } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce({
        _id: new ObjectId(myMerchantId),
        email: 'm@b.com',
      } as never);
      vi.mocked(ParcelService.calculateCost).mockResolvedValueOnce({
        totalCost: 90,
        riderEarning: 13.5,
        adminProfit: 76.5,
      });
      vi.mocked(ParcelService.bulkIngestParcels).mockResolvedValueOnce(undefined);

      const res201 = createMockRes();
      await bulkIngestParcels(
        {
          user: { email: 'm@b.com', name: 'Merchant' },
          body: {
            merchantId: myMerchantId,
            parcels: [
              {
                parcelName: 'Shirt',
                receiverName: 'Ali',
                receiverPhone: '01712345678',
                deliveryAddress: 'Dhaka',
                receiverDistrict: 'Dhaka',
                weight: 3,
                cost: 1, // Manipulated client cost must be ignored
              },
            ],
          },
        } as unknown as Request,
        res201,
      );
      expect(ParcelService.calculateCost).toHaveBeenCalledWith(3, 'bike');
      expect(ParcelService.bulkIngestParcels).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            parcelName: 'Shirt',
            created_by: 'm@b.com',
            cost: 90,
            rider_earning: 13.5,
            admin_profit: 76.5,
          }),
        ]),
        'm@b.com',
      );
      expect(res201.status).toHaveBeenCalledWith(201);
    });
  });

  describe('Tracking & uploadImage', () => {
    it('getTrackingHistory returns 404 when empty and history when found', async () => {
      vi.mocked(ParcelService.getTrackingHistory).mockResolvedValueOnce([]);
      const res404 = createMockRes();
      await getTrackingHistory({ params: { trackingId: 'G2C-404' } } as unknown as Request, res404);
      expect(res404.status).toHaveBeenCalledWith(404);

      vi.mocked(ParcelService.getTrackingHistory).mockResolvedValueOnce([
        { status: 'booked' },
      ] as never);
      const res200 = createMockRes();
      await getTrackingHistory({ params: { trackingId: 'G2C-1' } } as unknown as Request, res200);
      expect(res200.send).toHaveBeenCalledWith({
        success: true,
        trackingId: 'G2C-1',
        history: [{ status: 'booked' }],
      });
    });

    it('getRecentTrackings and addManualTrackingUpdate handle success and missing fields', async () => {
      vi.mocked(ParcelService.getRecentTrackings).mockResolvedValueOnce([{ status: 'booked' }] as never);
      const resRecent = createMockRes();
      await getRecentTrackings({} as Request, resRecent);
      expect(resRecent.send).toHaveBeenCalledWith({ success: true, history: [{ status: 'booked' }] });

      const res400 = createMockRes();
      await addManualTrackingUpdate({ body: { trackingId: 'G2C-1' } } as Request, res400);
      expect(res400.status).toHaveBeenCalledWith(400);
      expect(ParcelService.addManualTrackingUpdate).not.toHaveBeenCalled();

      vi.mocked(ParcelService.addManualTrackingUpdate).mockResolvedValueOnce({ _id: 'trk-1' } as never);
      const res201 = createMockRes();
      await addManualTrackingUpdate(
        {
          body: {
            trackingId: 'G2C-1',
            status: 'in_transit',
            details: 'Left hub',
            location: 'Dhaka',
          },
        } as Request,
        res201,
      );
      expect(res201.status).toHaveBeenCalledWith(201);
      expect(res201.send).toHaveBeenCalledWith({
        success: true,
        message: 'Tracking update added.',
        id: 'trk-1',
      });
    });

    it('uploadImage returns 400 without file, uploads to Cloudinary, and handles errors', async () => {
      const res400 = createMockRes();
      await uploadImage({} as Request, res400);
      expect(res400.status).toHaveBeenCalledWith(400);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      const file = { buffer: Buffer.from('img') } as Express.Multer.File;
      vi.mocked(uploadToCloudinary).mockResolvedValueOnce('https://cdn.test/parcel.png');
      const res200 = createMockRes();
      await uploadImage({ file } as Request, res200);
      expect(uploadToCloudinary).toHaveBeenCalledWith(file, 'gram2city/parcels');
      expect(res200.send).toHaveBeenCalledWith({
        success: true,
        url: 'https://cdn.test/parcel.png',
      });

      vi.mocked(uploadToCloudinary).mockRejectedValueOnce(new Error('Upload error'));
      const res500 = createMockRes();
      await uploadImage({ file } as Request, res500);
      expect(res500.status).toHaveBeenCalledWith(500);
    });
  });
});
