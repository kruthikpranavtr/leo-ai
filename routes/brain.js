/**
 * How LEO finds an answer. The server uses it with its database, and the public page
 * without a server uses it in the browser with localStorage (see local/local.js).
 */
import '../public/calc.js';
import { askGemini } from './live.js';
import { BUILD_RULES, CODE_RULES, isBuildRequest } from './build.js';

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

/**
 * @param input { message, language, languageName, timeZone }
 * @param tools store (recent, notesForPrompt, setNote, save), getClient, firstModel, explain
 */
export async function findAnswer({ message, language, languageName, timeZone }, { store, getClient, firstModel, explain }) {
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
    await store.setNote(topic, fact);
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
    const recentMessages = await store.recent(10);
    const knowledgeSnippet = await store.notesForPrompt();

    const lastAnswer = [...recentMessages].reverse().find((m) => m.role === 'assistant')?.content;
    const building = isBuildRequest(cleanMessage, lastAnswer);
    const combinedSystemInstruction = `${LEO_SYSTEM_INSTRUCTION}\n${CODE_RULES}\n${knowledgeSnippet}${building ? `\n${BUILD_RULES}` : ''}`;

    const userPromptText = (language && language !== 'en-US')
      ? `[Respond in language: ${languageName || language}]\n${cleanMessage}`
      : cleanMessage;

    const contents = buildGeminiContents(recentMessages, userPromptText);

    const models = [...new Set([firstModel, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean))];

    try {
      const { reply, ...rest } = await askGemini(getClient(), {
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
      return { success: false, error: explain(aiError) };
    }
  }

  // 3. Keep both sides of the conversation
  await store.save('user', cleanMessage);
  await store.save('assistant', replyText);
  return { success: true, reply: replyText, ...extra, timestamp: new Date().toISOString() };
}
