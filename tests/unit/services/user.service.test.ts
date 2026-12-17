import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

vi.mock('../../../src/db/models', () => ({
  UserModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    aggregate: vi.fn(),
    updateOne: vi.fn(),
    create: vi.fn(),
  },
  ParcelModel: {
    aggregate: vi.fn(),
  },
  AvatarModel: {
    find: vi.fn(),
    create: vi.fn(),
    insertMany: vi.fn(),
    deleteOne: vi.fn(),
  },
  AddressModel: {
    find: vi.fn(),
    updateMany: vi.fn(),
    create: vi.fn(),
    deleteOne: vi.fn(),
  },
}));

import { UserService } from '../../../src/modules/user/user.service';
import { UserModel, ParcelModel, AvatarModel, AddressModel } from '../../../src/db/models';

describe('UserService', () => {
  const validId = new ObjectId().toHexString();

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('searchUsers', () => {
    it('searches users by case-insensitive email regex with limit 10', async () => {
      const mockUsers = [{ email: 'shuvo@gram2city.com', role: 'user' }];
      const lean = vi.fn().mockResolvedValueOnce(mockUsers);
      const limit = vi.fn().mockReturnValueOnce({ lean });
      const select = vi.fn().mockReturnValueOnce({ limit });
      vi.mocked(UserModel.find).mockReturnValueOnce({ select } as never);

      const result = await UserService.searchUsers('shuvo');

      expect(UserModel.find).toHaveBeenCalledWith({
        email: { $regex: 'shuvo', $options: 'i' },
      });
      expect(select).toHaveBeenCalledWith('email createdAt role name photoURL');
      expect(limit).toHaveBeenCalledWith(10);
      expect(result).toEqual(mockUsers);
    });

    it('escapes regex metacharacters in search query to prevent regex injection', async () => {
      const lean = vi.fn().mockResolvedValueOnce([]);
      const limit = vi.fn().mockReturnValueOnce({ lean });
      const select = vi.fn().mockReturnValueOnce({ limit });
      vi.mocked(UserModel.find).mockReturnValueOnce({ select } as never);

      await UserService.searchUsers('a.b*c+(d)[e]\\f');

      expect(UserModel.find).toHaveBeenCalledWith({
        email: { $regex: 'a\\.b\\*c\\+\\(d\\)\\[e\\]\\\\f', $options: 'i' },
      });
    });
  });

  describe('getStaffList', () => {
    it('returns admin and superAdmin users with projected fields', async () => {
      const staff = [{ email: 'admin@gram2city.com', role: 'admin' }];
      const lean = vi.fn().mockResolvedValueOnce(staff);
      const select = vi.fn().mockReturnValueOnce({ lean });
      vi.mocked(UserModel.find).mockReturnValueOnce({ select } as never);

      const result = await UserService.getStaffList();

      expect(UserModel.find).toHaveBeenCalledWith({ role: { $in: ['admin', 'superAdmin'] } });
      expect(select).toHaveBeenCalledWith('email role name last_login');
      expect(result).toEqual(staff);
    });
  });

  describe('getUsersSummary', () => {
    it('aggregates role counts, recentlyJoined, activeToday, and total', async () => {
      vi.mocked(UserModel.aggregate).mockResolvedValueOnce([
        {
          roleCounts: [
            { _id: 'user', count: 10 },
            { _id: 'rider', count: 4 },
            { _id: 'admin', count: 2 },
            { _id: 'superAdmin', count: 1 },
          ],
          recentlyJoined: [{ count: 3 }],
          activeToday: [{ count: 5 }],
        },
      ] as never);

      const summary = await UserService.getUsersSummary();

      expect(summary).toEqual({
        superAdmin: 1,
        admin: 2,
        user: 10,
        rider: 4,
        recentlyJoined: 3,
        activeToday: 5,
        total: 17,
      });
    });

    it('defaults missing role counts and empty facet arrays to 0', async () => {
      vi.mocked(UserModel.aggregate).mockResolvedValueOnce([
        { roleCounts: [], recentlyJoined: [], activeToday: [] },
      ] as never);

      const summary = await UserService.getUsersSummary();

      expect(summary).toEqual({
        superAdmin: 0,
        admin: 0,
        user: 0,
        rider: 0,
        recentlyJoined: 0,
        activeToday: 0,
        total: 0,
      });
    });
  });

  describe('updateUserRole & updateUserProfile', () => {
    it('updates user role by email', async () => {
      vi.mocked(UserModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const res = await UserService.updateUserRole('u@gram2city.com', 'rider');

      expect(UserModel.updateOne).toHaveBeenCalledWith(
        { email: 'u@gram2city.com' },
        { $set: { role: 'rider' } },
      );
      expect(res).toEqual({ modifiedCount: 1 });
    });

    it('updates user profile fields by email', async () => {
      vi.mocked(UserModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      await UserService.updateUserProfile('u@gram2city.com', { name: 'Updated', phone: '01712345678' });

      expect(UserModel.updateOne).toHaveBeenCalledWith(
        { email: 'u@gram2city.com' },
        { $set: { name: 'Updated', phone: '01712345678' } },
      );
    });
  });

  describe('getUserByEmail, createUserRecord & syncUser', () => {
    it('fetches lean user by email and returns null if missing', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(UserModel.findOne).mockReturnValueOnce({ lean } as never);

      const res = await UserService.getUserByEmail('missing@gram2city.com');

      expect(UserModel.findOne).toHaveBeenCalledWith({ email: 'missing@gram2city.com' });
      expect(res).toBeNull();
    });

    it('creates user record via UserModel.create', async () => {
      const newUser = { email: 'new@gram2city.com', role: 'user' as const };
      vi.mocked(UserModel.create).mockResolvedValueOnce({ _id: validId, ...newUser } as never);

      const res = await UserService.createUserRecord(newUser);

      expect(UserModel.create).toHaveBeenCalledWith(newUser);
      expect(res).toMatchObject({ _id: validId, email: 'new@gram2city.com' });
    });

    it('upserts user document in syncUser', async () => {
      const updateDoc = { $setOnInsert: { email: 's@gram2city.com', role: 'user' } };
      vi.mocked(UserModel.updateOne).mockResolvedValueOnce({ acknowledged: true } as never);

      await UserService.syncUser('s@gram2city.com', updateDoc);

      expect(UserModel.updateOne).toHaveBeenCalledWith(
        { email: 's@gram2city.com' },
        updateDoc,
        { upsert: true },
      );
    });
  });

  describe('getUserStats', () => {
    it('returns aggregated parcel stats and defaults to zeros when no parcels exist', async () => {
      vi.mocked(ParcelModel.aggregate)
        .mockResolvedValueOnce([{ totalBooked: 4, unpaidCount: 1, totalSpent: 350 }] as never)
        .mockResolvedValueOnce([] as never);

      const populated = await UserService.getUserStats('u@gram2city.com');
      expect(populated).toEqual({ totalBooked: 4, unpaidCount: 1, totalSpent: 350 });

      const empty = await UserService.getUserStats('new@gram2city.com');
      expect(empty).toEqual({ totalBooked: 0, unpaidCount: 0, totalSpent: 0 });
    });
  });

  describe('Avatars', () => {
    it('getRandomAvatar returns a DiceBear URL fallback when no active avatars exist', async () => {
      const lean = vi.fn().mockResolvedValueOnce([]);
      vi.mocked(AvatarModel.find).mockReturnValueOnce({ lean } as never);

      const result = await UserService.getRandomAvatar();

      expect(AvatarModel.find).toHaveBeenCalledWith({ isActive: true });
      expect(result.url).toMatch(/^https:\/\/api\.dicebear\.com\/7\.x\/lorelei\/svg\?seed=/);
    });

    it('getRandomAvatar picks an avatar from active avatars when available', async () => {
      const avatars = [{ url: 'https://cdn.test/a1.png', isActive: true }];
      const lean = vi.fn().mockResolvedValueOnce(avatars);
      vi.mocked(AvatarModel.find).mockReturnValueOnce({ lean } as never);

      const result = await UserService.getRandomAvatar();

      expect(result).toEqual(avatars[0]);
    });

    it('getAllAvatars, addAvatar, magicGenerateAvatars, and deleteAvatar delegate to AvatarModel', async () => {
      const lean = vi.fn().mockResolvedValueOnce([{ url: 'a.png' }]);
      vi.mocked(AvatarModel.find).mockReturnValueOnce({ lean } as never);
      vi.mocked(AvatarModel.create).mockResolvedValueOnce({ _id: validId } as never);
      vi.mocked(AvatarModel.insertMany).mockResolvedValueOnce([{ _id: validId }] as never);
      vi.mocked(AvatarModel.deleteOne).mockResolvedValueOnce({ deletedCount: 1 } as never);

      await expect(UserService.getAllAvatars()).resolves.toEqual([{ url: 'a.png' }]);
      await UserService.addAvatar({ url: 'a.png', isActive: true, createdAt: 'now' });
      await UserService.magicGenerateAvatars([{ url: 'b.png', isActive: true, createdAt: 'now' }]);
      await UserService.deleteAvatar(validId);

      expect(AvatarModel.deleteOne).toHaveBeenCalledWith({ _id: new ObjectId(validId) });
    });

    it('deleteAvatar throws on invalid ObjectId without querying DB', async () => {
      await expect(UserService.deleteAvatar('invalid-id')).rejects.toThrow();
      expect(AvatarModel.deleteOne).not.toHaveBeenCalled();
    });
  });

  describe('Addresses', () => {
    it('getAddresses returns addresses sorted by isDefault desc then createdAt desc', async () => {
      const lean = vi.fn().mockResolvedValueOnce([{ label: 'Home' }]);
      const sort = vi.fn().mockReturnValueOnce({ lean });
      vi.mocked(AddressModel.find).mockReturnValueOnce({ sort } as never);

      const res = await UserService.getAddresses('u@gram2city.com');

      expect(AddressModel.find).toHaveBeenCalledWith({ userEmail: 'u@gram2city.com' });
      expect(sort).toHaveBeenCalledWith({ isDefault: -1, createdAt: -1 });
      expect(res).toEqual([{ label: 'Home' }]);
    });

    it('addAddress resets previous defaults when isDefault=true and skips updateMany when false', async () => {
      const baseAddress = {
        label: 'Home',
        fullName: 'Shuvo',
        phone: '01712345678',
        address: 'Road 1',
        district: 'Dhaka',
        region: 'Dhaka',
        userEmail: 'u@gram2city.com',
        createdAt: 'now',
      };
      vi.mocked(AddressModel.updateMany).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(AddressModel.create).mockResolvedValueOnce({ _id: validId } as never);

      await UserService.addAddress({ ...baseAddress, isDefault: true }, 'u@gram2city.com');
      expect(AddressModel.updateMany).toHaveBeenCalledWith(
        { userEmail: 'u@gram2city.com' },
        { $set: { isDefault: false } },
      );

      vi.clearAllMocks();
      vi.mocked(AddressModel.create).mockResolvedValueOnce({ _id: validId } as never);
      await UserService.addAddress({ ...baseAddress, isDefault: false }, 'u@gram2city.com');
      expect(AddressModel.updateMany).not.toHaveBeenCalled();
      expect(AddressModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ userEmail: 'u@gram2city.com', isDefault: false }),
      );
    });

    it('deleteAddress scopes deletion by _id and userEmail', async () => {
      vi.mocked(AddressModel.deleteOne).mockResolvedValueOnce({ deletedCount: 1 } as never);

      await UserService.deleteAddress(validId, 'u@gram2city.com');

      expect(AddressModel.deleteOne).toHaveBeenCalledWith({
        _id: new ObjectId(validId),
        userEmail: 'u@gram2city.com',
      });
    });
  });
});
