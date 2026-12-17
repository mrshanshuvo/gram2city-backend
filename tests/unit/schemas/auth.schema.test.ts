import { describe, it, expect } from 'vitest';
import {
  registerAuthSchema,
  loginSchema,
  adminCreateUserSchema,
} from '../../../src/modules/auth/auth.schema';

describe('auth Zod schemas', () => {
  describe('registerAuthSchema', () => {
    it('accepts valid registration data', () => {
      const result = registerAuthSchema.safeParse({
        body: {
          email: 'shuvo@gram2city.com',
          password: 'password123',
          name: 'Shuvo',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects invalid email, short password, and short name', () => {
      const result = registerAuthSchema.safeParse({
        body: {
          email: 'invalid-email',
          password: '123',
          name: 'A',
        },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const messages = result.error.issues.map((i) => i.message);
        expect(messages).toContain('Invalid email address');
        expect(messages).toContain('Password must be at least 6 characters');
        expect(messages).toContain('Name must be at least 2 characters');
      }
    });
  });

  describe('loginSchema', () => {
    it('accepts valid login credentials', () => {
      const result = loginSchema.safeParse({
        body: { email: 'user@gram2city.com', password: 'secret' },
      });
      expect(result.success).toBe(true);
    });

    it('rejects empty password and invalid email', () => {
      const result = loginSchema.safeParse({
        body: { email: 'bad', password: '' },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const messages = result.error.issues.map((i) => i.message);
        expect(messages).toContain('Invalid email address');
        expect(messages).toContain('Password is required');
      }
    });
  });

  describe('adminCreateUserSchema', () => {
    it.each(['user', 'admin', 'rider'] as const)('accepts role "%s"', (role) => {
      const result = adminCreateUserSchema.safeParse({
        body: {
          email: 'staff@gram2city.com',
          password: 'password123',
          name: 'Staff Member',
          role,
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects unsupported roles', () => {
      const result = adminCreateUserSchema.safeParse({
        body: {
          email: 'staff@gram2city.com',
          password: 'password123',
          name: 'Staff Member',
          role: 'superAdmin',
        },
      });
      expect(result.success).toBe(false);
    });
  });
});
