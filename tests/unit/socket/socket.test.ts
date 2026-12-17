import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Server as HttpServer } from 'http';
import { generateJWT } from '../../../src/utils/jwt';

const { mockVerifyIdToken, mockToEmit, mockTo } = vi.hoisted(() => {
  const mockToEmit = vi.fn();
  const mockTo = vi.fn(() => ({ to: mockTo, emit: mockToEmit }));
  return {
    mockVerifyIdToken: vi.fn(),
    mockToEmit,
    mockTo,
  };
});

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    verifyIdToken: mockVerifyIdToken,
  }),
}));

vi.mock('../../../src/db/models', () => ({
  UserModel: {
    findOne: vi.fn(),
  },
  MessageModel: {
    create: vi.fn(),
    updateMany: vi.fn(),
  },
}));

vi.mock('socket.io', () => {
  return {
    Server: vi.fn(function () {
      const handlers: Record<string, (socket: unknown) => void> = {};
      return {
        on: vi.fn((event: string, cb: (socket: unknown) => void) => {
          handlers[event] = cb;
        }),
        to: mockTo,
        __triggerConnection: (socket: unknown) => handlers['connection']?.(socket),
      };
    }),
  };
});

import { initSocket } from '../../../src/socket/socket';
import { UserModel, MessageModel } from '../../../src/db/models';

const createMockSocket = () => {
  const listeners: Record<string, (...args: unknown[]) => Promise<void> | void> = {};
  return {
    id: 'sock-1',
    on: vi.fn((event: string, cb: (...args: unknown[]) => Promise<void> | void) => {
      listeners[event] = cb;
    }),
    join: vi.fn(),
    emit: vi.fn(),
    trigger: (event: string, ...args: unknown[]) => listeners[event]?.(...args),
  };
};

describe('Socket.IO authorization & account-status enforcement', () => {
  let mockSocket: ReturnType<typeof createMockSocket>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockTo.mockReturnValue({ to: mockTo, emit: mockToEmit });
    const io = initSocket({} as HttpServer) as unknown as {
      __triggerConnection: (s: unknown) => void;
    };
    mockSocket = createMockSocket();
    io.__triggerConnection(mockSocket);
  });

  describe('join_parcel (public tracking)', () => {
    it('allows joining a tracking room without auth without granting chat or admin access', async () => {
      await mockSocket.trigger('join_parcel', 'TRK-1001');

      expect(mockSocket.join).toHaveBeenCalledTimes(1);
      expect(mockSocket.join).toHaveBeenCalledWith('TRK-1001');
      expect(mockSocket.join).not.toHaveBeenCalledWith('admins');
    });
  });

  describe('rider_location_update', () => {
    it('rejects unauthenticated location updates without broadcasting', async () => {
      await mockSocket.trigger('rider_location_update', {
        trackingId: 'TRK-1001',
        location: { lat: 23.81, lng: 90.41 },
      });

      expect(mockSocket.emit).toHaveBeenCalledWith('location_error', {
        message: 'Unauthorized: missing auth token',
      });
      expect(mockToEmit).not.toHaveBeenCalled();
    });

    it('rejects suspended rider accounts without broadcasting', async () => {
      mockVerifyIdToken.mockResolvedValueOnce({ email: 'susp-rider@gram2city.com' });
      vi.mocked(UserModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          email: 'susp-rider@gram2city.com',
          role: 'rider',
          status: 'suspended',
        }),
      } as never);

      await mockSocket.trigger('rider_location_update', {
        token: 'fb-susp-rider',
        trackingId: 'TRK-1001',
        location: { lat: 23.81, lng: 90.41 },
      });

      expect(mockSocket.emit).toHaveBeenCalledWith('location_error', {
        message: 'Forbidden: Account is suspended',
      });
      expect(mockToEmit).not.toHaveBeenCalled();
    });

    it('rejects non-rider accounts without broadcasting', async () => {
      const userJwt = generateJWT({ email: 'customer@gram2city.com', role: 'user' });
      vi.mocked(UserModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          email: 'customer@gram2city.com',
          role: 'user',
          status: 'active',
        }),
      } as never);

      await mockSocket.trigger('rider_location_update', {
        token: userJwt,
        trackingId: 'TRK-1001',
        location: { lat: 23.81, lng: 90.41 },
      });

      expect(mockSocket.emit).toHaveBeenCalledWith('location_error', {
        message: 'Forbidden: Rider access required',
      });
      expect(mockToEmit).not.toHaveBeenCalled();
    });

    it('allows an active rider with valid backend JWT and derives riderEmail from DB', async () => {
      const riderJwt = generateJWT({ email: 'rider@gram2city.com', role: 'rider' });
      vi.mocked(UserModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          email: 'rider@gram2city.com',
          role: 'rider',
          status: 'active',
        }),
      } as never);

      await mockSocket.trigger('rider_location_update', {
        token: riderJwt,
        trackingId: 'TRK-1001',
        location: { lat: 23.81, lng: 90.41 },
        riderEmail: 'spoofed@gram2city.com',
      });

      expect(mockTo).toHaveBeenCalledWith('TRK-1001');
      expect(mockToEmit).toHaveBeenCalledWith(
        'location_received',
        expect.objectContaining({
          trackingId: 'TRK-1001',
          location: { lat: 23.81, lng: 90.41 },
          riderEmail: 'rider@gram2city.com',
        }),
      );
    });
  });

  describe('join_chat & support messaging', () => {
    const activeConvId = 'active@gram2city.com_admin@gram2city.com';
    const victimConvId = 'admin@gram2city.com_victim@gram2city.com';
    const suspendedConvId = 'admin@gram2city.com_suspended@gram2city.com';
    const ghostConvId = 'admin@gram2city.com_ghost@gram2city.com';

    it('rejects unauthenticated join_chat without joining room', async () => {
      await mockSocket.trigger('join_chat', victimConvId);

      expect(mockSocket.join).not.toHaveBeenCalled();
      expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
        message: 'Unauthorized: missing join token',
      });
    });

    it('rejects non-participant users from joining another user conversation', async () => {
      mockVerifyIdToken.mockResolvedValueOnce({ email: 'attacker@gram2city.com' });
      vi.mocked(UserModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          email: 'attacker@gram2city.com',
          role: 'user',
          status: 'active',
        }),
      } as never);

      await mockSocket.trigger('join_chat', victimConvId, 'attacker-token');

      expect(mockSocket.join).not.toHaveBeenCalled();
      expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
        message: 'Forbidden: Unauthorized to join this conversation',
      });
    });

    it('rejects a user whose email is only a substring of another participant email', async () => {
      mockVerifyIdToken.mockResolvedValueOnce({ email: 'alice@gmail.com' });
      vi.mocked(UserModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          email: 'alice@gmail.com',
          role: 'user',
          status: 'active',
        }),
      } as never);

      await mockSocket.trigger('join_chat', 'admin@gram2city.com_malice@gmail.com', 'alice-token');

      expect(mockSocket.join).not.toHaveBeenCalled();
      expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
        message: 'Forbidden: Unauthorized to join this conversation',
      });
    });

    it.each(['', 'not-a-conversation', 'admin@gram2city.com_', '_user@gmail.com', 'a@b.com_c@d.com_e@f.com'])(
      'rejects malformed conversation ID "%s"',
      async (malformedId) => {
        mockVerifyIdToken.mockResolvedValueOnce({ email: 'active@gram2city.com' });
        vi.mocked(UserModel.findOne).mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({
            email: 'active@gram2city.com',
            role: 'user',
            status: 'active',
          }),
        } as never);

        await mockSocket.trigger('join_chat', malformedId, 'valid-token');

        expect(mockSocket.join).not.toHaveBeenCalled();
        expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
          message: 'Forbidden: Invalid conversation ID',
        });
      },
    );

    it('allows an admin to join a valid conversation and the admins room', async () => {
      mockVerifyIdToken.mockResolvedValueOnce({ email: 'admin@gram2city.com' });
      vi.mocked(UserModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({
          email: 'admin@gram2city.com',
          role: 'admin',
          status: 'active',
        }),
      } as never);

      await mockSocket.trigger('join_chat', victimConvId, 'admin-token');

      expect(mockSocket.join).toHaveBeenCalledWith('admin@gram2city.com');
      expect(mockSocket.join).toHaveBeenCalledWith('admins');
      expect(mockSocket.join).toHaveBeenCalledWith(victimConvId);
    });

    it('allows a legitimate participant to join_chat and send_message', async () => {
      mockVerifyIdToken.mockResolvedValue({ email: 'active@gram2city.com' });
      vi.mocked(UserModel.findOne).mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          email: 'active@gram2city.com',
          role: 'user',
          status: 'active',
        }),
      } as never);
      vi.mocked(MessageModel.create).mockResolvedValueOnce({} as never);

      await mockSocket.trigger('join_chat', activeConvId, 'valid-token');
      expect(mockSocket.join).toHaveBeenCalledWith('active@gram2city.com');
      expect(mockSocket.join).toHaveBeenCalledWith(activeConvId);

      await mockSocket.trigger('send_message', {
        token: 'valid-token',
        conversationId: activeConvId,
        message: 'Hello support',
      });
      expect(MessageModel.create).toHaveBeenCalledTimes(1);
      expect(mockToEmit).toHaveBeenCalledWith(
        'receive_message',
        expect.objectContaining({
          senderEmail: 'active@gram2city.com',
          message: 'Hello support',
        }),
      );
    });

    it('rejects a suspended user in join_chat and send_message without joining or saving', async () => {
      mockVerifyIdToken.mockResolvedValue({ email: 'suspended@gram2city.com' });
      vi.mocked(UserModel.findOne).mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          email: 'suspended@gram2city.com',
          role: 'user',
          status: 'suspended',
        }),
      } as never);

      await mockSocket.trigger('join_chat', suspendedConvId, 'susp-token');
      expect(mockSocket.join).not.toHaveBeenCalled();
      expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
        message: 'Forbidden: Account is suspended',
      });

      await mockSocket.trigger('send_message', {
        token: 'susp-token',
        conversationId: suspendedConvId,
        message: 'Should be blocked',
      });
      expect(MessageModel.create).not.toHaveBeenCalled();
      expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
        message: 'Forbidden: Account is suspended',
      });
    });

    it('rejects a missing MongoDB user in send_message and mark_messages_read', async () => {
      mockVerifyIdToken.mockResolvedValue({ email: 'ghost@gram2city.com' });
      vi.mocked(UserModel.findOne).mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      } as never);

      await mockSocket.trigger('send_message', {
        token: 'ghost-token',
        conversationId: ghostConvId,
        message: 'Hello?',
      });
      expect(MessageModel.create).not.toHaveBeenCalled();
      expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
        message: 'Forbidden: User account not found',
      });

      await mockSocket.trigger('mark_messages_read', {
        token: 'ghost-token',
        conversationId: ghostConvId,
      });
      expect(MessageModel.updateMany).not.toHaveBeenCalled();
      expect(mockSocket.emit).toHaveBeenCalledWith('message_error', {
        message: 'Forbidden: User account not found',
      });
    });
  });
});
