import { Server } from 'socket.io';
import type { Server as HttpServer } from 'http';
import { MessageModel, UserModel } from '../db/models';
import { ChatMessage } from '../types/types';
import { config } from '../config';
import { parseConversationParticipants } from '../utils/conversation';

export let io: Server;

export const initSocket = (server: HttpServer) => {
  io = new Server(server, {
    cors: {
      origin: config.CLIENT_URL,
      methods: ['GET', 'POST'],
    },
  });

  io.on('connection', (socket) => {
    console.log(`⚡ New connection: ${socket.id}`);

    // Join room for specific parcel tracking
    socket.on('join_parcel', (trackingId: string) => {
      socket.join(trackingId);
      console.log(`📍 Socket ${socket.id} joined tracking: ${trackingId}`);
    });

    // Handle rider location updates (authenticated active rider only)
    socket.on('rider_location_update', async (data) => {
      try {
        const token = data?.token as string | undefined;
        if (!token) {
          socket.emit('location_error', {
            message: 'Unauthorized: missing auth token',
          });
          return;
        }

        const { dbUser } = await verifyActiveSocketUser(token);
        if (dbUser.role !== 'rider') {
          socket.emit('location_error', {
            message: 'Forbidden: Rider access required',
          });
          return;
        }

        const { trackingId, location } = data;
        if (!trackingId || !location) {
          socket.emit('location_error', {
            message: 'Invalid location update payload',
          });
          return;
        }

        io.to(trackingId).emit('location_received', {
          trackingId,
          location,
          riderEmail: dbUser.email,
          timestamp: new Date().toISOString(),
        });
      } catch (err: any) {
        socket.emit('location_error', {
          message: err?.message || 'Unauthorized: invalid token',
        });
      }
    });

    // Support Chat: Join conversation room (authenticated participant or admin only)
    socket.on('join_chat', async (conversationId: string, token?: string) => {
      if (!token) {
        socket.emit('message_error', {
          message: 'Unauthorized: missing join token',
        });
        return;
      }

      try {
        const { decoded, dbUser } = await verifyActiveSocketUser(token);
        const participants = parseConversationParticipants(conversationId);
        if (!participants) {
          socket.emit('message_error', {
            message: 'Forbidden: Invalid conversation ID',
          });
          return;
        }

        const isAdmin = dbUser.role === 'admin' || dbUser.role === 'superAdmin';
        const isParticipant = Boolean(dbUser.email) && participants.includes(dbUser.email);

        if (!isAdmin && !isParticipant) {
          socket.emit('message_error', {
            message: 'Forbidden: Unauthorized to join this conversation',
          });
          return;
        }

        if (decoded.email) {
          socket.join(decoded.email);
          console.log(`👤 Socket ${socket.id} joined user room: ${decoded.email}`);

          // If the user has an admin or superAdmin role, join them to the shared 'admins' room
          if (isAdmin) {
            socket.join('admins');
            console.log(`🛠️ Socket ${socket.id} joined admins room`);
          }
        }

        socket.join(conversationId);
        console.log(`💬 Socket ${socket.id} joined chat room: ${conversationId}`);
      } catch (err: any) {
        socket.emit('message_error', {
          message: err?.message || 'Unauthorized: invalid join token',
        });
      }
    });

    // Support Chat: Handle messages
    socket.on('send_message', async (data) => {
      try {
        const token = data?.token as string | undefined;
        if (!token) {
          socket.emit('message_error', {
            message: 'Unauthorized: missing auth token',
          });
          return;
        }

        let decoded;
        let dbUser;
        try {
          ({ decoded, dbUser } = await verifyActiveSocketUser(token));
        } catch (err: any) {
          socket.emit('message_error', {
            message: err?.message || 'Unauthorized: invalid token',
          });
          return;
        }

        let senderEmail = decoded.email as string;
        let senderRole = data.senderRole ?? 'user';

        if (dbUser.role === 'admin' || dbUser.role === 'superAdmin') {
          senderEmail = 'admin@gram2city.com';
          senderRole = dbUser.role;
        }

        const chatMessage: ChatMessage = {
          senderEmail,
          senderName: data.senderName ?? decoded.email,
          senderRole,
          receiverEmail: data.receiverEmail,
          message: data.message,
          imageUrl: data.imageUrl || undefined,
          timestamp: new Date().toISOString(),
          isRead: false,
          conversationId: data.conversationId,
        };

        await MessageModel.create(chatMessage);
        let broadcast = io.to(data.conversationId).to('admins');
        if (chatMessage.receiverEmail) {
          broadcast = broadcast.to(chatMessage.receiverEmail);
        }
        broadcast.emit('receive_message', chatMessage);
      } catch (error) {
        console.error('Failed to process socket message:', error);
        socket.emit('message_error', {
          message: 'Failed to send message',
        });
      }
    });

    socket.on('typing', async (data) => {
      const token = data?.token as string | undefined;
      if (!token) return;
      try {
        const { decoded } = await verifyActiveSocketUser(token);
        io.to(data.conversationId).emit('user_typing', {
          senderEmail: decoded.email,
          conversationId: data.conversationId,
        });
      } catch {
        // ignore typing auth errors
      }
    });

    socket.on('mark_messages_read', async (data) => {
      const token = data?.token as string | undefined;
      if (!token) {
        socket.emit('message_error', {
          message: 'Unauthorized: missing read token',
        });
        return;
      }

      let decoded;
      let dbUser;
      try {
        ({ decoded, dbUser } = await verifyActiveSocketUser(token));
      } catch (err: any) {
        socket.emit('message_error', {
          message: err?.message || 'Unauthorized: invalid read token',
        });
        return;
      }

      try {
        let readByEmail = decoded.email ?? data.readByEmail;
        if (dbUser.role === 'admin' || dbUser.role === 'superAdmin') {
          readByEmail = 'admin@gram2city.com';
        }

        await MessageModel.updateMany(
          {
            conversationId: data.conversationId,
            receiverEmail: readByEmail,
            isRead: false,
          },
          { $set: { isRead: true } },
        );
        io.to(data.conversationId).emit('messages_marked_read', {
          conversationId: data.conversationId,
          readByEmail: readByEmail,
        });
      } catch (error) {
        console.error('Failed to mark messages read:', error);
      }
    });

    socket.on('disconnect', () => {
      console.log(`❌ Disconnected: ${socket.id}`);
    });
  });

  return io;
};

async function verifyFBTokenInSocket(token: string) {
  try {
    const { verifyJWT } = await import('../utils/jwt');
    return verifyJWT(token);
  } catch {
    const { getAuth } = await import('firebase-admin/auth');
    return getAuth().verifyIdToken(token);
  }
}

async function verifyActiveSocketUser(token: string) {
  const decoded = await verifyFBTokenInSocket(token);
  if (!decoded.email) {
    throw new Error('Unauthorized: missing email');
  }

  const dbUser = await UserModel.findOne({ email: decoded.email }).lean();
  if (!dbUser) {
    throw new Error('Forbidden: User account not found');
  }

  if (dbUser.status === 'suspended') {
    throw new Error('Forbidden: Account is suspended');
  }

  return { decoded, dbUser };
}
