// Website and code building: finds out when a message asks for a website, and tells the model how to deliver it.
const SITE = /\b(web ?sites?|web ?pages?|landing ?pages?|home ?page|web ?apps?|html|portfolio|dashboard|online shop|store ?front|calculator|to-?do|quiz|timer|clock|game|app|form)\b|வெப்சைட்|வெப் ?சைட்|வெப்|இணையதள|இணைய தள|ஆப்|கேம்|போர்ட்ஃபோலியோ/i;
const MAKE = /\b(build|create|make|design|develop|generate|code|write|prepare|need|want|give)\b|\b(pann?[aiu]\w*|kattu\w*|uruvaakk?u\w*|sei\w*|ready|kudu\w*|thaa?\b|venum)|உருவாக்|பில்ட்|பண்ண|பண்ணி|பண்ணு|செய்|கட்டி|ரெடி|கொடு|வேணும்|வேண்டும்|தா\b/i;
const QUESTION = /^\s*(how|what|why|when|who|which|where|is|are|does|explain|tell me about|difference)\b/i;
// Programs that do not run in a browser are answered as normal code
const OTHER_CODE = /\b(python|java|kotlin|swift|flutter|dart|c\+\+|c#|rust|golang|php|sql|bash|powershell|curses|pygame|tkinter|arduino|android|ios|react native|tsx|typescript component|react component)\b/i;
const NOT_BUILDING = /\b(score|news|letter|essay|speech|email|who won|yesterday)\b/i;
const CHANGE = /\b(change|add|remove|delete|make|fix|update|replace|move|use|put|bigger|smaller|dark|light|colou?r|font|section|button|page|image|animation|error|maath\w*|maatr\w*|podu\w*|sae?r\w*|eduth?u\w*|venda\w*|sari)\b|மாற்|மாத்|சேர்|எடு|நீக்|போடு|நிற|கலர்|சரி|பட்டன்|பக்க/i;
/** An answer that holds a page this app can show. */
export const hasSite = (text) => /```html[^\n]*\n[\s\S]*?<(!doctype|html|body)/i.test(text);
export function isBuildRequest(message, lastAnswer = '') {
    const text = message.slice(0, 2000);
    if (NOT_BUILDING.test(text))
        return false;
    if (OTHER_CODE.test(text) && !/\b(html|web ?site|web ?page)\b|வெப்/i.test(text))
        return false;
    if (!QUESTION.test(text) && SITE.test(text) && MAKE.test(text))
        return true;
    return hasSite(lastAnswer) && !QUESTION.test(text) && CHANGE.test(text);
}
export const CODE_RULES = `When you write code: give the whole working program, never "..." or "rest of the code here". Put the file name after the language on the first line of each code block, for example \`\`\`python snake.py. After the code, say in a few lines how to run it and what must be installed.`;
export const BUILD_RULES = `The user wants a website or browser app. Build it completely now. Do not describe how it could be built and do not ask questions first: choose sensible details and name your choices.

How to answer:
1. One or two sentences in the user's language about what you built.
2. The files, each in its own code block with the file name after the language: \`\`\`html index.html
   - Normally one index.html with its CSS and JavaScript inside. Use more files (about.html, style.css, script.js) only when the user asks for several pages. Link them with plain relative names.
   - Start every page with <!doctype html>.
3. One or two short ideas for what to change next.

The app shows the page in a live preview and lets the user download it, so do not explain how to save the files.

Quality:
- Write real text for this exact subject. No lorem ipsum, no empty sections, no "coming soon".
- Do not invent facts about a real person, shop or college: no made-up reviews, awards, phone numbers or prices presented as real. Use clear examples such as "Your phone number" where the user must fill something in, and list them after the code.
- Every button, menu, tab and form must do something. A form without a server must check the input and then say honestly that nothing was sent.
- It must work on a 360 px phone without sideways scrolling, and with a keyboard. Good contrast, labels on inputs, alt text.
- Choose a look that suits the subject, with at most three colours. Avoid the usual purple gradient.
- Use inline SVG, CSS shapes or emoji for pictures. Do not link to photos, because the address may not exist.
- Use plain HTML, CSS and JavaScript. Load a library only when it is really needed, from cdn.jsdelivr.net or cdnjs.cloudflare.com.
- The page can run where localStorage is blocked, so wrap it in try/catch.

For a change to a page from earlier in this chat: keep everything else as it was, and send every changed file again in full.
If the message is not about building or changing a page after all, just answer it.`;
/** Asks for the rest of an answer that reached the length limit. */
export const CONTINUE = 'Your answer was cut off by the length limit. Continue from exactly the next character. Do not repeat anything, do not apologise and do not open a new code block.';
