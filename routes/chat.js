import express from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  saveMessage,
  getRecentMessages,
  getHistory,
  clearHistory,
  getAllKnowledge,
  setKnowledge,
  deleteKnowledge,
  resetKnowledgeToDefault,
  getKnowledgePromptSnippet,
} from '../db.js';
import { findAnswer } from './brain.js';
import { randomUUID } from 'node:crypto';

const router = express.Router();

// On the internet every visitor has their own chat and notes, kept apart by a cookie.
// On your own computer everything belongs to one person.
router.use((req, res, next) => {
  if (process.env.NODE_ENV !== 'production') {
    req.owner = 'local';
    return next();
  }
  req.owner = /(?:^|;\s*)leo_id=([0-9a-f-]{36})/.exec(req.headers.cookie || '')?.[1];
  if (!req.owner) {
    req.owner = randomUUID();
    res.cookie('leo_id', req.owner, { httpOnly: true, sameSite: 'lax', secure: req.secure || req.headers['x-forwarded-proto'] === 'https', maxAge: 180 * 24 * 60 * 60 * 1000 });
  }
  next();
});

// Limits how fast one visitor can use the server's API key
const hits = new Map();
router.post('/chat', (req, res, next) => {
  const now = Date.now();
  const recent = (hits.get(req.ip) || []).filter((time) => now - time < 60_000);
  if (recent.length >= 20) return res.status(429).json({ success: false, error: 'Too many messages, sir. Please wait a minute.' });
  recent.push(now);
  if (hits.size > 5000) hits.clear();
  hits.set(req.ip, recent);
  next();
});

/**
 * Helper to get an initialized GoogleGenAI instance safely.
 */
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment.');
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/** What to say when Gemini could not answer. Never a made-up answer. */
function explainFailure(error) {
  if (!process.env.GEMINI_API_KEY) {
    return 'I cannot answer that yet, sir: no Gemini API key is set on the server. Add GEMINI_API_KEY to the .env file and restart. Time, date, calculations, reminders and opening websites work without it.';
  }
  const status = Number(error?.status);
  if (status === 429) return 'The Gemini usage limit has been reached, sir. Please try again in a minute.';
  if (status === 401 || status === 403 || /api key/i.test(String(error?.message))) return "The server's Gemini API key was not accepted, sir. Please check it.";
  return 'I could not reach the Gemini service just now, sir. Please try again.';
}

/**
 * POST /api/chat
 * Main chat interaction endpoint
 */
router.post('/chat', async (req, res) => {
  try {
    const { message } = req.body;

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        success: false,
        error: 'Message content is required.',
      });
    }

    const store = {
      recent: (count) => getRecentMessages(req.owner, count),
      notesForPrompt: () => getKnowledgePromptSnippet(req.owner),
      setNote: (topic, fact) => setKnowledge(req.owner, topic, fact, 'user_defined'),
      save: (role, content) => saveMessage(req.owner, role, content),
    };
    return res.json(await findAnswer(req.body, { store, getClient: getGeminiClient, firstModel: process.env.GEMINI_MODEL, explain: explainFailure }));
  } catch (error) {
    console.error('Error in /api/chat endpoint:', error);
    return res.status(500).json({ success: false, error: 'Something went wrong on the server. Please try again.' });
  }
});

/**
 * POST /api/record
 * Records a client-side command interaction turn to SQLite
 */
router.post('/record', async (req, res) => {
  try {
    const { userMessage, assistantReply } = req.body;
    if (userMessage) {
      await saveMessage(req.owner, 'user', userMessage);
    }
    if (assistantReply) {
      await saveMessage(req.owner, 'assistant', assistantReply);
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Error in /api/record endpoint:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/history
 * Returns the last 50 messages from SQLite
 */
router.get('/history', async (req, res) => {
  try {
    const history = await getHistory(req.owner, 50);
    return res.json({
      success: true,
      messages: history,
    });
  } catch (error) {
    console.error('Error retrieving history:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve message history.',
    });
  }
});

/**
 * DELETE /api/history
 * Clears the SQLite database history
 */
router.delete('/history', async (req, res) => {
  try {
    await clearHistory(req.owner);
    return res.json({
      success: true,
      message: 'Memory buffers successfully purged, sir.',
    });
  } catch (error) {
    console.error('Error clearing history:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to clear conversation history.',
    });
  }
});

/**
 * GET /api/knowledge
 * Returns all active knowledge records stored in SQLite
 */
router.get('/knowledge', async (req, res) => {
  try {
    const knowledge = await getAllKnowledge(req.owner);
    return res.json({
      success: true,
      knowledge,
    });
  } catch (error) {
    console.error('Error fetching knowledge:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/knowledge
 * Creates or updates a verified knowledge fact in SQLite
 */
router.post('/knowledge', async (req, res) => {
  try {
    const { topic, fact, category } = req.body;
    if (!topic || !fact) {
      return res.status(400).json({ success: false, error: 'Topic and fact content are required.' });
    }
    await setKnowledge(req.owner, topic, fact, category || 'custom');
    const updatedKnowledge = await getAllKnowledge(req.owner);
    return res.json({
      success: true,
      message: `Knowledge topic "${topic}" saved to database successfully.`,
      knowledge: updatedKnowledge,
    });
  } catch (error) {
    console.error('Error setting knowledge:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * DELETE /api/knowledge/:id
 * Deletes a knowledge record from SQLite
 */
router.delete('/knowledge/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await deleteKnowledge(req.owner, id);
    const updatedKnowledge = await getAllKnowledge(req.owner);
    return res.json({
      success: true,
      message: 'Knowledge record deleted.',
      knowledge: updatedKnowledge,
    });
  } catch (error) {
    console.error('Error deleting knowledge record:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/knowledge/reset
 * Resets the notes to the defaults
 */
router.post('/knowledge/reset', async (req, res) => {
  try {
    const defaultData = await resetKnowledgeToDefault(req.owner);
    return res.json({
      success: true,
      message: 'Notes reset.',
      knowledge: defaultData,
    });
  } catch (error) {
    console.error('Error resetting knowledge:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

export default router;

