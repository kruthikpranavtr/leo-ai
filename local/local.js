/**
 * The public page has no server. This file answers the page's /api requests inside the browser:
 * chat and notes stay in localStorage, and Gemini is asked with the visitor's own key.
 */
import { GoogleGenAI } from '@google/genai';
import { findAnswer } from '../routes/brain.js';

const memory = {};
function read(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem(`leo_${name}`)) ?? fallback;
  } catch {
    return memory[name] ?? fallback;
  }
}
function write(name, value) {
  memory[name] = value;
  try {
    localStorage.setItem(`leo_${name}`, JSON.stringify(value));
  } catch {
    // Blocked or full: it is kept until the page closes
  }
}

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' '); // the format of the server's database
const messages = () => read('messages', []);
const notes = () => read('notes', []);

function setNote(topic, fact, category = 'custom') {
  const list = notes().filter((n) => n.topic !== topic);
  write('notes', [...list, { id: Date.now(), topic, fact, category, updated_at: now() }]);
}
const store = {
  recent: (count) => messages().slice(-count),
  notesForPrompt: () => (notes().length ? `\nNOTES SAVED BY THE USER (they may be old):\n${notes().map((n) => `- [${n.topic}] (saved ${n.updated_at} UTC): ${n.fact}`).join('\n')}\n` : ''),
  setNote: (topic, fact) => setNote(topic, fact, 'user_defined'),
  save: (role, content) => write('messages', [...messages(), { id: Date.now(), role, content, timestamp: now() }].slice(-60)),
};

function getClient() {
  const apiKey = read('key', '');
  if (!apiKey) throw new Error('no key');
  return new GoogleGenAI({ apiKey });
}
function explain(error) {
  if (!read('key', '')) {
    openKeyBox();
    return 'I need your Gemini API key to answer that, sir. Time, date, calculations, reminders and opening websites work without it.';
  }
  const status = Number(error?.status);
  if (status === 429) return 'The limit of your Gemini key has been reached, sir. Please try again in a minute.';
  if (status === 401 || status === 403 || /api key/i.test(String(error?.message))) return 'Google did not accept your Gemini API key, sir. Please check it in the settings.';
  return 'I could not reach the Gemini service just now, sir. Please try again.';
}

async function handle(path, method, body) {
  const noteId = path.match(/^knowledge\/(\d+)$/)?.[1];
  if (path === 'chat') return findAnswer(body, { store, getClient, explain });
  if (path === 'record') {
    if (body.userMessage) store.save('user', body.userMessage);
    if (body.assistantReply) store.save('assistant', body.assistantReply);
  } else if (path === 'history') {
    if (method === 'DELETE') write('messages', []);
    else return { success: true, messages: messages().slice(-50) };
  } else if (path === 'knowledge/reset') {
    write('notes', []);
  } else if (noteId) {
    write('notes', notes().filter((n) => String(n.id) !== noteId));
  } else if (path === 'knowledge') {
    if (method === 'POST') setNote(String(body.topic).trim(), String(body.fact).trim(), body.category);
  } else {
    return { success: false, error: 'Not found' };
  }
  return { success: true, knowledge: notes() };
}

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (address, options = {}) => {
  const path = typeof address === 'string' && address.match(/^\/api\/([^?]*)/)?.[1];
  if (!path) return realFetch(address, options);
  return Response.json(await handle(path, options.method || 'GET', options.body ? JSON.parse(options.body) : {}));
};

// --- The visitor's key ---
let box;
function openKeyBox() {
  box.querySelector('p').hidden = !read('key', '');
  if (!box.open) box.showModal();
}
document.addEventListener('DOMContentLoaded', () => {
  box = document.createElement('dialog');
  box.className = 'key-box';
  box.innerHTML = `<form method="dialog">
    <h2>Your Gemini API key</h2>
    <div>This page has no server, so LEO answers with your own key. <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Get a key from Google AI Studio</a>. It stays in this browser and is sent only to Google.</div>
    <p>A key is saved in this browser. Remove it on a shared device.</p>
    <label for="ownKey">Key</label>
    <input id="ownKey" type="password" autocomplete="off">
    <div class="key-actions"><button value="save">Save key</button><button value="remove">Remove key</button><button value="later">Later</button></div>
  </form>`;
  box.addEventListener('close', () => {
    const input = box.querySelector('input');
    if (box.returnValue === 'save' && input.value.trim()) write('key', input.value.trim());
    if (box.returnValue === 'remove') write('key', '');
    input.value = '';
    box.returnValue = '';
  });
  document.body.appendChild(box);
  const row = document.createElement('div');
  row.className = 'setting-row';
  row.innerHTML = '<div class="setting-info"><span class="setting-label">GEMINI API KEY</span><span class="setting-desc">Your own key, kept in this browser</span></div><button type="button" class="hud-btn">CHANGE</button>';
  row.querySelector('button').onclick = openKeyBox;
  document.querySelector('#settingsModal .modal-body').prepend(row);
  if (!read('key', '')) openKeyBox();
});
