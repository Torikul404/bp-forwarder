'use strict';
// প্রবেশ-ফাইল: মূল প্রোগ্রাম (main.js) শুরুতেই ক্র্যাশ করলে এখানকার ছোট সার্ভার সেই এরর অ্যাপের "লগ" এ দেখায়।
const http = require('http');
const BOOT = [];
const blog = m => { BOOT.push(new Date().toISOString().substr(11, 8) + ' ' + m); try { console.log(m); } catch (e) {} };
// প্লাগইনের ব্রিজ লোড করলে ইঞ্জিন "ready" সংকেত পাঠায়
try { require('bridge'); blog('bridge লোড হয়েছে'); } catch (e) { blog('bridge লোড হয়নি: ' + e.message); }
blog('Node ' + process.version + ' — main.js লোড হচ্ছে');
try {
  require('./main.js');
} catch (e) {
  blog('main.js ক্র্যাশ: ' + (e && (e.stack || e.message) || e));
  const send = (res, o) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }); res.end(JSON.stringify(o)); };
  http.createServer((req, res) => {
    if (req.method === 'OPTIONS') return send(res, {});
    if (req.url.indexOf('/status') === 0) return send(res, { wa: 'Node ক্র্যাশ (লগ দেখুন)', group: '', groups: [], feed: '', queue: 0, sent: 0, last: '', base: '(নেই)', pairing: '', log: BOOT.slice().reverse() });
    send(res, { error: 'Node শুরুতেই ক্র্যাশ করেছে' });
  }).listen(8787, '127.0.0.1');
}
process.on('uncaughtException', e => blog('uncaught: ' + (e && (e.stack || e.message) || e)));
