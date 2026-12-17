import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

vi.mock('../../../src/db/models', () => ({
  RiderModel: {},
  ParcelModel: {},
  UserModel: {},
  AuditModel: { create: vi.fn() },
  SettingsModel: {},
  NotificationModel: { create: vi.fn() },
  MerchantModel: {},
  CashoutModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
}));

import { AdminService } from '../../../src/modules/admin/admin.service';
import { payoutStatusSchema } from '../../../src/modules/admin/admin.schema';
import { CashoutModel, NotificationModel, AuditModel } from '../../../src/db/models';

describe('AdminService.updatePayoutStatus (enforced cashout transitions)', () => {
  const adminEmail = 'admin@gram2city.com';
  const payoutId = new ObjectId().toString();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['approved', 'rejected'] as const)(
    'transitions pending payout to %s and creates notification and audit log',
    async (targetStatus) => {
      vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(payoutId),
          rider_email: 'rider@gram2city.com',
          amount: 750,
          status: targetStatus,
        }),
      } as never);
      vi.mocked(NotificationModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(AuditModel.create).mockResolvedValueOnce({} as never);

      const res = await AdminService.updatePayoutStatus(payoutId, targetStatus, adminEmail);

      expect(res).toEqual({
        success: true,
        message: `Payout request ${targetStatus} successfully.`,
      });
      expect(CashoutModel.updateOne).toHaveBeenCalledWith(
        { _id: new ObjectId(payoutId), status: 'pending' },
        {
          $set: {
            status: targetStatus,
            processed_at: expect.any(String),
            processed_by: adminEmail,
          },
        },
        { runValidators: true },
      );
      expect(NotificationModel.create).toHaveBeenCalledTimes(1);
      expect(AuditModel.create).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['pending', 'initializing', 'aborted', 'paid', 'unknown'])(
    'rejects unsupported target status %p with 400 without DB write, notification, or audit',
    async (badStatus) => {
      const parsed = payoutStatusSchema.safeParse({ body: { status: badStatus } });
      expect(parsed.success).toBe(false);

      const res = await AdminService.updatePayoutStatus(
        payoutId,
        badStatus as 'approved' | 'rejected',
        adminEmail,
      );

      expect(res.success).toBe(false);
      expect(res.statusCode).toBe(400);
      expect(CashoutModel.updateOne).not.toHaveBeenCalled();
      expect(NotificationModel.create).not.toHaveBeenCalled();
      expect(AuditModel.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['approved', 'approved'],
    ['rejected', 'approved'],
    ['approved', 'rejected'],
    ['initializing', 'approved'],
    ['aborted', 'rejected'],
  ] as const)(
    'rejects invalid transition from %s to %s with 409 without notification or audit',
    async (currentStatus, targetStatus) => {
      vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 0 } as never);
      vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(payoutId),
          status: currentStatus,
        }),
      } as never);

      const res = await AdminService.updatePayoutStatus(payoutId, targetStatus, adminEmail);

      expect(res).toEqual({
        success: false,
        statusCode: 409,
        message: `Cannot transition payout from '${currentStatus}' to '${targetStatus}'.`,
      });
      expect(NotificationModel.create).not.toHaveBeenCalled();
      expect(AuditModel.create).not.toHaveBeenCalled();
    },
  );

  it('allows only one of two concurrent admin transition requests and suppresses duplicate notification/audit', async () => {
    vi.mocked(CashoutModel.updateOne)
      .mockResolvedValueOnce({ modifiedCount: 1 } as never)
      .mockResolvedValueOnce({ modifiedCount: 0 } as never);
    vi.mocked(CashoutModel.findOne)
      .mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(payoutId),
          rider_email: 'rider@gram2city.com',
          amount: 500,
          status: 'approved',
        }),
      } as never)
      .mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          _id: new ObjectId(payoutId),
          status: 'approved',
        }),
      } as never);

    const [res1, res2] = await Promise.all([
      AdminService.updatePayoutStatus(payoutId, 'approved', adminEmail),
      AdminService.updatePayoutStatus(payoutId, 'rejected', adminEmail),
    ]);

    expect(res1).toEqual({ success: true, message: 'Payout request approved successfully.' });
    expect(res2).toEqual({
      success: false,
      statusCode: 409,
      message: "Cannot transition payout from 'approved' to 'rejected'.",
    });
    expect(NotificationModel.create).toHaveBeenCalledTimes(1);
    expect(AuditModel.create).toHaveBeenCalledTimes(1);
  });

  it('returns 404 when payout does not exist without notification or audit', async () => {
    vi.mocked(CashoutModel.updateOne).mockResolvedValueOnce({ modifiedCount: 0 } as never);
    vi.mocked(CashoutModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);

    const res = await AdminService.updatePayoutStatus(payoutId, 'approved', adminEmail);

    expect(res).toEqual({ success: false, statusCode: 404, message: 'Payout request not found' });
    expect(NotificationModel.create).not.toHaveBeenCalled();
    expect(AuditModel.create).not.toHaveBeenCalled();
  });
});
