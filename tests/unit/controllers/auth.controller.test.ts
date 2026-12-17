import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

vi.mock('../../../src/modules/auth/auth.service', () => ({
  AuthService: {
    getUserRecordByEmail: vi.fn(),
    uploadProfileImage: vi.fn(),
    hashPassword: vi.fn(),
    createUserRecord: vi.fn(),
    loginFirebaseUser: vi.fn(),
    comparePassword: vi.fn(),
    updateLastLogin: vi.fn(),
    sendFirebaseVerification: vi.fn(),
    getFirebaseUserByEmail: vi.fn(),
    deleteFirebaseUser: vi.fn(),
    deleteUserRecord: vi.fn(),
    sendFirebasePasswordReset: vi.fn(),
    createFirebaseUserAdmin: vi.fn(),
  },
}));

vi.mock('../../../src/utils/jwt', () => ({
  generateJWT: vi.fn(() => 'mocked-jwt-token'),
}));

import {
  register,
  login,
  getMe,
  sendVerification,
  deleteMe,
  resetPassword,
  adminCreateUser,
} from '../../../src/modules/auth/auth.controller';
import { AuthService } from '../../../src/modules/auth/auth.service';
import { generateJWT } from '../../../src/utils/jwt';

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

describe('AuthController', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(generateJWT).mockReturnValue('mocked-jwt-token');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  describe('register', () => {
    it('registers a new user with uploaded image and returns 201 with token', async () => {
      const mockFile = { originalname: 'pic.png', buffer: Buffer.from('img') } as Express.Multer.File;
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce(null);
      vi.mocked(AuthService.uploadProfileImage).mockResolvedValueOnce('https://cdn.test/pic.png');
      vi.mocked(AuthService.hashPassword).mockResolvedValueOnce('$2a$10$hashed');
      vi.mocked(AuthService.createUserRecord).mockResolvedValueOnce(undefined);

      const req = {
        body: { email: 'new@gram2city.com', password: 'password123', name: 'Shuvo' },
        file: mockFile,
      } as unknown as Request;
      const res = createMockRes();

      await register(req, res);

      expect(AuthService.getUserRecordByEmail).toHaveBeenCalledWith('new@gram2city.com');
      expect(AuthService.uploadProfileImage).toHaveBeenCalledWith(mockFile);
      expect(AuthService.hashPassword).toHaveBeenCalledWith('password123');
      expect(AuthService.createUserRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'new@gram2city.com',
          password: '$2a$10$hashed',
          name: 'Shuvo',
          photoURL: 'https://cdn.test/pic.png',
          role: 'user',
        }),
      );
      expect(generateJWT).toHaveBeenCalledWith({ email: 'new@gram2city.com', role: 'user' });
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Registration successful! Welcome to Gram2City.',
        token: 'mocked-jwt-token',
        role: 'user',
        user: {
          email: 'new@gram2city.com',
          name: 'Shuvo',
          photoURL: 'https://cdn.test/pic.png',
          role: 'user',
        },
      });
    });

    it('falls back to DiceBear avatar when no file is provided or image upload fails', async () => {
      const mockFile = { originalname: 'pic.png', buffer: Buffer.from('img') } as Express.Multer.File;
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce(null);
      vi.mocked(AuthService.uploadProfileImage).mockRejectedValueOnce(new Error('Upload failed'));
      vi.mocked(AuthService.hashPassword).mockResolvedValueOnce('$2a$10$hashed');
      vi.mocked(AuthService.createUserRecord).mockResolvedValueOnce(undefined);

      const req = {
        body: { email: 'fallback@gram2city.com', password: 'password123', name: 'User' },
        file: mockFile,
      } as unknown as Request;
      const res = createMockRes();

      await register(req, res);

      const expectedAvatar = 'https://api.dicebear.com/7.x/lorelei/svg?seed=fallback@gram2city.com';
      expect(AuthService.createUserRecord).toHaveBeenCalledWith(
        expect.objectContaining({ photoURL: expectedAvatar }),
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          user: expect.objectContaining({ photoURL: expectedAvatar }),
        }),
      );
    });

    it('returns 400 and skips hashing/creation when email is already registered', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'dup@gram2city.com',
      } as never);

      const req = {
        body: { email: 'dup@gram2city.com', password: 'password123', name: 'Dup' },
      } as unknown as Request;
      const res = createMockRes();

      await register(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'This email is already registered.',
      });
      expect(AuthService.hashPassword).not.toHaveBeenCalled();
      expect(AuthService.createUserRecord).not.toHaveBeenCalled();
    });

    it('returns 500 when an unexpected error occurs during registration', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce(null);
      vi.mocked(AuthService.hashPassword).mockResolvedValueOnce('hash');
      vi.mocked(AuthService.createUserRecord).mockRejectedValueOnce(new Error('DB write failed'));

      const req = {
        body: { email: 'err@gram2city.com', password: 'password123', name: 'Err' },
      } as unknown as Request;
      const res = createMockRes();

      await register(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'An unexpected error occurred during registration.',
      });
    });
  });

  describe('login', () => {
    it('authenticates local user with valid password, updates last_login, and returns JWT', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'user@gram2city.com',
        password: '$2a$10$hashedpassword',
        name: 'Shuvo',
        photoURL: 'https://cdn.test/a.png',
        role: 'rider',
      } as never);
      vi.mocked(AuthService.comparePassword).mockResolvedValueOnce(true);
      vi.mocked(AuthService.updateLastLogin).mockResolvedValueOnce('2026-12-03T00:00:00.000Z');

      const req = {
        body: { email: 'user@gram2city.com', password: 'secret' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(AuthService.comparePassword).toHaveBeenCalledWith('secret', '$2a$10$hashedpassword');
      expect(generateJWT).toHaveBeenCalledWith({ email: 'user@gram2city.com', role: 'rider' });
      expect(AuthService.updateLastLogin).toHaveBeenCalledWith('user@gram2city.com');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Login successful',
        token: 'mocked-jwt-token',
        role: 'rider',
        lastLogin: '2026-12-03T00:00:00.000Z',
        user: {
          email: 'user@gram2city.com',
          name: 'Shuvo',
          photoURL: 'https://cdn.test/a.png',
          role: 'rider',
        },
      });
    });

    it('returns 401 and skips token generation when password does not match', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'user@gram2city.com',
        password: '$2a$10$hashedpassword',
        role: 'user',
      } as never);
      vi.mocked(AuthService.comparePassword).mockResolvedValueOnce(false);

      const req = {
        body: { email: 'user@gram2city.com', password: 'wrong' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Invalid email or password.',
      });
      expect(generateJWT).not.toHaveBeenCalled();
      expect(AuthService.updateLastLogin).not.toHaveBeenCalled();
    });

    it('falls back to Firebase login when local user record is missing', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce(null);
      vi.mocked(AuthService.loginFirebaseUser).mockResolvedValueOnce({
        idToken: 'fb-id-token',
        expiresIn: '3600',
      });

      const req = {
        body: { email: 'fb@gram2city.com', password: 'secret' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(AuthService.loginFirebaseUser).toHaveBeenCalledWith('fb@gram2city.com', 'secret');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Login successful',
        token: 'fb-id-token',
        role: 'user',
        expiresIn: '3600',
      });
    });

    it('returns 401 when email or password is missing without calling services', async () => {
      const req = { body: { email: 'user@gram2city.com', password: '' } } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Invalid email or password.',
      });
      expect(AuthService.getUserRecordByEmail).not.toHaveBeenCalled();
      expect(generateJWT).not.toHaveBeenCalled();
      expect(AuthService.updateLastLogin).not.toHaveBeenCalled();
    });

    it('returns 401 when local user is missing and Firebase fallback login fails', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce(null);
      vi.mocked(AuthService.loginFirebaseUser).mockRejectedValueOnce(new Error('INVALID_PASSWORD'));

      const req = {
        body: { email: 'missing@gram2city.com', password: 'bad' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Invalid email or password.',
      });
      expect(generateJWT).not.toHaveBeenCalled();
      expect(AuthService.updateLastLogin).not.toHaveBeenCalled();
    });

    it('authenticates user without local password via Firebase before issuing JWT', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'oauth@gram2city.com',
        name: 'OAuth User',
      } as never);
      vi.mocked(AuthService.loginFirebaseUser).mockResolvedValueOnce({
        idToken: 'fb-token',
        expiresIn: '3600',
      });
      vi.mocked(AuthService.updateLastLogin).mockResolvedValueOnce('2026-12-03T00:00:00.000Z');

      const req = {
        body: { email: 'oauth@gram2city.com', password: 'firebase-password' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(AuthService.comparePassword).not.toHaveBeenCalled();
      expect(AuthService.loginFirebaseUser).toHaveBeenCalledWith(
        'oauth@gram2city.com',
        'firebase-password',
      );
      expect(generateJWT).toHaveBeenCalledWith({ email: 'oauth@gram2city.com', role: 'user' });
      expect(AuthService.updateLastLogin).toHaveBeenCalledWith('oauth@gram2city.com');
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, role: 'user', token: 'mocked-jwt-token' }),
      );
    });

    it('returns 401 and never issues JWT or updates lastLogin when passwordless user fails Firebase auth', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'oauth@gram2city.com',
        name: 'OAuth User',
        role: 'admin',
      } as never);
      vi.mocked(AuthService.loginFirebaseUser).mockRejectedValueOnce(
        new Error('INVALID_LOGIN_CREDENTIALS'),
      );

      const req = {
        body: { email: 'oauth@gram2city.com', password: 'wrong-password' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(AuthService.loginFirebaseUser).toHaveBeenCalledWith(
        'oauth@gram2city.com',
        'wrong-password',
      );
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Invalid email or password.',
      });
      expect(generateJWT).not.toHaveBeenCalled();
      expect(AuthService.updateLastLogin).not.toHaveBeenCalled();
    });

    it('rejects suspended account login with 403 and skips password/token/lastLogin', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'suspended@gram2city.com',
        password: '$2a$10$hashedpassword',
        role: 'user',
        status: 'suspended',
      } as never);

      const req = {
        body: { email: 'suspended@gram2city.com', password: 'secret' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Your account has been suspended. Please contact support.',
      });
      expect(AuthService.comparePassword).not.toHaveBeenCalled();
      expect(AuthService.loginFirebaseUser).not.toHaveBeenCalled();
      expect(generateJWT).not.toHaveBeenCalled();
      expect(AuthService.updateLastLogin).not.toHaveBeenCalled();
    });

    it('returns 500 when an unexpected database error occurs in login', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockRejectedValueOnce(new Error('DB down'));

      const req = {
        body: { email: 'user@gram2city.com', password: 'secret' },
      } as unknown as Request;
      const res = createMockRes();

      await login(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Login failed.' });
      expect(generateJWT).not.toHaveBeenCalled();
      expect(AuthService.updateLastLogin).not.toHaveBeenCalled();
    });
  });

  describe('getMe', () => {
    it('returns 401 when req.user.email is missing', async () => {
      const req = { user: {} } as unknown as Request;
      const res = createMockRes();

      await getMe(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Unauthorized' });
      expect(AuthService.getUserRecordByEmail).not.toHaveBeenCalled();
    });

    it('returns 404 when user is not found in database', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce(null);
      const req = { user: { email: 'missing@gram2city.com' } } as unknown as Request;
      const res = createMockRes();

      await getMe(req, res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'User not found' });
    });

    it('returns user profile merged with emailVerified flag', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'user@gram2city.com',
        name: 'Shuvo',
        role: 'user',
      } as never);
      const req = {
        user: { email: 'user@gram2city.com', email_verified: true },
      } as unknown as Request;
      const res = createMockRes();

      await getMe(req, res);

      expect(res.send).toHaveBeenCalledWith({
        success: true,
        user: {
          email: 'user@gram2city.com',
          name: 'Shuvo',
          role: 'user',
          emailVerified: true,
        },
      });
    });

    it('returns user profile with emailVerified defaulting to false when email_verified is missing', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockResolvedValueOnce({
        email: 'user@gram2city.com',
        name: 'Shuvo',
        role: 'user',
      } as never);
      const req = {
        user: { email: 'user@gram2city.com' },
      } as unknown as Request;
      const res = createMockRes();

      await getMe(req, res);

      expect(res.send).toHaveBeenCalledWith({
        success: true,
        user: {
          email: 'user@gram2city.com',
          name: 'Shuvo',
          role: 'user',
          emailVerified: false,
        },
      });
    });

    it('returns 500 when getUserRecordByEmail throws', async () => {
      vi.mocked(AuthService.getUserRecordByEmail).mockRejectedValueOnce(new Error('DB error'));
      const req = { user: { email: 'user@gram2city.com' } } as unknown as Request;
      const res = createMockRes();

      await getMe(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Server error' });
    });
  });

  describe('sendVerification', () => {
    it('returns 400 when authorization token is missing', async () => {
      const req = { headers: {} } as unknown as Request;
      const res = createMockRes();

      await sendVerification(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Token is required.' });
      expect(AuthService.sendFirebaseVerification).not.toHaveBeenCalled();
    });

    it('strips Bearer prefix, sends verification email, and returns success', async () => {
      vi.mocked(AuthService.sendFirebaseVerification).mockResolvedValueOnce(undefined);
      const req = { headers: { authorization: 'Bearer fb-token-123' } } as unknown as Request;
      const res = createMockRes();

      await sendVerification(req, res);

      expect(AuthService.sendFirebaseVerification).toHaveBeenCalledWith('fb-token-123');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Verification email sent. Please check your inbox.',
      });
    });

    it('returns 400 with Firebase error message or fallback when sendFirebaseVerification fails', async () => {
      vi.mocked(AuthService.sendFirebaseVerification).mockRejectedValueOnce({
        response: { data: { error: { message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } } },
      });
      const req = { headers: { authorization: 'Bearer fb-token-123' } } as unknown as Request;
      const res = createMockRes();

      await sendVerification(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'TOO_MANY_ATTEMPTS_TRY_LATER',
      });
    });

    it('returns fallback error message when sendFirebaseVerification rejects without response payload', async () => {
      vi.mocked(AuthService.sendFirebaseVerification).mockRejectedValueOnce(
        new Error('Network timeout'),
      );
      const req = { headers: { authorization: 'Bearer fb-token-123' } } as unknown as Request;
      const res = createMockRes();

      await sendVerification(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Failed to send verification email.',
      });
    });
  });

  describe('deleteMe', () => {
    it('returns 401 when email is missing on req.user', async () => {
      const req = { user: { uid: 'uid-1' } } as unknown as Request;
      const res = createMockRes();

      await deleteMe(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Unauthorized' });
      expect(AuthService.deleteFirebaseUser).not.toHaveBeenCalled();
      expect(AuthService.deleteUserRecord).not.toHaveBeenCalled();
    });

    it('deletes Firebase user by token uid and MongoDB record for Firebase-token users', async () => {
      vi.mocked(AuthService.deleteFirebaseUser).mockResolvedValueOnce(undefined);
      vi.mocked(AuthService.deleteUserRecord).mockResolvedValueOnce(undefined);
      const req = {
        user: { uid: 'uid-1', email: 'user@gram2city.com' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMe(req, res);

      expect(AuthService.getFirebaseUserByEmail).not.toHaveBeenCalled();
      expect(AuthService.deleteFirebaseUser).toHaveBeenCalledWith('uid-1');
      expect(AuthService.deleteUserRecord).toHaveBeenCalledWith('user@gram2city.com');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Account deleted successfully.',
      });
    });

    it('resolves Firebase UID by verified email for backend-JWT users before deleting', async () => {
      vi.mocked(AuthService.getFirebaseUserByEmail).mockResolvedValueOnce({
        uid: 'resolved-fb-uid',
      } as never);
      vi.mocked(AuthService.deleteFirebaseUser).mockResolvedValueOnce(undefined);
      vi.mocked(AuthService.deleteUserRecord).mockResolvedValueOnce(undefined);

      const req = {
        user: { email: 'jwt-user@gram2city.com', role: 'user' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMe(req, res);

      expect(AuthService.getFirebaseUserByEmail).toHaveBeenCalledWith('jwt-user@gram2city.com');
      expect(AuthService.deleteFirebaseUser).toHaveBeenCalledWith('resolved-fb-uid');
      expect(AuthService.deleteUserRecord).toHaveBeenCalledWith('jwt-user@gram2city.com');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Account deleted successfully.',
      });
    });

    it('deletes MongoDB record for backend-JWT user with no Firebase account', async () => {
      vi.mocked(AuthService.getFirebaseUserByEmail).mockRejectedValueOnce({
        code: 'auth/user-not-found',
      });
      vi.mocked(AuthService.deleteUserRecord).mockResolvedValueOnce(undefined);

      const req = {
        user: { email: 'local-only@gram2city.com', role: 'user' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMe(req, res);

      expect(AuthService.deleteFirebaseUser).not.toHaveBeenCalled();
      expect(AuthService.deleteUserRecord).toHaveBeenCalledWith('local-only@gram2city.com');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Account deleted successfully.',
      });
    });

    it('returns 500 and skips MongoDB deletion when getFirebaseUserByEmail fails with unexpected error', async () => {
      vi.mocked(AuthService.getFirebaseUserByEmail).mockRejectedValueOnce({
        code: 'auth/internal-error',
        message: 'Firebase unavailable',
      });

      const req = {
        user: { email: 'jwt-user@gram2city.com', role: 'user' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMe(req, res);

      expect(AuthService.deleteFirebaseUser).not.toHaveBeenCalled();
      expect(AuthService.deleteUserRecord).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Failed to delete account.',
      });
    });

    it('returns 500 and skips MongoDB deletion if deleteFirebaseUser fails', async () => {
      vi.mocked(AuthService.deleteFirebaseUser).mockRejectedValueOnce(new Error('FB error'));
      const req = {
        user: { uid: 'uid-1', email: 'user@gram2city.com' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMe(req, res);

      expect(AuthService.deleteUserRecord).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Failed to delete account.',
      });
    });
  });

  describe('resetPassword', () => {
    it('returns 400 when email is missing', async () => {
      const req = { body: {} } as unknown as Request;
      const res = createMockRes();

      await resetPassword(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Email is required.' });
      expect(AuthService.sendFirebasePasswordReset).not.toHaveBeenCalled();
    });

    it('sends password reset link and returns success', async () => {
      vi.mocked(AuthService.sendFirebasePasswordReset).mockResolvedValueOnce(undefined);
      const req = { body: { email: 'user@gram2city.com' } } as unknown as Request;
      const res = createMockRes();

      await resetPassword(req, res);

      expect(AuthService.sendFirebasePasswordReset).toHaveBeenCalledWith('user@gram2city.com');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'A password reset link has been sent to your email.',
      });
    });

    it.each([
      ['EMAIL_NOT_FOUND', 'No account found with this email address.'],
      ['INVALID_EMAIL', 'Please enter a valid email address.'],
      ['UNKNOWN_ERROR', 'Failed to send reset email.'],
    ])('maps Firebase error "%s" to "%s"', async (fbError, expectedMessage) => {
      vi.mocked(AuthService.sendFirebasePasswordReset).mockRejectedValueOnce({
        response: { data: { error: { message: fbError } } },
      });
      const req = { body: { email: 'user@gram2city.com' } } as unknown as Request;
      const res = createMockRes();

      await resetPassword(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: expectedMessage });
    });

    it('returns fallback error message when sendFirebasePasswordReset rejects without response payload', async () => {
      vi.mocked(AuthService.sendFirebasePasswordReset).mockRejectedValueOnce(
        new Error('Network timeout'),
      );
      const req = { body: { email: 'user@gram2city.com' } } as unknown as Request;
      const res = createMockRes();

      await resetPassword(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Failed to send reset email.',
      });
    });
  });

  describe('adminCreateUser', () => {
    it('returns 400 when any required field is missing', async () => {
      const req = {
        body: { email: 'staff@gram2city.com', password: 'secret', name: 'Staff' },
      } as unknown as Request;
      const res = createMockRes();

      await adminCreateUser(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'All fields (email, password, name, role) are required.',
      });
      expect(AuthService.createFirebaseUserAdmin).not.toHaveBeenCalled();
      expect(AuthService.createUserRecord).not.toHaveBeenCalled();
    });

    it('creates Firebase user and MongoDB record and returns 201', async () => {
      vi.mocked(AuthService.createFirebaseUserAdmin).mockResolvedValueOnce({
        uid: 'staff-uid-1',
      } as never);
      vi.mocked(AuthService.createUserRecord).mockResolvedValueOnce(undefined);

      const req = {
        body: {
          email: 'rider@gram2city.com',
          password: 'password123',
          name: 'Kamal',
          role: 'rider',
        },
      } as unknown as Request;
      const res = createMockRes();

      await adminCreateUser(req, res);

      expect(AuthService.createFirebaseUserAdmin).toHaveBeenCalledWith(
        'rider@gram2city.com',
        'password123',
        'Kamal',
      );
      expect(AuthService.createUserRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'rider@gram2city.com',
          name: 'Kamal',
          photoURL: '',
          role: 'rider',
          last_login: '',
        }),
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        message: 'Successfully onboarded new rider: Kamal',
        uid: 'staff-uid-1',
      });
    });

    it.each([
      ['auth/email-already-exists', 'This email is already registered.'],
      ['auth/invalid-password', 'Password must be at least 6 characters.'],
      ['auth/invalid-email', 'The email address is badly formatted.'],
      ['auth/internal-error', 'Failed to create user.'],
    ])(
      'maps Firebase error code "%s" to "%s" and skips MongoDB write',
      async (code, expectedMessage) => {
        vi.mocked(AuthService.createFirebaseUserAdmin).mockRejectedValueOnce({ code });
        const req = {
          body: {
            email: 'rider@gram2city.com',
            password: 'password123',
            name: 'Kamal',
            role: 'rider',
          },
        } as unknown as Request;
        const res = createMockRes();

        await adminCreateUser(req, res);

        expect(AuthService.createUserRecord).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.send).toHaveBeenCalledWith({ success: false, message: expectedMessage });
      },
    );

    it('returns 400 without rolling back Firebase user when createUserRecord fails', async () => {
      vi.mocked(AuthService.createFirebaseUserAdmin).mockResolvedValueOnce({
        uid: 'orphan-uid',
      } as never);
      vi.mocked(AuthService.createUserRecord).mockRejectedValueOnce(new Error('Mongo write failed'));

      const req = {
        body: {
          email: 'rider@gram2city.com',
          password: 'password123',
          name: 'Kamal',
          role: 'rider',
        },
      } as unknown as Request;
      const res = createMockRes();

      await adminCreateUser(req, res);

      expect(AuthService.deleteFirebaseUser).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Failed to create user.',
      });
    });
  });
});
