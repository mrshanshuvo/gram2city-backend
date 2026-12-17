import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

vi.mock('../../../src/modules/user/user.service', () => ({
  UserService: {
    searchUsers: vi.fn(),
    getStaffList: vi.fn(),
    getUsersSummary: vi.fn(),
    updateUserRole: vi.fn(),
    updateUserProfile: vi.fn(),
    getUserByEmail: vi.fn(),
    createUserRecord: vi.fn(),
    syncUser: vi.fn(),
    getUserStats: vi.fn(),
    getRandomAvatar: vi.fn(),
    getAllAvatars: vi.fn(),
    addAvatar: vi.fn(),
    magicGenerateAvatars: vi.fn(),
    deleteAvatar: vi.fn(),
    getAddresses: vi.fn(),
    addAddress: vi.fn(),
    deleteAddress: vi.fn(),
  },
}));

import {
  searchUsers,
  getStaffList,
  getUsersSummary,
  updateUserRole,
  updateUserProfile,
  registerUser,
  syncUser,
  getUserStats,
  getUserByEmail,
  getRandomAvatar,
  getAllAvatars,
  addAvatar,
  magicGenerateAvatars,
  deleteAvatar,
  getMyAddresses,
  addAddress,
  deleteAddress,
} from '../../../src/modules/user/user.controller';
import { UserService } from '../../../src/modules/user/user.service';
import { updateUserRoleSchema } from '../../../src/modules/user/user.schema';

const createMockRes = () => {
  const res = {
    status: vi.fn(),
    send: vi.fn(),
    json: vi.fn(),
  };
  res.status.mockReturnValue(res);
  res.send.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
};

describe('UserController', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  describe('searchUsers, getStaffList, getUsersSummary', () => {
    it('searchUsers returns 400 when email query is missing', async () => {
      const req = { query: {} } as unknown as Request;
      const res = createMockRes();

      await searchUsers(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({ error: 'Email query is required' });
      expect(UserService.searchUsers).not.toHaveBeenCalled();
    });

    it('searchUsers returns matching users and handles errors with 500', async () => {
      vi.mocked(UserService.searchUsers).mockResolvedValueOnce([{ email: 'a@b.com' }] as never);
      const req = { query: { email: 'a@' } } as unknown as Request;
      const res = createMockRes();

      await searchUsers(req, res);
      expect(res.send).toHaveBeenCalledWith([{ email: 'a@b.com' }]);

      vi.mocked(UserService.searchUsers).mockRejectedValueOnce(new Error('DB error'));
      await searchUsers(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    it('getStaffList and getUsersSummary return service results and 500 on error', async () => {
      vi.mocked(UserService.getStaffList).mockResolvedValueOnce([{ email: 'admin@b.com' }] as never);
      const res1 = createMockRes();
      await getStaffList({} as Request, res1);
      expect(res1.send).toHaveBeenCalledWith([{ email: 'admin@b.com' }]);

      vi.mocked(UserService.getUsersSummary).mockResolvedValueOnce({ total: 5 } as never);
      const res2 = createMockRes();
      await getUsersSummary({} as Request, res2);
      expect(res2.send).toHaveBeenCalledWith({ success: true, total: 5 });

      vi.mocked(UserService.getUsersSummary).mockRejectedValueOnce(new Error('fail'));
      const res3 = createMockRes();
      await getUsersSummary({} as Request, res3);
      expect(res3.status).toHaveBeenCalledWith(500);
    });
  });

  describe('updateUserRole & updateUserProfile', () => {
    it('updateUserRoleSchema accepts valid roles and rejects invalid roles', () => {
      expect(updateUserRoleSchema.safeParse({ body: { role: 'rider' } }).success).toBe(true);
      expect(updateUserRoleSchema.safeParse({ body: { role: 'owner' } }).success).toBe(false);
    });

    it('updateUserRole rejects non-admin users with 403', async () => {
      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({
        email: 'user@b.com',
        role: 'user',
      } as never);
      const req = {
        params: { email: 'target@b.com' },
        user: { email: 'user@b.com' },
        body: { role: 'admin' },
      } as unknown as Request;
      const res = createMockRes();

      await updateUserRole(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(UserService.updateUserRole).not.toHaveBeenCalled();
    });

    it('updateUserRole allows authorized admin and returns modifiedCount', async () => {
      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({
        email: 'admin@b.com',
        role: 'admin',
      } as never);
      vi.mocked(UserService.updateUserRole).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      const req = {
        params: { email: 'u@b.com' },
        user: { email: 'admin@b.com' },
        body: { role: 'rider' },
      } as unknown as Request;
      const res = createMockRes();

      await updateUserRole(req, res);

      expect(UserService.updateUserRole).toHaveBeenCalledWith('u@b.com', 'rider');
      expect(res.send).toHaveBeenCalledWith({ success: true, modifiedCount: 1 });
    });

    it('updateUserProfile rejects cross-user updates with 403', async () => {
      const req = {
        params: { email: 'victim@b.com' },
        user: { email: 'attacker@b.com' },
        body: { name: 'Hacked' },
      } as unknown as Request;
      const res = createMockRes();

      await updateUserProfile(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Unauthorized' });
      expect(UserService.updateUserProfile).not.toHaveBeenCalled();
    });

    it('updateUserProfile sets isProfileComplete based on name, phone, and address', async () => {
      vi.mocked(UserService.updateUserProfile).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      const req = {
        params: { email: 'u@b.com' },
        user: { email: 'u@b.com' },
        body: { name: 'Shuvo', phone: '01712345678', address: 'Dhaka', photoURL: 'pic.png' },
      } as unknown as Request;
      const res = createMockRes();

      await updateUserProfile(req, res);

      expect(UserService.updateUserProfile).toHaveBeenCalledWith(
        'u@b.com',
        expect.objectContaining({ isProfileComplete: true }),
      );
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        modifiedCount: 1,
        isProfileComplete: true,
      });
    });
  });

  describe('registerUser & syncUser (onboarding)', () => {
    it('registerUser returns 400 if token email is missing', async () => {
      const req = { user: {}, body: {} } as unknown as Request;
      const res = createMockRes();

      await registerUser(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(UserService.createUserRecord).not.toHaveBeenCalled();
    });

    it('registerUser returns 200 existing:true when user already exists', async () => {
      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({ email: 'u@b.com' } as never);
      const req = { user: { email: 'u@b.com' }, body: {} } as unknown as Request;
      const res = createMockRes();

      await registerUser(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'User already exists',
        existing: true,
      });
      expect(UserService.createUserRecord).not.toHaveBeenCalled();
    });

    it('registerUser creates a new user with hardcoded role="user" and returns 201', async () => {
      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce(null);
      vi.mocked(UserService.createUserRecord).mockResolvedValueOnce({ _id: 'new-id-1' } as never);
      const req = {
        user: { email: 'new@b.com', name: 'Token Name', picture: 'token.png' },
        body: { role: 'admin' },
      } as unknown as Request;
      const res = createMockRes();

      await registerUser(req, res);

      expect(UserService.createUserRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'new@b.com',
          name: 'Token Name',
          photoURL: 'token.png',
          role: 'user',
          isProfileComplete: false,
        }),
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.send).toHaveBeenCalledWith({ success: true, insertedId: 'new-id-1' });
    });

    it('syncUser returns 401 when token email is missing', async () => {
      const req = { user: {}, body: {} } as unknown as Request;
      const res = createMockRes();

      await syncUser(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(UserService.syncUser).not.toHaveBeenCalled();
    });

    it('syncUser upserts with role="user" on insert and returns synced user', async () => {
      vi.mocked(UserService.syncUser).mockResolvedValueOnce(undefined);
      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({
        email: 'sync@b.com',
        role: 'user',
      } as never);
      const req = {
        user: { email: 'sync@b.com', name: 'Sync User', picture: 'p.png' },
        body: {},
      } as unknown as Request;
      const res = createMockRes();

      await syncUser(req, res);

      expect(UserService.syncUser).toHaveBeenCalledWith(
        'sync@b.com',
        expect.objectContaining({
          $setOnInsert: expect.objectContaining({ email: 'sync@b.com', role: 'user' }),
          $set: expect.objectContaining({ name: 'Sync User', photoURL: 'p.png' }),
        }),
      );
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        user: { email: 'sync@b.com', role: 'user' },
      });
    });
  });

  describe('getUserStats & getUserByEmail', () => {
    it('getUserStats allows owner and admin, and rejects non-owner with 403', async () => {
      vi.mocked(UserService.getUserStats).mockResolvedValueOnce({
        totalBooked: 2,
        unpaidCount: 1,
        totalSpent: 100,
      });
      const resOwner = createMockRes();
      await getUserStats(
        { params: { email: 'u@b.com' }, user: { email: 'u@b.com' } } as unknown as Request,
        resOwner,
      );
      expect(resOwner.send).toHaveBeenCalledWith({ totalBooked: 2, unpaidCount: 1, totalSpent: 100 });

      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({
        email: 'other@b.com',
        role: 'user',
      } as never);
      const resNonOwner = createMockRes();
      await getUserStats(
        { params: { email: 'u@b.com' }, user: { email: 'other@b.com' } } as unknown as Request,
        resNonOwner,
      );
      expect(resNonOwner.status).toHaveBeenCalledWith(403);
      expect(UserService.getUserStats).toHaveBeenCalledTimes(1);

      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({
        email: 'admin@b.com',
        role: 'admin',
      } as never);
      vi.mocked(UserService.getUserStats).mockResolvedValueOnce({
        totalBooked: 2,
        unpaidCount: 1,
        totalSpent: 100,
      });
      const resAdmin = createMockRes();
      await getUserStats(
        { params: { email: 'u@b.com' }, user: { email: 'admin@b.com' } } as unknown as Request,
        resAdmin,
      );
      expect(resAdmin.send).toHaveBeenCalledWith({ totalBooked: 2, unpaidCount: 1, totalSpent: 100 });
    });

    it('getUserByEmail enforces privacy, strips password, and returns 404 when missing', async () => {
      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({
        email: 'other@b.com',
        role: 'user',
      } as never);
      const resForbidden = createMockRes();
      await getUserByEmail(
        { params: { email: 'u@b.com' }, user: { email: 'other@b.com' } } as unknown as Request,
        resForbidden,
      );
      expect(resForbidden.status).toHaveBeenCalledWith(403);

      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce(null);
      const res404 = createMockRes();
      await getUserByEmail(
        { params: { email: 'missing@b.com' }, user: { email: 'missing@b.com' } } as unknown as Request,
        res404,
      );
      expect(res404.status).toHaveBeenCalledWith(404);

      vi.mocked(UserService.getUserByEmail).mockResolvedValueOnce({
        email: 'u@b.com',
        name: 'Shuvo',
        password: '$2a$10$secretHashShouldNotLeak',
      } as never);
      const resOwner = createMockRes();
      await getUserByEmail(
        { params: { email: 'u@b.com' }, user: { email: 'u@b.com' } } as unknown as Request,
        resOwner,
      );
      expect(resOwner.send).toHaveBeenCalledWith({ email: 'u@b.com', name: 'Shuvo' });
    });
  });

  describe('Avatars & Addresses', () => {
    it('getRandomAvatar and getAllAvatars return JSON', async () => {
      vi.mocked(UserService.getRandomAvatar).mockResolvedValueOnce({ url: 'r.png' });
      vi.mocked(UserService.getAllAvatars).mockResolvedValueOnce([{ url: 'a.png' }] as never);

      const res1 = createMockRes();
      await getRandomAvatar({} as Request, res1);
      expect(res1.json).toHaveBeenCalledWith({ url: 'r.png' });

      const res2 = createMockRes();
      await getAllAvatars({} as Request, res2);
      expect(res2.json).toHaveBeenCalledWith([{ url: 'a.png' }]);
    });

    it('addAvatar validates url and returns 201 on success', async () => {
      const resBad = createMockRes();
      await addAvatar({ body: {} } as Request, resBad);
      expect(resBad.status).toHaveBeenCalledWith(400);
      expect(UserService.addAvatar).not.toHaveBeenCalled();

      vi.mocked(UserService.addAvatar).mockResolvedValueOnce({ _id: 'av-1' } as never);
      const resOk = createMockRes();
      await addAvatar({ body: { url: 'https://cdn.test/av.png' } } as Request, resOk);
      expect(resOk.status).toHaveBeenCalledWith(201);
      expect(resOk.json).toHaveBeenCalledWith(
        expect.objectContaining({ _id: 'av-1', name: 'Default Avatar', category: 'General' }),
      );
    });

    it('magicGenerateAvatars generates requested count and returns 201', async () => {
      vi.mocked(UserService.magicGenerateAvatars).mockResolvedValueOnce([{}, {}, {}] as never);
      const res = createMockRes();

      await magicGenerateAvatars({ body: { style: 'avataaars', count: 3 } } as Request, res);

      expect(UserService.magicGenerateAvatars).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ name: 'Magic avataaars 1' })]),
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ count: 3 });
    });

    it('deleteAvatar returns 404 when deletedCount=0 and 200 when deleted', async () => {
      vi.mocked(UserService.deleteAvatar).mockResolvedValueOnce({ deletedCount: 0 } as never);
      const res404 = createMockRes();
      await deleteAvatar({ params: { id: 'av-1' } } as unknown as Request, res404);
      expect(res404.status).toHaveBeenCalledWith(404);

      vi.mocked(UserService.deleteAvatar).mockResolvedValueOnce({ deletedCount: 1 } as never);
      const res200 = createMockRes();
      await deleteAvatar({ params: { id: 'av-1' } } as unknown as Request, res200);
      expect(res200.json).toHaveBeenCalledWith({ message: 'Avatar deleted successfully' });
    });

    it('getMyAddresses, addAddress, and deleteAddress delegate with req.user.email', async () => {
      vi.mocked(UserService.getAddresses).mockResolvedValueOnce([{ label: 'Home' }] as never);
      const resGet = createMockRes();
      await getMyAddresses({ user: { email: 'u@b.com' } } as unknown as Request, resGet);
      expect(resGet.send).toHaveBeenCalledWith({ success: true, data: [{ label: 'Home' }] });

      vi.mocked(UserService.addAddress).mockResolvedValueOnce({ _id: 'addr-1' } as never);
      const resAdd = createMockRes();
      await addAddress(
        {
          user: { email: 'u@b.com' },
          body: { label: 'Home', fullName: 'Shuvo', phone: '0171', address: 'Dhaka', district: 'Dhaka', region: 'Dhaka', isDefault: true },
        } as unknown as Request,
        resAdd,
      );
      expect(resAdd.status).toHaveBeenCalledWith(201);
      expect(resAdd.send).toHaveBeenCalledWith({ success: true, id: 'addr-1' });

      vi.mocked(UserService.deleteAddress).mockResolvedValueOnce({ deletedCount: 1 } as never);
      const resDel = createMockRes();
      await deleteAddress(
        { params: { id: 'addr-1' }, user: { email: 'u@b.com' } } as unknown as Request,
        resDel,
      );
      expect(UserService.deleteAddress).toHaveBeenCalledWith('addr-1', 'u@b.com');
      expect(resDel.send).toHaveBeenCalledWith({ success: true, message: 'Address deleted' });

      vi.mocked(UserService.deleteAddress).mockResolvedValueOnce({ deletedCount: 0 } as never);
      const resDel404 = createMockRes();
      await deleteAddress(
        { params: { id: 'nonexistent-or-other' }, user: { email: 'u@b.com' } } as unknown as Request,
        resDel404,
      );
      expect(resDel404.status).toHaveBeenCalledWith(404);
      expect(resDel404.send).toHaveBeenCalledWith({ success: false, message: 'Address not found' });
    });
  });
});
