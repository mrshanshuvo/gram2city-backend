import mongoose from 'mongoose';
import { ObjectId } from 'mongodb';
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
} from '../../db/models';
import { AuditLog, SystemSettings } from './admin.interface';

class TransactionAbortError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'TransactionAbortError';
  }
}

export class AdminService {
  static async getAuditLogs(): Promise<AuditLog[]> {
    return AuditModel.find().sort({ timestamp: -1 }).limit(100).lean() as unknown as AuditLog[];
  }

  static async getStats() {
    // 1. Parcel Stats
    const totalParcels = await ParcelModel.countDocuments();
    const pendingParcels = await ParcelModel.countDocuments({
      delivery_status: {
        $in: ['pending', 'assigned', 'not_collected', 'picked_up'],
      },
    });
    const onTheWayParcels = await ParcelModel.countDocuments({
      delivery_status: 'on_the_way',
    });
    const deliveredParcels = await ParcelModel.countDocuments({
      delivery_status: 'delivered',
    });
    const cancelledParcels = await ParcelModel.countDocuments({
      delivery_status: 'cancelled',
    });
    const returnedParcels = await ParcelModel.countDocuments({
      delivery_status: 'returned',
    });

    // 2. Financial Stats (Aggregation)
    const revenueData = await PaymentModel.aggregate([
      { $group: { _id: null, totalRevenue: { $sum: '$amount' } } },
    ]);

    const profitData = await ParcelModel.aggregate([
      {
        $group: {
          _id: null,
          totalProfit: {
            $sum: {
              $ifNull: ['$admin_profit', { $multiply: ['$cost', 0.85] }],
            },
          },
        },
      },
    ]);

    // 3. User Stats
    const totalUsers = await UserModel.countDocuments({ role: 'user' });
    const totalRiders = await RiderModel.countDocuments();

    // 4. Daily Bookings (Last 7 Days - Comprehensive)
    const last7Days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      last7Days.push(d.toISOString().split('T')[0]);
    }

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setHours(0, 0, 0, 0);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const bookingsRaw = await ParcelModel.aggregate([
      {
        $match: {
          $or: [
            { creation_date: { $gte: sevenDaysAgo.toISOString() } },
            { createdAt: { $gte: sevenDaysAgo.toISOString() } },
          ],
        },
      },
      {
        $group: {
          _id: {
            $substr: [{ $ifNull: ['$creation_date', '$createdAt'] }, 0, 10],
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const dailyBookings = last7Days.map((date) => ({
      _id: date,
      count: bookingsRaw.find((b: any) => b._id === date)?.count || 0,
    }));

    // 5. Parcel Type Distribution
    const typeDistribution = await ParcelModel.aggregate([
      { $group: { _id: '$parcelType', count: { $sum: 1 } } },
    ]);

    // 6. Average Delivery Time (in hours)
    const deliveryTimeData = await ParcelModel.aggregate([
      {
        $match: {
          delivery_status: 'delivered',
          delivered_at: { $exists: true },
        },
      },
      {
        $project: {
          duration: {
            $divide: [
              {
                $subtract: [
                  { $toDate: '$delivered_at' },
                  { $toDate: { $ifNull: ['$creation_date', '$createdAt'] } },
                ],
              },
              3600000, // Convert ms to hours
            ],
          },
        },
      },
      { $group: { _id: null, avgHours: { $avg: '$duration' } } },
    ]);

    // 7. Rider Leaderboard (Top 5 by Deliveries)
    const riderLeaderboard = await ParcelModel.aggregate([
      {
        $match: {
          delivery_status: 'delivered',
          assigned_rider_id: { $exists: true },
        },
      },
      {
        $group: {
          _id: '$assigned_rider_id',
          deliveredCount: { $sum: 1 },
          avgRating: { $first: '$assigned_rider_rating' },
        },
      },
      {
        $lookup: {
          from: 'riders',
          localField: '_id',
          foreignField: '_id',
          as: 'riderDetails',
        },
      },
      { $unwind: '$riderDetails' },
      {
        $project: {
          name: '$riderDetails.name',
          email: '$riderDetails.email',
          deliveredCount: 1,
          rating: { $ifNull: ['$riderDetails.average_rating', 0] },
        },
      },
      { $sort: { deliveredCount: -1 } },
      { $limit: 5 },
    ]);

    // 8. Geographic Distribution (by District)
    const districtDistribution = await ParcelModel.aggregate([
      { $group: { _id: '$receiverDistrict', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]);

    // 9. Fleet Distribution (by Vehicle Type)
    const fleetDistribution = await RiderModel.aggregate([
      { $group: { _id: '$vehicleType', count: { $sum: 1 } } },
    ]);

    return {
      parcels: {
        total: totalParcels,
        pending: pendingParcels,
        onTheWay: onTheWayParcels,
        delivered: deliveredParcels,
        cancelled: cancelledParcels,
        returned: returnedParcels,
      },
      revenue: revenueData[0]?.totalRevenue || 0,
      profit: profitData[0]?.totalProfit || 0,
      users: { customers: totalUsers, riders: totalRiders },
      dailyBookings,
      parcelTypeDistribution: typeDistribution,
      avgDeliveryTime: deliveryTimeData[0]?.avgHours || 0,
      riderLeaderboard,
      districtDistribution,
      fleetDistribution,
    };
  }

  static async createAnnouncement(message: string, adminEmail: string): Promise<number> {
    const users = await UserModel.find({}, 'email').lean();

    const notifications = users.map((u) => ({
      email: u.email,
      message: `ANNOUNCEMENT: ${message}`,
      time: new Date().toISOString(),
      isRead: false,
      type: 'admin_alert',
    }));

    if (notifications.length > 0) {
      await NotificationModel.insertMany(notifications);
    }

    await AuditModel.create({
      admin_email: adminEmail,
      action: 'BULK_ANNOUNCEMENT',
      details: `Sent announcement: ${message}`,
      timestamp: new Date().toISOString(),
    });

    return users.length;
  }

  static async getSettings(): Promise<SystemSettings> {
    let settings = await SettingsModel.findOne({}).lean();

    if (!settings) {
      const defaultSettings = {
        base_delivery_fee: 50,
        cost_per_kg: 20,
        rider_commission_percentage: 15,
        updated_at: new Date().toISOString(),
        updated_by: 'system',
      };
      await SettingsModel.create(defaultSettings);
      settings = defaultSettings as any;
    }

    return settings as unknown as SystemSettings;
  }

  static async updateSettings(
    data: {
      base_delivery_fee?: number;
      cost_per_kg?: number;
      rider_commission_percentage?: number;
    },
    adminEmail: string,
  ): Promise<void> {
    const updateData: any = {
      updated_at: new Date().toISOString(),
      updated_by: adminEmail,
    };

    if (data.base_delivery_fee !== undefined)
      updateData.base_delivery_fee = Number(data.base_delivery_fee);
    if (data.cost_per_kg !== undefined) updateData.cost_per_kg = Number(data.cost_per_kg);
    if (data.rider_commission_percentage !== undefined)
      updateData.rider_commission_percentage = Number(data.rider_commission_percentage);

    await SettingsModel.updateOne({}, { $set: updateData }, { upsert: true });

    await AuditModel.create({
      admin_email: adminEmail,
      action: 'UPDATE_SETTINGS',
      details: `Updated system settings: ${JSON.stringify(updateData)}`,
      timestamp: new Date().toISOString(),
    });
  }

  static async updateUserStatus(
    email: string,
    status: 'active' | 'suspended',
    adminEmail: string,
  ): Promise<{ success: boolean; statusCode?: number; message: string }> {
    if (status !== 'active' && status !== 'suspended') {
      return { success: false, statusCode: 400, message: 'Invalid user status.' };
    }

    const targetEmail = String(email || '')
      .trim()
      .toLowerCase();
    const actorEmail = String(adminEmail || '')
      .trim()
      .toLowerCase();

    if (!targetEmail) {
      return { success: false, statusCode: 400, message: 'Invalid target user email.' };
    }

    if (status === 'suspended' && targetEmail === actorEmail) {
      return {
        success: false,
        statusCode: 400,
        message: 'Admins cannot suspend their own account.',
      };
    }

    const session = await mongoose.startSession();
    let outcome: { success: boolean; statusCode?: number; message: string } = {
      success: false,
      statusCode: 500,
      message: 'Failed to update user status',
    };

    try {
      await session.withTransaction(async () => {
        const actingUser = await UserModel.findOne({ email: actorEmail }).session(session).lean();
        if (
          !actingUser ||
          actingUser.status === 'suspended' ||
          (actingUser.role !== 'admin' && actingUser.role !== 'superAdmin')
        ) {
          outcome = {
            success: false,
            statusCode: 403,
            message: 'Forbidden: Admin privileges required.',
          };
          return;
        }

        const targetUser = await UserModel.findOne({ email: targetEmail }).session(session).lean();
        if (!targetUser) {
          outcome = { success: false, statusCode: 404, message: 'User not found' };
          return;
        }

        if (targetUser.role === 'superAdmin' && actingUser.role !== 'superAdmin') {
          outcome = {
            success: false,
            statusCode: 403,
            message: 'Only a superAdmin can change a superAdmin account status.',
          };
          return;
        }

        if (targetUser.status === status) {
          outcome = {
            success: true,
            message: `User account is already ${status}.`,
          };
          return;
        }

        const actorAuthLock = await UserModel.updateOne(
          {
            email: actorEmail,
            role: targetUser.role === 'superAdmin' ? 'superAdmin' : { $in: ['admin', 'superAdmin'] },
            status: { $ne: 'suspended' },
          },
          { $inc: { __v: 1 } },
          { session },
        );
        if (actorAuthLock.matchedCount !== 1 || actorAuthLock.modifiedCount !== 1) {
          throw new TransactionAbortError(
            403,
            'Actor authorization changed concurrently. Action aborted.',
          );
        }

        const updateResult = await UserModel.updateOne(
          { email: targetEmail, status: { $ne: status } },
          { $set: { status } },
          { session },
        );
        if (updateResult.matchedCount === 0) {
          throw new TransactionAbortError(
            409,
            'Target user status changed concurrently. Please retry.',
          );
        }

        if (updateResult.modifiedCount === 1) {
          await AuditModel.create(
            [
              {
                admin_email: actorEmail,
                action: 'USER_STATUS_CHANGE',
                target_id: targetEmail,
                details: `Changed user ${targetEmail} status to ${status}`,
                timestamp: new Date().toISOString(),
              },
            ],
            { session },
          );
        }

        outcome = { success: true, message: `User account ${status} successfully.` };
      });

      return outcome;
    } catch (err) {
      if (err instanceof TransactionAbortError) {
        return { success: false, statusCode: err.statusCode, message: err.message };
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  static async getAllParcels(
    filter: { delivery_status?: string; startDate?: string; endDate?: string },
    page: number,
    size: number,
  ) {
    const skip = (page - 1) * size;
    const query: any = {};

    if (filter.delivery_status && filter.delivery_status !== 'all') {
      query.delivery_status = filter.delivery_status;
    }

    if (filter.startDate || filter.endDate) {
      query.creation_date = {};
      if (filter.startDate) query.creation_date.$gte = new Date(filter.startDate).toISOString();
      if (filter.endDate) query.creation_date.$lte = new Date(filter.endDate).toISOString();
    }

    const totalItems = await ParcelModel.countDocuments(query);
    const parcels = await ParcelModel.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(size)
      .lean();

    return { parcels, totalItems };
  }

  static async assignRiderToParcel(
    parcelId: string,
    riderId: string,
    _adminEmail: string,
  ): Promise<{ success: boolean; statusCode?: number; message: string }> {
    if (!ObjectId.isValid(String(parcelId))) {
      return { success: false, statusCode: 400, message: 'Invalid parcel ID' };
    }
    if (!ObjectId.isValid(String(riderId))) {
      return { success: false, statusCode: 400, message: 'Invalid rider ID' };
    }

    const riderObjectId = new ObjectId(String(riderId));
    const parcelObjectId = new ObjectId(String(parcelId));
    const ASSIGNABLE_PARCEL_STATUSES = ['pending', 'not_collected'] as const;

    const session = await mongoose.startSession();
    let outcome: { success: boolean; statusCode?: number; message: string } = {
      success: false,
      statusCode: 500,
      message: 'Failed to assign rider',
    };

    try {
      await session.withTransaction(async () => {
        const rider = await RiderModel.findOne({ _id: riderObjectId }).session(session).lean();
        if (!rider) {
          outcome = { success: false, statusCode: 404, message: 'Rider not found' };
          return;
        }
        if (rider.status !== 'approved') {
          outcome = {
            success: false,
            statusCode: 409,
            message: `Rider is not approved (current status: '${rider.status || 'unknown'}').`,
          };
          return;
        }

        const parcel = await ParcelModel.findOne({ _id: parcelObjectId }).session(session).lean();
        if (!parcel) {
          outcome = { success: false, statusCode: 404, message: 'Parcel not found' };
          return;
        }

        if (
          !ASSIGNABLE_PARCEL_STATUSES.includes(
            parcel.delivery_status as (typeof ASSIGNABLE_PARCEL_STATUSES)[number],
          )
        ) {
          outcome = {
            success: false,
            statusCode: 409,
            message: `Parcel with status '${parcel.delivery_status || 'unknown'}' cannot be assigned.`,
          };
          return;
        }

        if (
          parcel.requiredVehicle &&
          rider.vehicleType &&
          parcel.requiredVehicle !== rider.vehicleType
        ) {
          outcome = {
            success: false,
            statusCode: 400,
            message: `Vehicle mismatch: Parcel requires ${parcel.requiredVehicle}, but rider has ${rider.vehicleType}.`,
          };
          return;
        }

        const riderLock = await RiderModel.updateOne(
          { _id: riderObjectId, status: 'approved' },
          { $inc: { assignment_version: 1 } },
          { session },
        );
        if (riderLock.matchedCount !== 1 || riderLock.modifiedCount !== 1) {
          throw new TransactionAbortError(
            409,
            'Rider approval status changed concurrently. Please retry.',
          );
        }

        const result = await ParcelModel.updateOne(
          {
            _id: parcelObjectId,
            delivery_status: { $in: [...ASSIGNABLE_PARCEL_STATUSES] },
          },
          {
            $set: {
              assigned_rider_id: rider._id,
              assigned_rider_name: rider.name,
              assigned_rider_email: rider.email,
              assigned_rider_phone: rider.phone,
              delivery_status: 'assigned',
            },
          },
          { session },
        );

        if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
          throw new TransactionAbortError(
            409,
            'Parcel status changed concurrently. Please retry.',
          );
        }

        await TrackingModel.create(
          [
            {
              trackingId: parcel.trackingId,
              status: 'assigned',
              details: `Parcel assigned to rider ${rider.name}`,
              location: 'Admin Dashboard',
              time: new Date().toISOString(),
            },
          ],
          { session },
        );

        outcome = { success: true, message: 'Rider assigned successfully' };
      });

      return outcome;
    } catch (err) {
      if (err instanceof TransactionAbortError) {
        return { success: false, statusCode: err.statusCode, message: err.message };
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  static async getMerchants(status?: string): Promise<any[]> {
    const query: any = {};
    if (status) query.status = status;

    return MerchantModel.find(query).sort({ createdAt: -1 }).lean();
  }

  static async updateMerchantStatus(
    id: string,
    status: 'approved' | 'rejected' | 'suspended',
    adminEmail: string,
  ): Promise<{ success: boolean; statusCode?: number; message: string }> {
    if (status !== 'approved' && status !== 'rejected' && status !== 'suspended') {
      return { success: false, statusCode: 400, message: 'Invalid merchant status' };
    }

    if (!ObjectId.isValid(String(id))) {
      return { success: false, statusCode: 400, message: 'Invalid merchant ID' };
    }

    const merchantId = new ObjectId(String(id));
    const ALLOWED_MERCHANT_TRANSITIONS: Record<string, ReadonlyArray<string>> = {
      pending: ['approved', 'rejected'],
      approved: ['suspended'],
      suspended: ['approved'],
      rejected: [],
    };

    const session = await mongoose.startSession();
    let outcome: { success: boolean; statusCode?: number; message: string } = {
      success: false,
      statusCode: 500,
      message: 'Failed to update merchant status',
    };

    try {
      await session.withTransaction(async () => {
        const merchant = await MerchantModel.findOne({ _id: merchantId }).session(session).lean();
        if (!merchant) {
          outcome = { success: false, statusCode: 404, message: 'Merchant not found' };
          return;
        }

        const allowedNext = ALLOWED_MERCHANT_TRANSITIONS[merchant.status] || [];
        if (!allowedNext.includes(status)) {
          outcome = {
            success: false,
            statusCode: 409,
            message: `Cannot transition merchant from '${merchant.status}' to '${status}'.`,
          };
          return;
        }

        const associatedUser = await UserModel.findOne({ email: merchant.email })
          .session(session)
          .lean();
        if (!associatedUser) {
          outcome = { success: false, statusCode: 404, message: 'Associated user not found' };
          return;
        }

        if (
          status === 'approved' &&
          associatedUser.role !== 'user' &&
          associatedUser.role !== 'merchant'
        ) {
          throw new TransactionAbortError(
            409,
            `Cannot promote user with role '${associatedUser.role}' to merchant.`,
          );
        }

        const updateResult = await MerchantModel.updateOne(
          { _id: merchantId, status: merchant.status },
          { $set: { status, updatedAt: new Date().toISOString() } },
          { session, runValidators: true },
        );

        if (updateResult.matchedCount !== 1 || updateResult.modifiedCount !== 1) {
          throw new TransactionAbortError(
            409,
            'Merchant status changed concurrently. Please retry.',
          );
        }

        if (status === 'approved' && associatedUser.role === 'user') {
          const userUpdate = await UserModel.updateOne(
            { email: merchant.email, role: 'user' },
            { $set: { role: 'merchant' } },
            { session },
          );
          if (userUpdate.matchedCount !== 1 || userUpdate.modifiedCount !== 1) {
            throw new TransactionAbortError(
              409,
              'Associated user role changed concurrently. Please retry.',
            );
          }
        } else if (
          (status === 'suspended' || status === 'rejected') &&
          associatedUser.role === 'merchant'
        ) {
          const userUpdate = await UserModel.updateOne(
            { email: merchant.email, role: 'merchant' },
            { $set: { role: 'user' } },
            { session },
          );
          if (userUpdate.matchedCount !== 1 || userUpdate.modifiedCount !== 1) {
            throw new TransactionAbortError(
              409,
              'Associated user role changed concurrently. Please retry.',
            );
          }
        }

        await AuditModel.create(
          [
            {
              admin_email: adminEmail,
              action: 'MERCHANT_STATUS_CHANGE',
              target_id: id,
              details: `Changed merchant ${merchant.businessName} status to ${status}`,
              timestamp: new Date().toISOString(),
            },
          ],
          { session },
        );

        outcome = { success: true, message: `Merchant status updated to ${status}` };
      });

      return outcome;
    } catch (err) {
      if (err instanceof TransactionAbortError) {
        return { success: false, statusCode: err.statusCode, message: err.message };
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  static async getFleetDistribution(): Promise<any[]> {
    return RiderModel.aggregate([{ $group: { _id: '$vehicleType', count: { $sum: 1 } } }]);
  }

  static async getPayouts(): Promise<any[]> {
    return CashoutModel.find().sort({ requested_at: -1 }).lean();
  }

  static async updatePayoutStatus(
    id: string,
    status: 'approved' | 'rejected',
    adminEmail: string,
  ): Promise<{ success: boolean; statusCode?: number; message: string }> {
    if (status !== 'approved' && status !== 'rejected') {
      return {
        success: false,
        statusCode: 400,
        message: "Invalid payout status. Allowed transitions are 'approved' or 'rejected'.",
      };
    }

    if (!ObjectId.isValid(String(id))) {
      return { success: false, statusCode: 400, message: 'Invalid payout ID' };
    }

    const payoutId = new ObjectId(String(id));
    const updateResult = await CashoutModel.updateOne(
      { _id: payoutId, status: 'pending' },
      {
        $set: {
          status,
          processed_at: new Date().toISOString(),
          processed_by: adminEmail,
        },
      },
      { runValidators: true },
    );

    if (updateResult.modifiedCount !== 1) {
      const existing = await CashoutModel.findOne({ _id: payoutId }).lean();
      if (!existing) {
        return { success: false, statusCode: 404, message: 'Payout request not found' };
      }
      return {
        success: false,
        statusCode: 409,
        message: `Cannot transition payout from '${existing.status}' to '${status}'.`,
      };
    }

    const payout = await CashoutModel.findOne({ _id: payoutId }).lean();
    if (payout) {
      await NotificationModel.create({
        email: payout.rider_email,
        message: `Your payout request of ${payout.amount} BDT has been ${status}.`,
        time: new Date().toISOString(),
        isRead: false,
        type: 'payment',
      });

      await AuditModel.create({
        admin_email: adminEmail,
        action: 'PAYOUT_STATUS_CHANGE',
        target_id: id,
        details: `Set payout status for ${payout.rider_email} to ${status}`,
        timestamp: new Date().toISOString(),
      });
    }

    return { success: true, message: `Payout request ${status} successfully.` };
  }

  static async getAllUsers(search?: string, page: number = 1, size: number = 10) {
    const skip = (page - 1) * size;
    const query: any = { role: 'user' };

    if (search) {
      const escapedSearch = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.email = { $regex: escapedSearch, $options: 'i' };
    }

    const totalItems = await UserModel.countDocuments(query);
    const users = await UserModel.find(query).sort({ createdAt: -1 }).skip(skip).limit(size).lean();

    return { users, totalItems };
  }
}
