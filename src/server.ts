import app from './app';
import { createServer } from 'http';
import { initSocket } from './socket/socket';
import { initDB } from './db/db';
import { config } from './config';

const PORT = config.PORT;
const httpServer = createServer(app);

// Initialize Real-time Engine
initSocket(httpServer);

// Initialize Database Indexes before accepting requests
const startServer = async () => {
  try {
    await initDB();
    httpServer.listen(PORT, () => {
      console.log(`🚀 Gram2City Real-time Engine running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('❌ Server startup aborted due to database initialization failure:', error);
    process.exit(1);
  }
};

void startServer();
