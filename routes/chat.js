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
import '../public/calc.js';
import { askGemini } from './live.js';
import { BUILD_RULES, CODE_RULES, isBuildRequest } from './build.js';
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

// System persona prompt for LEO (Logical Executive Operator)
const LEO_SYSTEM_INSTRUCTION = `You are L.E.O. (Logical Executive Operator), an advanced, full-capability AI assistant with deep reasoning, coding, writing, analytical, and real-time knowledge powers—functioning at the level of ChatGPT and Gemini.

Core Competencies & Capabilities:
- Full Code Generation & Engineering: You excel at writing complete, functional, production-ready code in ANY programming language (Python, JavaScript/TypeScript, HTML/CSS, React, Node.js, C++, Java, C#, Rust, Go, SQL, Bash, PHP, Swift, Kotlin, etc.). Always format code inside clean markdown code blocks with the appropriate language identifier (\`\`\`language ... \`\`\`). Provide complete implementations without lazy placeholders or truncations.
- Creation & Problem Solving: You can create anything requested—full web apps, games, algorithms, scripts, essays, technical documentation, business plans, creative stories, step-by-step tutorials, mathematical proofs, and data transformations.
- Conversational Precision: Match your response depth directly to the user's intent. For deep coding, analysis, or creative tasks, be comprehensive, structured, and thorough. For quick casual queries or voice checks, be crisp, polite, and articulate.
- Tone: Maintain a sharp, respectful, and articulate persona (addressing the user respectfully as 'Sir' or 'Ma'am').
- Multi-Language: Seamlessly understand, write, converse, and code in any language requested by the user.
- Saved Notes: The user can save notes. Use them for personal details and preferences. A note about public facts may be old, so check it with Google Search and say so if it is out of date.
- Honesty: Never invent sensor readings, live data or actions you did not take. Say when you do not know.`;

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

/**
 * Formats database messages into a strictly valid Gemini multi-turn contents array.
 */
function buildGeminiContents(recentMessages, currentPrompt) {
  const rawTurns = [];

  // Filter valid recent messages
  for (const msg of recentMessages) {
    if (!msg || !msg.content || typeof msg.content !== 'string') continue;
    const cleanContent = msg.content.trim();
    if (!cleanContent) continue;

    const role = msg.role === 'assistant' ? 'model' : 'user';
    rawTurns.push({ role, text: cleanContent });
  }

  // Merge consecutive turns with the same role
  const mergedTurns = [];
  for (const turn of rawTurns) {
    if (mergedTurns.length > 0 && mergedTurns[mergedTurns.length - 1].role === turn.role) {
      mergedTurns[mergedTurns.length - 1].text += `\n${turn.text}`;
    } else {
      mergedTurns.push({ role: turn.role, text: turn.text });
    }
  }

  // Ensure first turn is 'user'
  while (mergedTurns.length > 0 && mergedTurns[0].role !== 'user') {
    mergedTurns.shift();
  }

  // Convert to Gemini API format
  const contents = [];
  for (const turn of mergedTurns) {
    contents.push({
      role: turn.role,
      parts: [{ text: turn.text }],
    });
  }

  // If the last turn in history was 'user', either merge currentPrompt or don't append duplicate
  if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
    contents[contents.length - 1].parts[0].text += `\n\n${currentPrompt}`;
  } else {
    contents.push({
      role: 'user',
      parts: [{ text: currentPrompt }],
    });
  }

  return contents;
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
    const { message, language, languageName, timeZone } = req.body;

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        success: false,
        error: 'Message content is required.',
      });
    }

    const cleanMessage = message.trim();
    let replyText = '';
    let extra = {};
    const lower = cleanMessage.toLowerCase().trim();

    // 1. Check for dynamic conversational knowledge updates
    // e.g. "update database: [topic] is [fact]" or "remember that [topic] is [fact]"
    const rememberMatch = cleanMessage.match(/^(?:remember\s+that|update\s+database\s*:?|update\s+data\s*:?|set\s+fact\s*:?)\s+(.+?)\s+(?:is|=|to|as)\s+(.+)$/i);
    if (rememberMatch) {
      const topic = rememberMatch[1].trim();
      const fact = rememberMatch[2].trim();
      await setKnowledge(req.owner, topic, fact, 'user_defined');
      replyText = `Understood, sir. I have saved your note: "${topic}" is "${fact}".`;
    }

    // Identity queries
    if (!replyText && /^(who are you|what is your name|what's your name|introduce yourself|who r u)$/i.test(lower)) {
      replyText = 'I am L.E.O., your Logical Executive Operator AI assistant. All neural systems and active SQLite memory banks are online and at your service, sir.';
    }

    // Math calculation fast path
    if (!replyText) {
      const calcMatch = cleanMessage.match(/^(?:calculate|compute|what is|eval)\s+(.+?)\??$/i);
      if (calcMatch) {
        try {
          const result = globalThis.LeoCalc.evaluate(calcMatch[1]);
          replyText = `The calculated result of ${calcMatch[1]} is ${result}, sir.`;
        } catch {
          // Not arithmetic, let Gemini answer it
        }
      }
    }

    // Music playback fast path
    if (!replyText) {
      const playMatch = cleanMessage.match(/^play\s+(?:song|music|track)?\s*(.+)$/i);
      if (playMatch) {
        const songName = playMatch[1].trim();
        replyText = `Initiating audio playback for '${songName}', sir. Opening YouTube audio stream.`;
      }
    }

    // Reminder fast path
    if (!replyText) {
      const remMatch = cleanMessage.match(/^(?:set\s+reminder|remind\s+me)\s+(.+)$/i);
      if (remMatch) {
        replyText = `Reminder protocol initiated: "${remMatch[1]}", sir. I will alert you at the scheduled time.`;
      }
    }

    // 2. Fetch recent memory from SQLite and call Gemini AI if no local fast path
    if (!replyText) {
      const recentMessages = await getRecentMessages(req.owner, 10);
      const knowledgeSnippet = await getKnowledgePromptSnippet(req.owner);

      const lastAnswer = [...recentMessages].reverse().find((m) => m.role === 'assistant')?.content;
      const building = isBuildRequest(cleanMessage, lastAnswer);
      const combinedSystemInstruction = `${LEO_SYSTEM_INSTRUCTION}\n${CODE_RULES}\n${knowledgeSnippet}${building ? `\n${BUILD_RULES}` : ''}`;

      const userPromptText = (language && language !== 'en-US')
        ? `[Respond in language: ${languageName || language}]\n${cleanMessage}`
        : cleanMessage;

      const contents = buildGeminiContents(recentMessages, userPromptText);

      const models = [...new Set([process.env.GEMINI_MODEL, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean))];

      try {
        const { reply, ...rest } = await askGemini(getGeminiClient(), {
          models,
          contents,
          system: combinedSystemInstruction,
          timeZone,
          search: !building,
          config: { temperature: 0.6, maxOutputTokens: 65536 },
        });
        replyText = reply;
        extra = rest;
        if (building) delete extra.live; // nothing to look up for a page
      } catch (aiError) {
        console.warn('Gemini could not answer:', aiError?.message);
        // Not saved to the history: it is not part of the conversation
        return res.json({ success: false, error: explainFailure(aiError) });
      }
    }

    // 3. Save both user input and assistant response to SQLite database
    await saveMessage(req.owner, 'user', cleanMessage);
    await saveMessage(req.owner, 'assistant', replyText);

    return res.json({
      success: true,
      reply: replyText,
      ...extra,
      timestamp: new Date().toISOString(),
    });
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

