const next = require('next');
const http = require('node:http');
const { Server } = require('socket.io');
const { Pool } = require('pg');

const port = Number(process.env.PORT || 3000);
const app = next({ dev: process.env.NODE_ENV !== 'production' });
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined }) : null;
const rooms = new Map();
const validRoom = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{12,80}$/.test(id);

async function main() {
  if (pool) await pool.query('CREATE TABLE IF NOT EXISTS boards (id text PRIMARY KEY, shapes jsonb NOT NULL DEFAULT \'[]\', updated_at timestamptz NOT NULL DEFAULT now())');
  await app.prepare();
  const server = http.createServer(app.getRequestHandler());
  const io = new Server(server, { maxHttpBufferSize: 1024 * 1024 });
  async function roomFor(id) {
    if (!rooms.has(id)) {
      const promise = (async () => {
        const result = pool ? await pool.query('SELECT shapes FROM boards WHERE id = $1', [id]) : null;
        return { shapes: result?.rows[0]?.shapes || [], queue: Promise.resolve() };
      })();
      rooms.set(id, promise);
      promise.catch(() => rooms.delete(id));
    }
    return rooms.get(id);
  }
  io.on('connection', socket => {
    socket.on('join', async (id, ack) => {
      if (!validRoom(id) || typeof ack !== 'function') return;
      try { const room = await roomFor(id); await room.queue; socket.join(id); socket.data.room = id; ack({ ok: true, shapes: room.shapes }); }
      catch { ack({ ok: false }); }
    });
    socket.on('change', async (change, ack) => {
      const id = socket.data.room;
      if (!validRoom(id) || typeof ack !== 'function' || !change || !Array.isArray(change.add) || !Array.isArray(change.remove) || change.add.length > 100 || change.remove.length > 1000) return;
      if (change.add.some(s => !s || typeof s.id !== 'string' || !['pen','rectangle','ellipse','diamond','line','arrow','text'].includes(s.type) || (s.type === 'text' && (typeof s.text !== 'string' || s.text.length > 2000))) || change.remove.some(x => typeof x !== 'string')) return;
      const room = await roomFor(id);
      room.queue = room.queue.then(async () => {
        const removed = new Set(change.remove);
        const added = new Map(change.add.map(s => [s.id, s]));
        const nextShapes = room.shapes.filter(s => !removed.has(s.id) && !added.has(s.id)).concat(change.add);
        if (nextShapes.length > 5000 || JSON.stringify(nextShapes).length > 5000000) throw new Error('Board is too large');
        if (pool) await pool.query('INSERT INTO boards (id, shapes) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET shapes = EXCLUDED.shapes, updated_at = now()', [id, JSON.stringify(nextShapes)]);
        room.shapes = nextShapes;
        io.to(id).emit('board', room.shapes);
        ack({ ok: true });
      }).catch(() => ack({ ok: false }));
    });
  });
  server.listen(port, '0.0.0.0', () => console.log(`Sync-Board listening on ${port}`));
}
main().catch(error => { console.error(error); process.exit(1); });
