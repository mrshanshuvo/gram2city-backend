import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockAxiosPost,
  mockUploadToCloudinary,
  mockGetUserByEmail,
  mockDeleteUser,
  mockCreateUser,
} = vi.hoisted(() => ({
  mockAxiosPost: vi.fn(),
  mockUploadToCloudinary: vi.fn(),
  mockGetUserByEmail: vi.fn(),
  mockDeleteUser: vi.fn(),
  mockCreateUser: vi.fn(),
}));

vi.mock('axios', () => ({
  default: {
    post: mockAxiosPost,
  },
}));

vi.mock('../../../src/utils/upload', () => ({
  uploadToCloudinary: mockUploadToCloudinary,
}));

vi.mock('firebase-admin', () => ({
  default: {
    auth: () => ({
      getUserByEmail: mockGetUserByEmail,
      deleteUser: mockDeleteUser,
      createUser: mockCreateUser,
    }),
  },
}));

vi.mock('../../../src/db/models', () => ({
  UserModel: {
    create: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
  },
}));

import { AuthService } from '../../../src/modules/auth/auth.service';
import { UserModel } from '../../../src/db/models';
import type { User } from '../../../src/types/types';

describe('AuthService', () => {
  const apiKey = process.env.FB_WEB_API_KEY;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('uploadProfileImage', () => {
    it('uploads profile image to the gram2city/avatars Cloudinary folder', async () => {
      const mockFile = {
        originalname: 'avatar.png',
        mimetype: 'image/png',
        buffer: Buffer.from('img-bytes'),
      } as Express.Multer.File;
      mockUploadToCloudinary.mockResolvedValueOnce('https://cdn.example.com/avatar.png');

      const url = await AuthService.uploadProfileImage(mockFile);

      expect(mockUploadToCloudinary).toHaveBeenCalledWith(mockFile, 'gram2city/avatars');
      expect(url).toBe('https://cdn.example.com/avatar.png');
    });

    it('propagates Cloudinary upload errors', async () => {
      const mockFile = { buffer: Buffer.from('x') } as Express.Multer.File;
      mockUploadToCloudinary.mockRejectedValueOnce(new Error('Cloudinary upload failed'));

      await expect(AuthService.uploadProfileImage(mockFile)).rejects.toThrow(
        'Cloudinary upload failed',
      );
    });
  });

  describe('registerFirebaseUser', () => {
    it('calls Firebase signUp endpoint and returns idToken and expiresIn', async () => {
      mockAxiosPost.mockResolvedValueOnce({
        data: { idToken: 'fb-signup-token', expiresIn: '3600' },
      });

      const res = await AuthService.registerFirebaseUser('new@gram2city.com', 'password123');

      expect(mockAxiosPost).toHaveBeenCalledWith(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${apiKey}`,
        { email: 'new@gram2city.com', password: 'password123', returnSecureToken: true },
      );
      expect(res).toEqual({ idToken: 'fb-signup-token', expiresIn: '3600' });
    });

    it('propagates Firebase signUp errors (e.g. EMAIL_EXISTS)', async () => {
      mockAxiosPost.mockRejectedValueOnce(new Error('EMAIL_EXISTS'));

      await expect(
        AuthService.registerFirebaseUser('dup@gram2city.com', 'password123'),
      ).rejects.toThrow('EMAIL_EXISTS');
    });
  });

  describe('loginFirebaseUser', () => {
    it('calls Firebase signInWithPassword endpoint and returns idToken and expiresIn', async () => {
      mockAxiosPost.mockResolvedValueOnce({
        data: { idToken: 'fb-login-token', expiresIn: '3600' },
      });

      const res = await AuthService.loginFirebaseUser('user@gram2city.com', 'secret123');

      expect(mockAxiosPost).toHaveBeenCalledWith(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`,
        { email: 'user@gram2city.com', password: 'secret123', returnSecureToken: true },
      );
      expect(res).toEqual({ idToken: 'fb-login-token', expiresIn: '3600' });
    });

    it('propagates invalid credential errors from Firebase', async () => {
      mockAxiosPost.mockRejectedValueOnce(new Error('INVALID_LOGIN_CREDENTIALS'));

      await expect(
        AuthService.loginFirebaseUser('user@gram2city.com', 'wrong'),
      ).rejects.toThrow('INVALID_LOGIN_CREDENTIALS');
    });
  });

  describe('createUserRecord', () => {
    it('persists a new user record via UserModel.create', async () => {
      const user: User = {
        email: 'user@gram2city.com',
        name: 'Test User',
        role: 'user',
        created_at: '2026-01-01T00:00:00.000Z',
      };
      vi.mocked(UserModel.create).mockResolvedValueOnce(user as never);

      await AuthService.createUserRecord(user);

      expect(UserModel.create).toHaveBeenCalledWith(user);
    });

    it('propagates duplicate-key or database write errors', async () => {
      const user: User = { email: 'dup@gram2city.com', name: 'Dup' };
      vi.mocked(UserModel.create).mockRejectedValueOnce(new Error('E11000 duplicate key error'));

      await expect(AuthService.createUserRecord(user)).rejects.toThrow(
        'E11000 duplicate key error',
      );
    });
  });

  describe('getUserRecordByEmail', () => {
    it('returns the lean user document when found', async () => {
      const user = { email: 'user@gram2city.com', role: 'user' };
      const lean = vi.fn().mockResolvedValueOnce(user);
      vi.mocked(UserModel.findOne).mockReturnValueOnce({ lean } as never);

      const result = await AuthService.getUserRecordByEmail('user@gram2city.com');

      expect(UserModel.findOne).toHaveBeenCalledWith({ email: 'user@gram2city.com' });
      expect(lean).toHaveBeenCalledTimes(1);
      expect(result).toEqual(user);
    });

    it('returns null when user record does not exist', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(UserModel.findOne).mockReturnValueOnce({ lean } as never);

      const result = await AuthService.getUserRecordByEmail('missing@gram2city.com');

      expect(result).toBeNull();
    });

    it('propagates database read errors', async () => {
      const lean = vi.fn().mockRejectedValueOnce(new Error('Mongo read failure'));
      vi.mocked(UserModel.findOne).mockReturnValueOnce({ lean } as never);

      await expect(AuthService.getUserRecordByEmail('user@gram2city.com')).rejects.toThrow(
        'Mongo read failure',
      );
    });
  });

  describe('getFirebaseUserByEmail', () => {
    it('fetches Firebase user record via admin.auth().getUserByEmail', async () => {
      const fbUser = { uid: 'uid-1', email: 'user@gram2city.com' };
      mockGetUserByEmail.mockResolvedValueOnce(fbUser);

      const result = await AuthService.getFirebaseUserByEmail('user@gram2city.com');

      expect(mockGetUserByEmail).toHaveBeenCalledWith('user@gram2city.com');
      expect(result).toEqual(fbUser);
    });

    it('propagates Firebase user-not-found errors', async () => {
      mockGetUserByEmail.mockRejectedValueOnce(new Error('auth/user-not-found'));

      await expect(AuthService.getFirebaseUserByEmail('missing@gram2city.com')).rejects.toThrow(
        'auth/user-not-found',
      );
    });
  });

  describe('updateLastLogin', () => {
    it('updates last_login timestamp for the user and returns an ISO timestamp', async () => {
      vi.mocked(UserModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);

      const timestamp = await AuthService.updateLastLogin('user@gram2city.com');

      expect(UserModel.updateOne).toHaveBeenCalledWith(
        { email: 'user@gram2city.com' },
        { $set: { last_login: timestamp } },
      );
      expect(() => new Date(timestamp).toISOString()).not.toThrow();
      expect(new Date(timestamp).toISOString()).toBe(timestamp);
    });

    it('propagates database update errors', async () => {
      vi.mocked(UserModel.updateOne).mockRejectedValueOnce(new Error('Write failed'));

      await expect(AuthService.updateLastLogin('user@gram2city.com')).rejects.toThrow(
        'Write failed',
      );
    });
  });

  describe('sendFirebaseVerification', () => {
    it('posts VERIFY_EMAIL oobCode request with idToken', async () => {
      mockAxiosPost.mockResolvedValueOnce({ data: {} });

      await AuthService.sendFirebaseVerification('id-token-123');

      expect(mockAxiosPost).toHaveBeenCalledWith(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${apiKey}`,
        { requestType: 'VERIFY_EMAIL', idToken: 'id-token-123' },
      );
    });

    it('propagates verification email request failures', async () => {
      mockAxiosPost.mockRejectedValueOnce(new Error('INVALID_ID_TOKEN'));

      await expect(AuthService.sendFirebaseVerification('bad-token')).rejects.toThrow(
        'INVALID_ID_TOKEN',
      );
    });
  });

  describe('deleteFirebaseUser', () => {
    it('deletes Firebase user by uid', async () => {
      mockDeleteUser.mockResolvedValueOnce(undefined);

      await AuthService.deleteFirebaseUser('uid-123');

      expect(mockDeleteUser).toHaveBeenCalledWith('uid-123');
    });

    it('propagates Firebase Admin deletion errors', async () => {
      mockDeleteUser.mockRejectedValueOnce(new Error('auth/user-not-found'));

      await expect(AuthService.deleteFirebaseUser('missing-uid')).rejects.toThrow(
        'auth/user-not-found',
      );
    });
  });

  describe('deleteUserRecord', () => {
    it('deletes user document by email via UserModel.deleteOne', async () => {
      vi.mocked(UserModel.deleteOne).mockResolvedValueOnce({ deletedCount: 1 } as never);

      await AuthService.deleteUserRecord('user@gram2city.com');

      expect(UserModel.deleteOne).toHaveBeenCalledWith({ email: 'user@gram2city.com' });
    });

    it('propagates database deletion errors', async () => {
      vi.mocked(UserModel.deleteOne).mockRejectedValueOnce(new Error('Delete failed'));

      await expect(AuthService.deleteUserRecord('user@gram2city.com')).rejects.toThrow(
        'Delete failed',
      );
    });
  });

  describe('sendFirebasePasswordReset', () => {
    it('posts PASSWORD_RESET oobCode request with email', async () => {
      mockAxiosPost.mockResolvedValueOnce({ data: {} });

      await AuthService.sendFirebasePasswordReset('user@gram2city.com');

      expect(mockAxiosPost).toHaveBeenCalledWith(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${apiKey}`,
        { requestType: 'PASSWORD_RESET', email: 'user@gram2city.com' },
      );
    });

    it('propagates password reset errors', async () => {
      mockAxiosPost.mockRejectedValueOnce(new Error('EMAIL_NOT_FOUND'));

      await expect(
        AuthService.sendFirebasePasswordReset('missing@gram2city.com'),
      ).rejects.toThrow('EMAIL_NOT_FOUND');
    });
  });

  describe('createFirebaseUserAdmin', () => {
    it('creates a Firebase user via admin.auth().createUser', async () => {
      const created = { uid: 'uid-new', email: 'staff@gram2city.com', displayName: 'Staff' };
      mockCreateUser.mockResolvedValueOnce(created);

      const result = await AuthService.createFirebaseUserAdmin(
        'staff@gram2city.com',
        'secret123',
        'Staff',
      );

      expect(mockCreateUser).toHaveBeenCalledWith({
        email: 'staff@gram2city.com',
        password: 'secret123',
        displayName: 'Staff',
      });
      expect(result).toEqual(created);
    });

    it('propagates Firebase Admin createUser errors', async () => {
      mockCreateUser.mockRejectedValueOnce(new Error('auth/email-already-exists'));

      await expect(
        AuthService.createFirebaseUserAdmin('dup@gram2city.com', 'secret123', 'Dup'),
      ).rejects.toThrow('auth/email-already-exists');
    });
  });

  describe('hashPassword & comparePassword', () => {
    it('hashes a password and verifies matching vs non-matching passwords', async () => {
      const hash = await AuthService.hashPassword('MySecretPass!1');

      expect(hash).not.toBe('MySecretPass!1');
      expect(hash.startsWith('$2')).toBe(true);

      await expect(AuthService.comparePassword('MySecretPass!1', hash)).resolves.toBe(true);
      await expect(AuthService.comparePassword('WrongPassword', hash)).resolves.toBe(false);
    });
  });
});
