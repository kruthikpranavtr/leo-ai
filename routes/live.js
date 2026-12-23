/**
 * Current answers: the model gets today's date and Google Search, and the
 * pages it used are returned so people can check them.
 */

import { CONTINUE } from './build.js';

export function todayText(timeZone) {
  const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' };
  try {
    return `${new Date().toLocaleString('en-GB', { ...options, timeZone: timeZone || 'Asia/Kolkata' })} (${timeZone || 'Asia/Kolkata'})`;
  } catch {
    return `${new Date().toLocaleString('en-GB', { ...options, timeZone: 'UTC' })} (UTC)`;
  }
}

export function liveRules(timeZone, canSearch) {
  const today = `Now it is ${todayText(timeZone)}.`;
  return canSearch
    ? `${today} Your training data is older than this. For anything that can change (leaders and office holders, elections, news, prices, sports, weather, versions, laws), use Google Search before answering, and never answer from memory. Prefer official and recent pages. If sources disagree, say so.`
    : `${today} Google Search is not available for this answer, and your training data is older than today. If the question is about something that can change (leaders, news, prices, sports, weather), say clearly that you could not check it live and that it may be out of date.`;
}

/** Pages and search terms Gemini used for a reply. */
export function readSources(response) {
  const meta = response?.candidates?.[0]?.groundingMetadata;
  const seen = new Set();
  const sources = [];
  for (const chunk of meta?.groundingChunks || []) {
    const { uri, title } = chunk.web || {};
    if (!/^https?:\/\//i.test(uri || '') || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({ url: uri, title: String(title || new URL(uri).hostname).slice(0, 120) });
  }
  return {
    sources: sources.slice(0, 8),
    // Google's own search suggestions, which must be shown with a grounded answer
    searchHtml: meta?.searchEntryPoint?.renderedContent || '',
  };
}

/**
 * Tries every model with Google Search first. Only if search fails everywhere
 * does it answer without it, and then the reply is marked as not checked live.
 */
export async function askGemini(ai, { models, contents, system, timeZone, search = true, config = {} }) {
  let lastError;
  for (const canSearch of search ? [true, false] : [false]) {
    for (const model of models) {
      try {
        const ask = (turns) => ai.models.generateContent({
          model,
          contents: turns,
          config: {
            ...config,
            systemInstruction: search ? `${system}\n\n${liveRules(timeZone, canSearch)}` : system,
            ...(canSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
        });
        let response = await ask(contents);
        let reply = response?.text || '';
        // A long website can need more than one answer
        for (let part = 1; reply && part < 4 && response?.candidates?.[0]?.finishReason === 'MAX_TOKENS'; part++) {
          response = await ask([...contents, { role: 'model', parts: [{ text: reply }] }, { role: 'user', parts: [{ text: CONTINUE }] }]);
          reply += (response?.text || '').replace(/^\s*```[^\n`]*\n/, '');
        }
        reply = reply.trim();
        if (reply) return { reply, model, live: canSearch, ...readSources(response) };
      } catch (err) {
        lastError = err;
        console.warn(`[gemini] ${model}${canSearch ? ' + search' : ''}: ${err?.message || err}`);
        if (err?.status === 401 || err?.status === 403) throw err;
      }
    }
  }
  throw lastError || new Error('Gemini sent an empty reply.');
}
