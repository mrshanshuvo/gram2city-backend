import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

const mockSession = {
  withTransaction: vi.fn(async (fn: () => Promise<void>) => fn()),
  endSession: vi.fn().mockResolvedValue(undefined),
};

vi.mock('mongoose', () => ({
  default: {
    startSession: vi.fn(async () => mockSession),
  },
}));

vi.mock('../../../src/db/models', () => ({
  UserModel: {
    countDocuments: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  AuditModel: {
    find: vi.fn(),
    create: vi.fn(),
  },
  SettingsModel: {
    findOne: vi.fn(),
    create: vi.fn(),
    updateOne: vi.fn(),
  },
  MerchantModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  ParcelModel: {
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  PaymentModel: {
    aggregate: vi.fn(),
  },
  RiderModel: {
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  CashoutModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  NotificationModel: {
    insertMany: vi.fn(),
    create: vi.fn(),
  },
  TrackingModel: {
    create: vi.fn(),
  },
}));

import { AdminService } from '../../../src/modules/admin/admin.service';
import {
  UserModel,
  AuditModel,
  SettingsModel,
  MerchantModel,
  ParcelModel,
  PaymentModel,
  RiderModel,
  CashoutModel,
  NotificationModel,
  TrackingModel,
} from '../../../src/db/models';

const createFindChain = (result: unknown) => ({
  sort: vi.fn().mockReturnThis(),
  skip: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  lean: vi.fn().mockResolvedValueOnce(result),
});

const createSessionLean = (result: unknown) => ({
  session: vi.fn().mockReturnValueOnce({
    lean: vi.fn().mockResolvedValueOnce(result),
  }),
});

describe('AdminService', () => {
  const adminEmail = 'admin@gram2city.com';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('getAuditLogs fetches up to 100 logs sorted newest first', async () => {
    const chain = createFindChain([{ action: 'USER_STATUS_CHANGE' }]);
    vi.mocked(AuditModel.find).mockReturnValueOnce(chain as never);

    const logs = await AdminService.getAuditLogs();

    expect(AuditModel.find).toHaveBeenCalledWith();
    expect(chain.sort).toHaveBeenCalledWith({ timestamp: -1 });
    expect(chain.limit).toHaveBeenCalledWith(100);
    expect(logs).toEqual([{ action: 'USER_STATUS_CHANGE' }]);
  });

  it('getStats aggregates parcel, financial, user, booking, and fleet metrics with empty fallbacks', async () => {
    vi.mocked(ParcelModel.countDocuments)
      .mockResolvedValueOnce(100 as never) // total
      .mockResolvedValueOnce(20 as never) // pending
      .mockResolvedValueOnce(15 as never) // on_the_way
      .mockResolvedValueOnce(50 as never) // delivered
      .mockResolvedValueOnce(10 as never) // cancelled
      .mockResolvedValueOnce(5 as never); // returned

    vi.mocked(PaymentModel.aggregate).mockResolvedValueOnce([{ totalRevenue: 25000 }] as never);
    vi.mocked(ParcelModel.aggregate)
      .mockResolvedValueOnce([{ totalProfit: 21250 }] as never) // profitData
      .mockResolvedValueOnce([] as never) // bookingsRaw
      .mockResolvedValueOnce([{ _id: 'document', count: 40 }] as never) // typeDistribution
      .mockResolvedValueOnce([{ avgHours: 4.5 }] as never) // deliveryTimeData
      .mockResolvedValueOnce([{ name: 'Kamal', deliveredCount: 12 }] as never) // riderLeaderboard
      .mockResolvedValueOnce([{ _id: 'Dhaka', count: 60 }] as never); // districtDistribution

    vi.mocked(UserModel.countDocuments).mockResolvedValueOnce(200 as never);
    vi.mocked(RiderModel.countDocuments).mockResolvedValueOnce(25 as never);
    vi.mocked(RiderModel.aggregate).mockResolvedValueOnce([{ _id: 'bike', count: 20 }] as never);

    const stats = await AdminService.getStats();

    expect(stats.parcels).toEqual({
      total: 100,
      pending: 20,
      onTheWay: 15,
      delivered: 50,
      cancelled: 10,
      returned: 5,
    });
    expect(stats.revenue).toBe(25000);
    expect(stats.profit).toBe(21250);
    expect(stats.users).toEqual({ customers: 200, riders: 25 });
    expect(stats.dailyBookings).toHaveLength(7);
    expect(stats.avgDeliveryTime).toBe(4.5);
    expect(stats.riderLeaderboard).toEqual([{ name: 'Kamal', deliveredCount: 12 }]);
    expect(stats.fleetDistribution).toEqual([{ _id: 'bike', count: 20 }]);
  });

  it('createAnnouncement inserts notifications for all users and logs audit, skipping insertMany when empty', async () => {
    vi.mocked(UserModel.find).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce([{ email: 'a@b.com' }, { email: 'c@d.com' }]),
    } as never);
    vi.mocked(NotificationModel.insertMany).mockResolvedValueOnce([] as never);
    vi.mocked(AuditModel.create).mockResolvedValueOnce({} as never);

    const count = await AdminService.createAnnouncement('System maintenance', adminEmail);
    expect(count).toBe(2);
    expect(NotificationModel.insertMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          email: 'a@b.com',
          message: 'ANNOUNCEMENT: System maintenance',
          type: 'admin_alert',
        }),
      ]),
    );
    expect(AuditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ admin_email: adminEmail, action: 'BULK_ANNOUNCEMENT' }),
    );

    vi.clearAllMocks();
    vi.mocked(UserModel.find).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce([]),
    } as never);
    vi.mocked(AuditModel.create).mockResolvedValueOnce({} as never);

    const zeroCount = await AdminService.createAnnouncement('No users', adminEmail);
    expect(zeroCount).toBe(0);
    expect(NotificationModel.insertMany).not.toHaveBeenCalled();
    expect(AuditModel.create).toHaveBeenCalledTimes(1);
  });

  it('getSettings returns existing settings or initializes defaults when missing', async () => {
    const existing = { base_delivery_fee: 60, cost_per_kg: 25, rider_commission_percentage: 20 };
    vi.mocked(SettingsModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(existing),
    } as never);

    await expect(AdminService.getSettings()).resolves.toEqual(existing);
    expect(SettingsModel.create).not.toHaveBeenCalled();

    vi.mocked(SettingsModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);
    vi.mocked(SettingsModel.create).mockResolvedValueOnce({} as never);

    const created = await AdminService.getSettings();
    expect(SettingsModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        base_delivery_fee: 50,
        cost_per_kg: 20,
        rider_commission_percentage: 15,
      }),
    );
    expect(created.base_delivery_fee).toBe(50);
  });

  it('updateSettings upserts numeric settings and writes an audit log', async () => {
    vi.mocked(SettingsModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
    vi.mocked(AuditModel.create).mockResolvedValueOnce({} as never);

    await AdminService.updateSettings(
      { base_delivery_fee: 70, cost_per_kg: 30, rider_commission_percentage: 18 },
      adminEmail,
    );

    expect(SettingsModel.updateOne).toHaveBeenCalledWith(
      {},
      {
        $set: expect.objectContaining({
          base_delivery_fee: 70,
          cost_per_kg: 30,
          rider_commission_percentage: 18,
          updated_by: adminEmail,
        }),
      },
      { upsert: true },
    );
    expect(AuditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'UPDATE_SETTINGS', admin_email: adminEmail }),
    );
  });

  it('updateUserStatus normalizes emails, enforces authoritative DB role inside transaction, handles idempotent status, and writes audit only on actual change', async () => {
    await expect(
      AdminService.updateUserStatus('  ADMIN@Gram2City.com ', 'suspended', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 400,
      message: 'Admins cannot suspend their own account.',
    });
    expect(UserModel.findOne).not.toHaveBeenCalled();

    // Non-admin actor in DB is rejected authoritatively
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: adminEmail, role: 'user', status: 'active' }) as never,
    );
    await expect(
      AdminService.updateUserStatus('user@gram2city.com', 'suspended', '  ADMIN@Gram2City.com '),
    ).resolves.toEqual({
      success: false,
      statusCode: 403,
      message: 'Forbidden: Admin privileges required.',
    });
    expect(UserModel.findOne).toHaveBeenCalledWith({ email: adminEmail });
    expect(UserModel.updateOne).not.toHaveBeenCalled();

    // Missing target user
    vi.mocked(UserModel.findOne)
      .mockReturnValueOnce(
        createSessionLean({ email: adminEmail, role: 'admin', status: 'active' }) as never,
      )
      .mockReturnValueOnce(createSessionLean(null) as never);
    await expect(
      AdminService.updateUserStatus('  MISSING@G.com ', 'suspended', adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 404, message: 'User not found' });
    expect(UserModel.findOne).toHaveBeenLastCalledWith({ email: 'missing@g.com' });
    expect(AuditModel.create).not.toHaveBeenCalled();

    // Non-superAdmin targeting superAdmin
    vi.mocked(UserModel.findOne)
      .mockReturnValueOnce(
        createSessionLean({ email: adminEmail, role: 'admin', status: 'active' }) as never,
      )
      .mockReturnValueOnce(
        createSessionLean({ email: 'super@g.com', role: 'superAdmin', status: 'active' }) as never,
      );
    await expect(
      AdminService.updateUserStatus('super@g.com', 'suspended', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 403,
      message: 'Only a superAdmin can change a superAdmin account status.',
    });
    expect(UserModel.updateOne).not.toHaveBeenCalled();
    expect(AuditModel.create).not.toHaveBeenCalled();

    // Idempotent when already in requested status (no update, no audit)
    vi.mocked(UserModel.findOne)
      .mockReturnValueOnce(
        createSessionLean({ email: adminEmail, role: 'admin', status: 'active' }) as never,
      )
      .mockReturnValueOnce(
        createSessionLean({
          email: 'user@gram2city.com',
          role: 'user',
          status: 'suspended',
        }) as never,
      );
    await expect(
      AdminService.updateUserStatus('  User@Gram2City.com ', 'suspended', adminEmail),
    ).resolves.toEqual({
      success: true,
      message: 'User account is already suspended.',
    });
    expect(UserModel.updateOne).not.toHaveBeenCalled();
    expect(AuditModel.create).not.toHaveBeenCalled();

    // Concurrent actor role demotion aborts transaction with 403 before updating target
    vi.mocked(UserModel.findOne)
      .mockReturnValueOnce(
        createSessionLean({ email: adminEmail, role: 'admin', status: 'active' }) as never,
      )
      .mockReturnValueOnce(
        createSessionLean({
          email: 'user@gram2city.com',
          role: 'user',
          status: 'active',
        }) as never,
      );
    vi.mocked(UserModel.updateOne).mockResolvedValueOnce({
      matchedCount: 0,
      modifiedCount: 0,
    } as never);
    await expect(
      AdminService.updateUserStatus('user@gram2city.com', 'suspended', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 403,
      message: 'Actor authorization changed concurrently. Action aborted.',
    });
    expect(UserModel.updateOne).toHaveBeenCalledTimes(1);
    expect(AuditModel.create).not.toHaveBeenCalled();

    // Actual status change locks actor role/status via __v, updates target, and writes audit inside transaction
    vi.clearAllMocks();
    vi.mocked(UserModel.findOne)
      .mockReturnValueOnce(
        createSessionLean({ email: adminEmail, role: 'admin', status: 'active' }) as never,
      )
      .mockReturnValueOnce(
        createSessionLean({
          email: 'user@gram2city.com',
          role: 'user',
          status: 'active',
        }) as never,
      );
    vi.mocked(UserModel.updateOne)
      .mockResolvedValueOnce({ matchedCount: 1, modifiedCount: 1 } as never)
      .mockResolvedValueOnce({ matchedCount: 1, modifiedCount: 1 } as never);
    vi.mocked(AuditModel.create).mockResolvedValueOnce([{}] as never);

    await expect(
      AdminService.updateUserStatus('  User@Gram2City.com ', 'suspended', '  ADMIN@Gram2City.com '),
    ).resolves.toEqual({
      success: true,
      message: 'User account suspended successfully.',
    });
    expect(UserModel.updateOne).toHaveBeenNthCalledWith(
      1,
      {
        email: adminEmail,
        role: { $in: ['admin', 'superAdmin'] },
        status: { $ne: 'suspended' },
      },
      { $inc: { __v: 1 } },
      { session: mockSession },
    );
    expect(UserModel.updateOne).toHaveBeenNthCalledWith(
      2,
      { email: 'user@gram2city.com', status: { $ne: 'suspended' } },
      { $set: { status: 'suspended' } },
      { session: mockSession },
    );
    expect(AuditModel.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          admin_email: adminEmail,
          action: 'USER_STATUS_CHANGE',
          target_id: 'user@gram2city.com',
        }),
      ],
      { session: mockSession },
    );
    expect(mockSession.endSession).toHaveBeenCalled();
  });

  it('getAllParcels applies status and date range filters with pagination', async () => {
    const chain = createFindChain([{ trackingId: 'TRK-1' }]);
    vi.mocked(ParcelModel.countDocuments).mockResolvedValueOnce(1 as never);
    vi.mocked(ParcelModel.find).mockReturnValueOnce(chain as never);

    const res = await AdminService.getAllParcels(
      { delivery_status: 'pending', startDate: '2026-12-01', endDate: '2026-12-03' },
      2,
      10,
    );

    expect(ParcelModel.countDocuments).toHaveBeenCalledWith({
      delivery_status: 'pending',
      creation_date: {
        $gte: new Date('2026-12-01').toISOString(),
        $lte: new Date('2026-12-03').toISOString(),
      },
    });
    expect(chain.skip).toHaveBeenCalledWith(10);
    expect(chain.limit).toHaveBeenCalledWith(10);
    expect(res).toEqual({ parcels: [{ trackingId: 'TRK-1' }], totalItems: 1 });
  });

  it('assignRiderToParcel validates ObjectIds, requires approved rider and eligible parcel status, and uses a transaction', async () => {
    const parcelId = new ObjectId().toString();
    const riderId = new ObjectId();

    await expect(
      AdminService.assignRiderToParcel('bad-parcel', riderId.toString(), adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 400, message: 'Invalid parcel ID' });
    await expect(
      AdminService.assignRiderToParcel(parcelId, 'bad-rider', adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 400, message: 'Invalid rider ID' });
    expect(RiderModel.findOne).not.toHaveBeenCalled();

    vi.mocked(RiderModel.findOne).mockReturnValueOnce(createSessionLean(null) as never);
    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 404, message: 'Rider not found' });

    vi.mocked(RiderModel.findOne).mockReturnValueOnce(
      createSessionLean({ _id: riderId, status: 'pending' }) as never,
    );
    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: "Rider is not approved (current status: 'pending').",
    });

    vi.mocked(RiderModel.findOne).mockReturnValueOnce(
      createSessionLean({
        _id: riderId,
        name: 'Kamal',
        email: 'k@g.com',
        phone: '017',
        status: 'approved',
        vehicleType: 'bike',
      }) as never,
    );
    vi.mocked(ParcelModel.findOne).mockReturnValueOnce(createSessionLean(null) as never);
    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 404, message: 'Parcel not found' });

    vi.mocked(RiderModel.findOne).mockReturnValueOnce(
      createSessionLean({ _id: riderId, status: 'approved', vehicleType: 'bike' }) as never,
    );
    vi.mocked(ParcelModel.findOne).mockReturnValueOnce(
      createSessionLean({ delivery_status: 'delivered' }) as never,
    );
    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: "Parcel with status 'delivered' cannot be assigned.",
    });

    vi.mocked(RiderModel.findOne).mockReturnValueOnce(
      createSessionLean({ _id: riderId, status: 'approved', vehicleType: 'bike' }) as never,
    );
    vi.mocked(ParcelModel.findOne).mockReturnValueOnce(
      createSessionLean({ delivery_status: 'pending', requiredVehicle: 'car' }) as never,
    );
    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 400,
      message: 'Vehicle mismatch: Parcel requires car, but rider has bike.',
    });

    // Successful transactional assignment
    vi.mocked(RiderModel.findOne).mockReturnValueOnce(
      createSessionLean({
        _id: riderId,
        name: 'Kamal',
        email: 'k@g.com',
        phone: '017',
        status: 'approved',
        vehicleType: 'bike',
      }) as never,
    );
    vi.mocked(ParcelModel.findOne).mockReturnValueOnce(
      createSessionLean({
        trackingId: 'TRK-1',
        delivery_status: 'not_collected',
        requiredVehicle: 'bike',
      }) as never,
    );
    vi.mocked(RiderModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(TrackingModel.create).mockResolvedValueOnce([{}] as never);

    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({ success: true, message: 'Rider assigned successfully' });
    expect(RiderModel.updateOne).toHaveBeenCalledWith(
      { _id: riderId, status: 'approved' },
      { $inc: { assignment_version: 1 } },
      { session: mockSession },
    );
    expect(ParcelModel.updateOne).toHaveBeenLastCalledWith(
      {
        _id: new ObjectId(parcelId),
        delivery_status: { $in: ['pending', 'not_collected'] },
      },
      expect.any(Object),
      { session: mockSession },
    );
    expect(TrackingModel.create).toHaveBeenCalledWith(
      [expect.objectContaining({ trackingId: 'TRK-1', status: 'assigned' })],
      { session: mockSession },
    );
    expect(mockSession.endSession).toHaveBeenCalled();
  });

  it('assignRiderToParcel aborts with 409 when rider approval changes concurrently or parcel status changes concurrently', async () => {
    const parcelId = new ObjectId().toString();
    const riderId = new ObjectId();

    // Concurrent rider approval revocation at commit boundary
    vi.mocked(RiderModel.findOne).mockReturnValueOnce(
      createSessionLean({
        _id: riderId,
        name: 'Kamal',
        status: 'approved',
        vehicleType: 'bike',
      }) as never,
    );
    vi.mocked(ParcelModel.findOne).mockReturnValueOnce(
      createSessionLean({
        trackingId: 'TRK-1',
        delivery_status: 'pending',
        requiredVehicle: 'bike',
      }) as never,
    );
    vi.mocked(RiderModel.updateOne).mockResolvedValueOnce({
      matchedCount: 0,
      modifiedCount: 0,
    } as never);

    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: 'Rider approval status changed concurrently. Please retry.',
    });
    expect(ParcelModel.updateOne).not.toHaveBeenCalled();
    expect(TrackingModel.create).not.toHaveBeenCalled();

    // Concurrent parcel status change
    vi.mocked(RiderModel.findOne).mockReturnValueOnce(
      createSessionLean({
        _id: riderId,
        name: 'Kamal',
        status: 'approved',
        vehicleType: 'bike',
      }) as never,
    );
    vi.mocked(ParcelModel.findOne).mockReturnValueOnce(
      createSessionLean({
        trackingId: 'TRK-1',
        delivery_status: 'pending',
        requiredVehicle: 'bike',
      }) as never,
    );
    vi.mocked(RiderModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 0,
    } as never);

    await expect(
      AdminService.assignRiderToParcel(parcelId, riderId.toString(), adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: 'Parcel status changed concurrently. Please retry.',
    });
    expect(TrackingModel.create).not.toHaveBeenCalled();
    expect(mockSession.endSession).toHaveBeenCalledTimes(2);
  });

  it('getMerchants and updateMerchantStatus enforce ObjectId, transitions, transaction, and role synchronization', async () => {
    const chain = createFindChain([{ businessName: 'Shop' }]);
    vi.mocked(MerchantModel.find).mockReturnValueOnce(chain as never);
    await expect(AdminService.getMerchants('pending')).resolves.toEqual([{ businessName: 'Shop' }]);
    expect(MerchantModel.find).toHaveBeenCalledWith({ status: 'pending' });

    const merchantId = new ObjectId().toString();
    await expect(
      AdminService.updateMerchantStatus('bad-id', 'approved', adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 400, message: 'Invalid merchant ID' });

    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(createSessionLean(null) as never);
    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 404, message: 'Merchant not found' });

    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'rejected' }) as never,
    );
    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: "Cannot transition merchant from 'rejected' to 'approved'.",
    });

    // Missing associated user returns 404 and skips all writes
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'pending' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(createSessionLean(null) as never);
    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({ success: false, statusCode: 404, message: 'Associated user not found' });
    expect(MerchantModel.updateOne).not.toHaveBeenCalled();
    expect(UserModel.updateOne).not.toHaveBeenCalled();
    expect(AuditModel.create).not.toHaveBeenCalled();

    // Concurrent merchant status change
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'pending' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', role: 'user' }) as never,
    );
    vi.mocked(MerchantModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 0,
    } as never);
    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: 'Merchant status changed concurrently. Please retry.',
    });
    expect(UserModel.updateOne).not.toHaveBeenCalled();

    // Successful approval updates merchant, user role, and audit inside transaction
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'pending' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', role: 'user' }) as never,
    );
    vi.mocked(MerchantModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(UserModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(AuditModel.create).mockResolvedValueOnce([{}] as never);

    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({ success: true, message: 'Merchant status updated to approved' });
    expect(MerchantModel.updateOne).toHaveBeenLastCalledWith(
      { _id: new ObjectId(merchantId), status: 'pending' },
      expect.objectContaining({ $set: expect.objectContaining({ status: 'approved' }) }),
      { session: mockSession, runValidators: true },
    );
    expect(UserModel.updateOne).toHaveBeenCalledWith(
      { email: 'm@g.com', role: 'user' },
      { $set: { role: 'merchant' } },
      { session: mockSession },
    );
    expect(AuditModel.create).toHaveBeenCalledWith(
      [expect.objectContaining({ action: 'MERCHANT_STATUS_CHANGE', target_id: merchantId })],
      { session: mockSession },
    );

    // Successful suspension demotes user role inside transaction
    vi.clearAllMocks();
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'approved' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', role: 'merchant' }) as never,
    );
    vi.mocked(MerchantModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(UserModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(AuditModel.create).mockResolvedValueOnce([{}] as never);

    await expect(
      AdminService.updateMerchantStatus(merchantId, 'suspended', adminEmail),
    ).resolves.toEqual({ success: true, message: 'Merchant status updated to suspended' });
    expect(UserModel.updateOne).toHaveBeenCalledWith(
      { email: 'm@g.com', role: 'merchant' },
      { $set: { role: 'user' } },
      { session: mockSession },
    );
  });

  it('updateMerchantStatus aborts transaction when user role update fails or detects concurrent role change', async () => {
    const merchantId = new ObjectId().toString();

    // Concurrent user role change (modifiedCount 0)
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'pending' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', role: 'user' }) as never,
    );
    vi.mocked(MerchantModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(UserModel.updateOne).mockResolvedValueOnce({
      matchedCount: 0,
      modifiedCount: 0,
    } as never);

    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: 'Associated user role changed concurrently. Please retry.',
    });
    expect(AuditModel.create).not.toHaveBeenCalled();
    expect(mockSession.endSession).toHaveBeenCalledTimes(1);

    // Unexpected failure during UserModel.updateOne propagates to abort transaction
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'pending' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', role: 'user' }) as never,
    );
    vi.mocked(MerchantModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(UserModel.updateOne).mockRejectedValueOnce(new Error('User role write failed'));

    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).rejects.toThrow('User role write failed');
    expect(AuditModel.create).not.toHaveBeenCalled();
    expect(mockSession.endSession).toHaveBeenCalledTimes(2);
  });

  it('updateMerchantStatus protects admin and superAdmin roles and allows already-merchant users', async () => {
    const merchantId = new ObjectId().toString();

    // Associated user already has role 'merchant' -> succeeds without overwriting role
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', businessName: 'Shop', status: 'suspended' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'm@g.com', role: 'merchant' }) as never,
    );
    vi.mocked(MerchantModel.updateOne).mockResolvedValueOnce({
      matchedCount: 1,
      modifiedCount: 1,
    } as never);
    vi.mocked(AuditModel.create).mockResolvedValueOnce([{}] as never);

    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({ success: true, message: 'Merchant status updated to approved' });
    expect(UserModel.updateOne).not.toHaveBeenCalled();
    expect(AuditModel.create).toHaveBeenCalledTimes(1);

    // Associated user has role 'admin' -> rejects and aborts transaction
    vi.clearAllMocks();
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'admin-user@g.com', businessName: 'Shop', status: 'pending' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'admin-user@g.com', role: 'admin' }) as never,
    );

    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: "Cannot promote user with role 'admin' to merchant.",
    });
    await expect(mockSession.withTransaction.mock.results[0].value).rejects.toThrow(
      "Cannot promote user with role 'admin' to merchant.",
    );
    expect(MerchantModel.updateOne).not.toHaveBeenCalled();
    expect(UserModel.updateOne).not.toHaveBeenCalled();
    expect(AuditModel.create).not.toHaveBeenCalled();
    expect(mockSession.endSession).toHaveBeenCalledTimes(1);

    // Associated user has role 'superAdmin' -> rejects and aborts transaction
    vi.clearAllMocks();
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'super@g.com', businessName: 'Shop', status: 'pending' }) as never,
    );
    vi.mocked(UserModel.findOne).mockReturnValueOnce(
      createSessionLean({ email: 'super@g.com', role: 'superAdmin' }) as never,
    );

    await expect(
      AdminService.updateMerchantStatus(merchantId, 'approved', adminEmail),
    ).resolves.toEqual({
      success: false,
      statusCode: 409,
      message: "Cannot promote user with role 'superAdmin' to merchant.",
    });
    await expect(mockSession.withTransaction.mock.results[0].value).rejects.toThrow(
      "Cannot promote user with role 'superAdmin' to merchant.",
    );
    expect(MerchantModel.updateOne).not.toHaveBeenCalled();
    expect(UserModel.updateOne).not.toHaveBeenCalled();
    expect(AuditModel.create).not.toHaveBeenCalled();
    expect(mockSession.endSession).toHaveBeenCalledTimes(1);
  });

  it('getFleetDistribution, getPayouts, and getAllUsers query respective models', async () => {
    vi.mocked(RiderModel.aggregate).mockResolvedValueOnce([{ _id: 'bike', count: 5 }] as never);
    await expect(AdminService.getFleetDistribution()).resolves.toEqual([{ _id: 'bike', count: 5 }]);

    const payoutChain = createFindChain([{ amount: 500 }]);
    vi.mocked(CashoutModel.find).mockReturnValueOnce(payoutChain as never);
    await expect(AdminService.getPayouts()).resolves.toEqual([{ amount: 500 }]);

    const userChain = createFindChain([{ email: 'ali@g.com' }]);
    vi.mocked(UserModel.countDocuments).mockResolvedValueOnce(1 as never);
    vi.mocked(UserModel.find).mockReturnValueOnce(userChain as never);

    const usersRes = await AdminService.getAllUsers('a.b+c*(d)?[e]\\f^(a+)+$', 1, 10);
    expect(UserModel.countDocuments).toHaveBeenCalledWith({
      role: 'user',
      email: {
        $regex: 'a\\.b\\+c\\*\\(d\\)\\?\\[e\\]\\\\f\\^\\(a\\+\\)\\+\\$',
        $options: 'i',
      },
    });
    expect(usersRes).toEqual({ users: [{ email: 'ali@g.com' }], totalItems: 1 });
  });
});
