// Classic script like calc.js: app.js uses it as LeoSite.
(function () {
// Finds a website in an answer, and prepares it for the preview and the download.
const NAMES = {
    html: 'index.html', css: 'style.css', javascript: 'script.js', js: 'script.js', python: 'main.py', py: 'main.py', typescript: 'main.ts', ts: 'main.ts', tsx: 'App.tsx', jsx: 'App.jsx',
    java: 'Main.java', c: 'main.c', cpp: 'main.cpp', csharp: 'Program.cs', rust: 'main.rs', go: 'main.go', php: 'index.php', sql: 'query.sql', bash: 'script.sh', sh: 'script.sh', json: 'data.json', markdown: 'README.md', yaml: 'config.yaml',
};
/** The file name written after the language, or a usual one for that language. */
function fileName(language, info = '') {
    const given = info.match(/[\w][\w./-]*\.\w+/)?.[0];
    return (given || NAMES[language.toLowerCase()] || 'code.txt').replace(/^\.?\/+/, '').replace(/\.\.\//g, '');
}
/** All code blocks, also one that is still being written. A later version of a file replaces the earlier one. */
function readFiles(text) {
    const files = new Map();
    for (const m of text.matchAll(/^[ \t]*```([\w+#-]*)[ \t]*([^\n`]*)\n([\s\S]*?)(^[ \t]*```[ \t]*$|(?![\s\S]))/gm)) {
        const name = fileName(m[1], m[2]);
        files.set(name, { name, code: m[3].replace(/\n$/, ''), done: m[4] !== '' });
    }
    return [...files.values()];
}
const isPage = (f) => /\.html?$/i.test(f.name) && /<(!doctype|html|body)/i.test(f.code);
/** The files of the website in an answer, or an empty list when there is none. */
function readSite(text) {
    if (!/```html/i.test(text))
        return [];
    const files = readFiles(text).filter((f) => /\.(html?|css|m?js|json|svg|txt|md|xml)$/i.test(f.name));
    return files.some(isPage) ? files : [];
}
const startPage = (files) => (files.find((f) => f.name === 'index.html') || files.find(isPage))?.name || '';
// Runs before the page: storage that works in the closed preview, errors reported to the chat, links to the other pages
const HELPER = `<script>(function(){
function memory(){var d={};return{getItem:function(k){return k in d?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
['localStorage','sessionStorage'].forEach(function(n){try{window[n].getItem('x')}catch(e){try{Object.defineProperty(window,n,{value:memory()})}catch(e2){}}});
function tell(m){parent.postMessage(Object.assign({site:1},m),'*')}
addEventListener('error',function(e){if(e.message)tell({error:e.message+(e.lineno?' (line '+e.lineno+')':'')})});
addEventListener('unhandledrejection',function(e){tell({error:String(e.reason&&e.reason.message||e.reason)})});
addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');
if(h.charAt(0)==='#'){e.preventDefault();var t=h.length>1&&document.getElementById(decodeURIComponent(h.slice(1)));if(t)t.scrollIntoView({behavior:'smooth'});else if(h==='#')scrollTo({top:0,behavior:'smooth'})}
else if(!/^[a-z]+:|^\\/\\//i.test(h)){e.preventDefault();tell({page:h})}
else if(/^https?:/i.test(h)){a.target='_blank';a.rel='noopener'}});
})()</script>`;
const find = (files, address) => files.find((f) => f.name === address.replace(/^\.?\//, '').replace(/[?#].*$/, ''));
/** One page with its own CSS and JavaScript files put inside, ready for a sandboxed frame. */
function previewPage(files, page) {
    let last = '';
    let html = (files.find((f) => f.name === page)?.code || '')
        .replace(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi, (tag, href) => {
        const file = /stylesheet/i.test(tag) && find(files, href);
        return file ? `<style>${file.code.replace(/<\/style/gi, '<\\/style')}</style>` : tag;
    })
        .replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, before, src, after) => {
        const file = find(files, src);
        if (!file)
            return tag;
        const code = `<script${/module/i.test(before + after) ? ' type="module"' : ''}>${file.code.replace(/<\/script/gi, '<\\/script')}</script>`;
        // A script with "defer" expects the page to be there already, so it goes to the end
        if (!/\bdefer\b/i.test(before + after))
            return code;
        last += code;
        return '';
    });
    if (last)
        html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => `${last}</body>`) : html + last;
    // Functions keep "$&" and similar text in the page as it is
    if (/<head[^>]*>/i.test(html))
        return html.replace(/<head[^>]*>/i, (tag) => tag + HELPER);
    return /<!doctype[^>]*>/i.test(html) ? html.replace(/<!doctype[^>]*>/i, (tag) => tag + HELPER) : `<!doctype html>${HELPER}${html}`;
}
const SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads';
/** Opens the page in a tab of its own, still closed off from this app and its saved chats. */
function openInTab(files, page) {
    const quote = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const pages = JSON.stringify(Object.fromEntries(files.filter((f) => /\.html?$/i.test(f.name)).map((f) => [f.name, previewPage(files, f.name)]))).replace(/</g, '\\u003c');
    const shell = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Preview</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe sandbox="${SANDBOX}" srcdoc="${quote(previewPage(files, page))}"></iframe><script>var p=${pages};addEventListener('message',function(e){var f=document.querySelector('iframe');if(e.source===f.contentWindow&&e.data&&e.data.page){var n=String(e.data.page).replace(/^\\.?\\//,'').replace(/[?#].*$/,'');if(p[n])f.srcdoc=p[n]}})</script>`;
    const url = URL.createObjectURL(new Blob([shell], { type: 'text/html' }));
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function crc32(bytes) {
    let crc = -1;
    for (const byte of bytes) {
        crc ^= byte;
        for (let k = 0; k < 8; k++)
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
}
/** A zip file without compression. */
function makeZip(files) {
    const encoder = new TextEncoder();
    const parts = [];
    const index = [];
    let at = 0;
    const record = (size, fill) => {
        const bytes = new Uint8Array(size);
        fill(new DataView(bytes.buffer));
        return bytes;
    };
    for (const file of files) {
        const name = encoder.encode(file.name), body = encoder.encode(file.code), crc = crc32(body);
        const common = (v, o) => {
            v.setUint16(o, 20, true);
            v.setUint16(o + 2, 0x0800, true);
            v.setUint16(o + 8, 0x21, true); // UTF-8 names, 1 January 1980
            v.setUint32(o + 10, crc, true);
            v.setUint32(o + 14, body.length, true);
            v.setUint32(o + 18, body.length, true);
            v.setUint16(o + 22, name.length, true);
        };
        parts.push(record(30, (v) => { v.setUint32(0, 0x04034b50, true); common(v, 4); }), name, body);
        index.push(record(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, at, true); }), name);
        at += 30 + name.length + body.length;
    }
    const indexSize = index.reduce((sum, b) => sum + b.length, 0);
    index.push(record(22, (v) => {
        v.setUint32(0, 0x06054b50, true);
        v.setUint16(8, files.length, true);
        v.setUint16(10, files.length, true);
        v.setUint32(12, indexSize, true);
        v.setUint32(16, at, true);
    }));
    const zip = new Uint8Array(at + indexSize + 22);
    let position = 0;
    for (const bytes of [...parts, ...index]) {
        zip.set(bytes, position);
        position += bytes.length;
    }
    return zip;
}
function save(name, content) {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const downloadSite = (files) => (files.length === 1 ? save(files[0].name, files[0].code) : save('website.zip', makeZip(files)));

globalThis.LeoSite = { fileName, readFiles, readSite, startPage, previewPage, SANDBOX, openInTab, makeZip, save, downloadSite };
})();
