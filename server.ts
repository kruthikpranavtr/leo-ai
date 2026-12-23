import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import chatRouter from './routes/chat.js';
import { initDb } from './db.js';

dotenv.config();

// Project root (npm scripts run from here); works in dev and in the bundled build.
const __dirname = process.cwd();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Middleware
// Behind the proxy of a hosting service the visitor's address is in a header
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// API Routes FIRST
app.use('/api', chatRouter);

// System Health Check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    system: 'L.E.O. Core',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    timestamp: new Date().toISOString(),
  });
});

// Serve static frontend files from 'public' directory
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));

// Fallback to public/index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Start Server
async function start() {
  try {
    await initDb();
    console.log('[LEO DB] SQLite database initialized successfully.');

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[LEO SERVER] Running on port ${PORT}`);
    });
  } catch (error) {
    console.error('[LEO ERROR] Failed to start server:', error);
    process.exit(1);
  }
}

start();
