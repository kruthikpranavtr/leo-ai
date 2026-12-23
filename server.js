import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import chatRouter from './routes/chat.js';
import { initDb } from './db.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
// Behind the proxy of a hosting service the visitor's address is in a header
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve static frontend files from 'public' directory
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));

// API Routes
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

// Fallback to index.html for single page client
app.get('*', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Start Server
async function start() {
  try {
    // Initialize SQLite database
    await initDb();
    console.log('[LEO DB] SQLite database initialized successfully.');

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[LEO SERVER] Systems online at http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('[LEO ERROR] Failed to start server:', error);
    process.exit(1);
  }
}

start();
