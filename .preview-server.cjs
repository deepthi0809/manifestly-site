const http = require('http');
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const target = path.resolve(root, `.${pathname}`);
  if (!target.startsWith(root)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(target, (error, stat) => {
    if (error) { res.writeHead(404); return res.end('Not found'); }
    const file = stat.isDirectory() ? path.join(target, 'index.html') : target;
    fs.readFile(file, (readError, data) => {
      if (readError) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
}).listen(4173, '0.0.0.0', () => console.log('Preview ready at http://localhost:4173'));
