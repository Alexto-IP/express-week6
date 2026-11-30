const allowedHost = 'node-server.online';
const requestTimeout = 10000;
const responseLimit = 1024 * 1024;

function isPublicIPv4(address) {
  const [first, second, third] = address.split('.').map(Number);

  return !(
    first === 0 || first === 10 || first === 127 || first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && (third === 0 || third === 2)) ||
    (first === 192 && second === 88 && third === 99) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113) ||
    address === '168.63.129.16'
  );
}

export default function (express, bodyParser, createReadStream, crypto, http) {
  const app = express();
  const login = 'aleksanderipanov';
  let sourcePath = decodeURIComponent(import.meta.url.substring(7));

  if (process.platform === 'win32') {
    sourcePath = sourcePath.startsWith('/') ? sourcePath.slice(1) : `//${sourcePath}`;
  }

  const agent = new class extends http.Agent {
    createConnection(options) {
      const socket = super.createConnection({ ...options, family: 4, autoSelectFamily: false });

      socket.once('lookup', (error, address, family) => {
        if (!error && (family !== 4 || !isPublicIPv4(address))) {
          socket.destroy(new Error('Destination address is forbidden'));
        }
      });

      return socket;
    }
  }({ keepAlive: false });

  app.enable('strict routing');

  app.use((req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,OPTIONS,DELETE',
      'Access-Control-Allow-Headers': 'Content-Type, ngrok-skip-browser-warning'
    });

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }

    next();
  });

  function sendLogin(req, res) {
    res.type('text/plain').send(login);
  }

  app.get('/login/', sendLogin);

  app.get('/code/', (req, res) => {
    const source = createReadStream(sourcePath);
    res.type('text/plain; charset=utf-8');

    source.once('error', () => {
      if (res.headersSent) {
        res.destroy();
      } else {
        res.status(500).send('Unable to read source code');
      }
    });

    res.once('close', () => source.destroy());
    source.pipe(res);
  });

  app.get('/sha1/:input/', (req, res) => {
    const hash = crypto.createHash('sha1').update(req.params.input).digest('hex');
    res.type('text/plain').send(hash);
  });

  function fetchResource(addr, res) {
    if (typeof addr !== 'string' || addr.length > 4096) {
      return res.status(400).type('text/plain').send('Invalid addr');
    }

    const url = URL.parse(addr);

    if (!url) {
      return res.status(400).type('text/plain').send('Invalid addr');
    }

    if (url.protocol !== 'http:' || url.hostname !== allowedHost || url.port || url.username || url.password) {
      return res.status(403).type('text/plain').send('Destination is forbidden');
    }

    const signal = AbortSignal.timeout(requestTimeout);

    function sendError(status, message) {
      if (!res.writableEnded && !res.destroyed) {
        res.status(status).type('text/plain').send(message);
      }
    }

    function requestFailed() {
      if (signal.aborted) {
        sendError(504, 'Upstream request timed out');
      } else {
        sendError(502, 'Upstream request failed');
      }
    }

    const outgoing = http.get(url, { agent, signal }, (incoming) => {
      incoming.once('error', requestFailed);

      if (incoming.statusCode < 200 || incoming.statusCode >= 300) {
        sendError(502, 'Unexpected upstream status');
        incoming.destroy();
        return;
      }

      const chunks = [];
      let size = 0;

      incoming.on('data', (chunk) => {
        size += chunk.length;

        if (size > responseLimit) {
          sendError(502, 'Upstream response is too large');
          incoming.destroy();
          return;
        }

        chunks.push(chunk);
      });

      incoming.once('end', () => {
        if (!res.writableEnded && !res.destroyed) {
          res.type('text/plain').send(Buffer.concat(chunks, size).toString('utf8'));
        }
      });
    });

    outgoing.once('error', requestFailed);
    res.once('close', () => outgoing.destroy());
  }

  app.get('/req/', (req, res) => fetchResource(req.query.addr, res));
  app.post('/req/', bodyParser.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
    fetchResource(req.body?.addr, res);
  });

  app.all('*', sendLogin);

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }

    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).type('text/plain').send(http.STATUS_CODES[status]);
  });

  return app;
}
