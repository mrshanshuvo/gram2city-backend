import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response } from 'express';

vi.mock('../../../src/modules/admin/admin.service', () => ({
  AdminService: {
    getAuditLogs: vi.fn(),
    getStats: vi.fn(),
    createAnnouncement: vi.fn(),
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    updateUserStatus: vi.fn(),
    getAllParcels: vi.fn(),
    assignRiderToParcel: vi.fn(),
    getMerchants: vi.fn(),
    updateMerchantStatus: vi.fn(),
    getFleetDistribution: vi.fn(),
    getPayouts: vi.fn(),
    updatePayoutStatus: vi.fn(),
    getAllUsers: vi.fn(),
  },
}));

import { AdminService } from '../../../src/modules/admin/admin.service';
import {
  adminSettingsSchema,
  announceSchema,
  userStatusSchema,
  assignRiderSchema,
  userRoleSchema,
  adminCreateUserSchema,
  payoutStatusSchema,
  merchantStatusSchema,
} from '../../../src/modules/admin/admin.schema';
import {
  getAuditLogs,
  getStats,
  announce,
  getSettings,
  updateSettings,
  updateUserStatus,
  getAllParcels,
  assignRider,
  getMerchants,
  updateMerchantStatus,
  getFleet,
  getPayouts,
  updatePayoutStatus,
  getAllUsers,
} from '../../../src/modules/admin/admin.controller';

const createMockRes = () => {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  return res as Response;
};

describe('AdminController & AdminSchemas', () => {
  const adminEmail = 'admin@gram2city.com';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Zod schemas', () => {
    it('validates adminSettingsSchema, announceSchema, userStatusSchema, assignRiderSchema, userRoleSchema, adminCreateUserSchema, payoutStatusSchema', () => {
      expect(
        adminSettingsSchema.safeParse({
          body: { base_delivery_fee: 50, rider_commission_percentage: 20 },
        }).success,
      ).toBe(true);
      expect(
        adminSettingsSchema.safeParse({ body: { rider_commission_percentage: 150 } }).success,
      ).toBe(false);

      expect(announceSchema.safeParse({ body: { message: 'Hello users' } }).success).toBe(true);
      expect(announceSchema.safeParse({ body: { message: 'Hi' } }).success).toBe(false);

      expect(userStatusSchema.safeParse({ body: { status: 'suspended' } }).success).toBe(true);
      expect(userStatusSchema.safeParse({ body: { status: 'deleted' } }).success).toBe(false);

      expect(assignRiderSchema.safeParse({ body: { riderId: 'r-1' } }).success).toBe(true);
      expect(assignRiderSchema.safeParse({ body: { riderId: '' } }).success).toBe(false);

      expect(userRoleSchema.safeParse({ body: { role: 'superAdmin' } }).success).toBe(true);
      expect(userRoleSchema.safeParse({ body: { role: 'owner' } }).success).toBe(false);

      expect(
        adminCreateUserSchema.safeParse({
          body: { email: 'a@b.com', password: 'secret', name: 'Ali', role: 'admin' },
        }).success,
      ).toBe(true);
      expect(
        adminCreateUserSchema.safeParse({
          body: { email: 'a@b.com', password: 'secret', name: 'Ali', role: 'superAdmin' },
        }).success,
      ).toBe(false);

      expect(payoutStatusSchema.safeParse({ body: { status: 'approved' } }).success).toBe(true);
      expect(payoutStatusSchema.safeParse({ body: { status: 'paid' } }).success).toBe(false);

      expect(merchantStatusSchema.safeParse({ body: { status: 'suspended' } }).success).toBe(true);
      expect(merchantStatusSchema.safeParse({ body: { status: 'pending' } }).success).toBe(false);
      expect(
        merchantStatusSchema.safeParse({ body: { status: 'approved', extra: true } }).success,
      ).toBe(false);
    });
  });

  describe('handlers', () => {
    it('getAuditLogs, getStats, getSettings, getFleet, and getPayouts return data and 500 on error', async () => {
      vi.mocked(AdminService.getAuditLogs).mockResolvedValueOnce([{ action: 'A' }] as never);
      const resLogs = createMockRes();
      await getAuditLogs({} as Request, resLogs);
      expect(resLogs.send).toHaveBeenCalledWith({ success: true, logs: [{ action: 'A' }] });
      vi.mocked(AdminService.getAuditLogs).mockRejectedValueOnce(new Error('fail'));
      const resLogsErr = createMockRes();
      await getAuditLogs({} as Request, resLogsErr);
      expect(resLogsErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.getStats).mockResolvedValueOnce({ revenue: 100 } as never);
      const resStats = createMockRes();
      await getStats({} as Request, resStats);
      expect(resStats.send).toHaveBeenCalledWith({ success: true, stats: { revenue: 100 } });
      vi.mocked(AdminService.getStats).mockRejectedValueOnce(new Error('fail'));
      const resStatsErr = createMockRes();
      await getStats({} as Request, resStatsErr);
      expect(resStatsErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.getSettings).mockResolvedValueOnce({ base_delivery_fee: 50 } as never);
      const resSet = createMockRes();
      await getSettings({} as Request, resSet);
      expect(resSet.send).toHaveBeenCalledWith({
        success: true,
        settings: { base_delivery_fee: 50 },
      });
      vi.mocked(AdminService.getSettings).mockRejectedValueOnce(new Error('fail'));
      const resSetErr = createMockRes();
      await getSettings({} as Request, resSetErr);
      expect(resSetErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.getFleetDistribution).mockResolvedValueOnce([]);
      const resFleet = createMockRes();
      await getFleet({} as Request, resFleet);
      expect(resFleet.send).toHaveBeenCalledWith({ success: true, data: [] });
      vi.mocked(AdminService.getFleetDistribution).mockRejectedValueOnce(new Error('fail'));
      const resFleetErr = createMockRes();
      await getFleet({} as Request, resFleetErr);
      expect(resFleetErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.getPayouts).mockResolvedValueOnce([]);
      const resPay = createMockRes();
      await getPayouts({} as Request, resPay);
      expect(resPay.send).toHaveBeenCalledWith({ success: true, data: [] });
      vi.mocked(AdminService.getPayouts).mockRejectedValueOnce(new Error('fail'));
      const resPayErr = createMockRes();
      await getPayouts({} as Request, resPayErr);
      expect(resPayErr.status).toHaveBeenCalledWith(500);
    });

    it('announce, updateSettings, and updateUserStatus delegate with admin email and handle 500', async () => {
      vi.mocked(AdminService.createAnnouncement).mockResolvedValueOnce(12);
      const resAnn = createMockRes();
      await announce(
        { user: { email: adminEmail }, body: { message: 'Hello' } } as Request,
        resAnn,
      );
      expect(resAnn.send).toHaveBeenCalledWith({
        success: true,
        message: 'Announcement sent to 12 users.',
      });
      vi.mocked(AdminService.createAnnouncement).mockRejectedValueOnce(new Error('fail'));
      const resAnnErr = createMockRes();
      await announce(
        { user: { email: adminEmail }, body: { message: 'Hello' } } as Request,
        resAnnErr,
      );
      expect(resAnnErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.updateSettings).mockResolvedValueOnce(undefined);
      const resUpd = createMockRes();
      await updateSettings(
        { user: { email: adminEmail }, body: { base_delivery_fee: 80 } } as Request,
        resUpd,
      );
      expect(resUpd.send).toHaveBeenCalledWith({
        success: true,
        message: 'Settings updated and logged.',
      });
      vi.mocked(AdminService.updateSettings).mockRejectedValueOnce(new Error('fail'));
      const resUpdErr = createMockRes();
      await updateSettings({ user: { email: adminEmail }, body: {} } as Request, resUpdErr);
      expect(resUpdErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.updateUserStatus).mockResolvedValueOnce({
        success: true,
        message: 'User account suspended successfully.',
      });
      const resUsr = createMockRes();
      await updateUserStatus(
        {
          params: { email: 'u@g.com' },
          body: { status: 'suspended' },
          user: { email: adminEmail },
        } as unknown as Request,
        resUsr,
      );
      expect(resUsr.send).toHaveBeenCalledWith({
        success: true,
        message: 'User account suspended successfully.',
      });
      vi.mocked(AdminService.updateUserStatus).mockResolvedValueOnce({
        success: false,
        statusCode: 404,
        message: 'User not found',
      });
      const resUsr404 = createMockRes();
      await updateUserStatus(
        {
          params: { email: 'missing@g.com' },
          body: { status: 'suspended' },
          user: { email: adminEmail },
        } as unknown as Request,
        resUsr404,
      );
      expect(resUsr404.status).toHaveBeenCalledWith(404);
      vi.mocked(AdminService.updateUserStatus).mockRejectedValueOnce(new Error('fail'));
      const resUsrErr = createMockRes();
      await updateUserStatus(
        {
          params: { email: 'u@g.com' },
          body: { status: 'suspended' },
          user: { email: adminEmail },
        } as unknown as Request,
        resUsrErr,
      );
      expect(resUsrErr.status).toHaveBeenCalledWith(500);
    });

    it('getAllParcels and getAllUsers compute pagination metadata and handle 500', async () => {
      vi.mocked(AdminService.getAllParcels).mockResolvedValueOnce({
        parcels: [{ trackingId: 'T1' }],
        totalItems: 25,
      });
      const resParcels = createMockRes();
      await getAllParcels(
        { query: { page: '2', size: '10', delivery_status: 'pending' } } as unknown as Request,
        resParcels,
      );
      expect(resParcels.send).toHaveBeenCalledWith({
        status: 'success',
        data: [{ trackingId: 'T1' }],
        pagination: {
          totalItems: 25,
          totalPages: 3,
          currentPage: 2,
          limit: 10,
          hasNextPage: true,
          hasPrevPage: true,
        },
      });
      vi.mocked(AdminService.getAllParcels).mockRejectedValueOnce(new Error('fail'));
      const resParcelsErr = createMockRes();
      await getAllParcels({ query: {} } as Request, resParcelsErr);
      expect(resParcelsErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.getAllUsers).mockResolvedValueOnce({
        users: [{ email: 'u@g.com' }] as never,
        totalItems: 15,
      });
      const resUsers = createMockRes();
      await getAllUsers(
        { query: { search: 'u@', page: '2', size: '5' } } as unknown as Request,
        resUsers,
      );
      expect(resUsers.send).toHaveBeenCalledWith({
        success: true,
        users: [{ email: 'u@g.com' }],
        totalItems: 15,
        totalPages: 3,
        currentPage: 2,
      });
      vi.mocked(AdminService.getAllUsers).mockRejectedValueOnce(new Error('fail'));
      const resUsersErr = createMockRes();
      await getAllUsers({ query: {} } as Request, resUsersErr);
      expect(resUsersErr.status).toHaveBeenCalledWith(500);
    });

    it('assignRider, getMerchants, updateMerchantStatus, and updatePayoutStatus handle failures, success, and 500', async () => {
      vi.mocked(AdminService.assignRiderToParcel).mockResolvedValueOnce({
        success: false,
        message: 'Rider not found',
      });
      const resAssign400 = createMockRes();
      await assignRider(
        { params: { id: 'p1' }, body: { riderId: 'r1' }, user: { email: adminEmail } } as unknown as Request,
        resAssign400,
      );
      expect(resAssign400.status).toHaveBeenCalledWith(400);

      vi.mocked(AdminService.assignRiderToParcel).mockResolvedValueOnce({
        success: true,
        message: 'Rider assigned successfully',
      });
      const resAssignOk = createMockRes();
      await assignRider(
        { params: { id: 'p1' }, body: { riderId: 'r1' }, user: { email: adminEmail } } as unknown as Request,
        resAssignOk,
      );
      expect(resAssignOk.send).toHaveBeenCalledWith({
        success: true,
        message: 'Rider assigned successfully',
      });

      vi.mocked(AdminService.assignRiderToParcel).mockRejectedValueOnce(new Error('fail'));
      const resAssign500 = createMockRes();
      await assignRider(
        { params: { id: 'p1' }, body: { riderId: 'r1' }, user: { email: adminEmail } } as unknown as Request,
        resAssign500,
      );
      expect(resAssign500.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.getMerchants).mockResolvedValueOnce([]);
      const resMerch = createMockRes();
      await getMerchants({ query: { status: 'pending' } } as unknown as Request, resMerch);
      expect(resMerch.send).toHaveBeenCalledWith({ success: true, data: [] });
      vi.mocked(AdminService.getMerchants).mockRejectedValueOnce(new Error('fail'));
      const resMerchErr = createMockRes();
      await getMerchants({ query: {} } as Request, resMerchErr);
      expect(resMerchErr.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.updateMerchantStatus).mockResolvedValueOnce({
        success: false,
        statusCode: 404,
        message: 'Merchant not found',
      });
      const resM404 = createMockRes();
      await updateMerchantStatus(
        { params: { id: 'm1' }, body: { status: 'approved' }, user: { email: adminEmail } } as unknown as Request,
        resM404,
      );
      expect(resM404.status).toHaveBeenCalledWith(404);

      vi.mocked(AdminService.updateMerchantStatus).mockResolvedValueOnce({
        success: true,
        message: 'Merchant status updated to approved',
      });
      const resMOk = createMockRes();
      await updateMerchantStatus(
        { params: { id: 'm1' }, body: { status: 'approved' }, user: { email: adminEmail } } as unknown as Request,
        resMOk,
      );
      expect(resMOk.send).toHaveBeenCalledWith({
        success: true,
        message: 'Merchant status updated to approved',
      });

      vi.mocked(AdminService.updateMerchantStatus).mockRejectedValueOnce(new Error('fail'));
      const resM500 = createMockRes();
      await updateMerchantStatus(
        { params: { id: 'm1' }, body: { status: 'approved' }, user: { email: adminEmail } } as unknown as Request,
        resM500,
      );
      expect(resM500.status).toHaveBeenCalledWith(500);

      vi.mocked(AdminService.updatePayoutStatus).mockResolvedValueOnce({
        success: false,
        statusCode: 409,
        message: "Cannot transition payout from 'approved' to 'rejected'.",
      });
      const resP409 = createMockRes();
      await updatePayoutStatus(
        { params: { id: 'c1' }, body: { status: 'rejected' }, user: { email: adminEmail } } as unknown as Request,
        resP409,
      );
      expect(resP409.status).toHaveBeenCalledWith(409);

      vi.mocked(AdminService.updatePayoutStatus).mockResolvedValueOnce({
        success: true,
        message: 'Payout request approved successfully.',
      });
      const resPOk = createMockRes();
      await updatePayoutStatus(
        { params: { id: 'c1' }, body: { status: 'approved' }, user: { email: adminEmail } } as unknown as Request,
        resPOk,
      );
      expect(resPOk.send).toHaveBeenCalledWith({
        success: true,
        message: 'Payout request approved successfully.',
      });

      vi.mocked(AdminService.updatePayoutStatus).mockRejectedValueOnce(new Error('fail'));
      const resP500 = createMockRes();
      await updatePayoutStatus(
        { params: { id: 'c1' }, body: { status: 'approved' }, user: { email: adminEmail } } as unknown as Request,
        resP500,
      );
      expect(resP500.status).toHaveBeenCalledWith(500);
    });
  });
});
