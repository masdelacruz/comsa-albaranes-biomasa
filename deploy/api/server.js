const express   = require('express')
const cors      = require('cors')
const path      = require('path')
const { Client: MinioClient } = require('minio')

const app  = express()
const PORT = process.env.PORT || 3001
app.disable('x-powered-by')

// Express 4 no captura errores de rutas async: sin esto, un fallo puntual
// (p. ej. la BD reiniciándose) tumbaría el proceso entero.
process.on('unhandledRejection', (e) => console.error('Promesa rechazada sin capturar:', e))

// …y además la petición se quedaba colgada sin respuesta hasta el timeout del
// navegador. Se envuelven los manejadores de todas las rutas para que un
// rechazo llegue al manejador de errores de abajo y responda con un 500.
// Tiene que ir antes de cargar los ficheros de rutas.
for (const metodo of ['get', 'post', 'put', 'patch', 'delete', 'all']) {
  const original = express.Route.prototype[metodo]
  express.Route.prototype[metodo] = function (...handlers) {
    const envueltos = handlers.flat(Infinity).map(h => (typeof h !== 'function' || h.length >= 4) ? h
      : function (req, res, next) {
          try {
            const r = h.call(this, req, res, next)
            if (r && typeof r.catch === 'function') r.catch(next)
          } catch (e) { next(e) }
        })
    return original.apply(this, envueltos)
  }
}

const REQUIRED_SECRETS = ['JWT_SECRET', 'POSTGRES_PASSWORD', 'MINIO_ACCESS_KEY', 'MINIO_SECRET_KEY']
const missingSecrets = REQUIRED_SECRETS.filter(name => !process.env[name])
if (process.env.NODE_ENV === 'production' && missingSecrets.length) {
  throw new Error(`Configuración de seguridad incompleta: ${missingSecrets.join(', ')}`)
}
if (process.env.NODE_ENV === 'production' && Buffer.byteLength(process.env.JWT_SECRET || '', 'utf8') < 32) {
  throw new Error('JWT_SECRET debe tener al menos 32 bytes en producción')
}

// ── MinIO client ──────────────────────────────────────────────────
const minio = new MinioClient({
  endPoint:  process.env.MINIO_ENDPOINT  || 'minio',
  port:      parseInt(process.env.MINIO_PORT || '9000'),
  useSSL:    process.env.MINIO_USE_SSL === 'true',
  accessKey: process.env.MINIO_ACCESS_KEY,
  secretKey: process.env.MINIO_SECRET_KEY,
})

const BUCKET = process.env.MINIO_BUCKET || 'documentos'

async function initMinio() {
  const exists = await minio.bucketExists(BUCKET)
  if (!exists) {
    await minio.makeBucket(BUCKET)
    console.log(`Bucket '${BUCKET}' creado (privado — sin política de lectura pública).`)
  }
  // Fase 0 (0C): el bucket ya no debe ser de lectura pública. Si el
  // contenedor arranca contra un bucket creado por una versión anterior
  // (que sí tenía política pública), se retira aquí en cada arranque.
  try {
    const policy = await minio.getBucketPolicy(BUCKET)
    if (policy) {
      await minio.setBucketPolicy(BUCKET, '')
      console.log(`Bucket '${BUCKET}': política de lectura pública retirada.`)
    }
  } catch {
    // Sin política (ya privado) → MinIO responde con error; es el caso normal.
  }
}

app.set('minio', minio)
app.set('minio_bucket', BUCKET)

// ── Proxy trust (IP real del cliente tras Apache) ─────────────────
app.set('trust proxy', 1)

// ── CORS — solo origen de producción + localhost dev ──────────────
const _allowedOrigins = [
  process.env.APP_URL,
  'http://localhost:5173',
  'http://localhost:3001',
].filter(Boolean)
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || _allowedOrigins.includes(origin)) return cb(null, true)
    cb(Object.assign(new Error('CORS not allowed'), { status: 403 }))
  },
}))

// ── Security headers ──────────────────────────────────────────────
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()')
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  // App interna: que ningún buscador indexe nada (enlaces de campo incluidos)
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "frame-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; ')
  )
  next()
})

app.use(express.json({ limit: '2mb' }))

// Las respuestas de la API llevan datos personales/de negocio: que ni el
// navegador ni proxies intermedios las guarden en caché.
app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })

// ── API routes bajo /api ──────────────────────────────────────────
app.use('/api/auth',      require('./routes/auth'))
app.use('/api/auth',      require('./routes/auth-microsoft'))
app.use('/api/albaranes', require('./routes/albaranes'))
app.use('/api/empresas',  require('./routes/empresas'))
app.use('/api/usuarios',  require('./routes/usuarios'))
app.use('/api/storage',   require('./routes/storage'))
app.use('/api/email',     require('./routes/email'))
app.use('/api/elementos', require('./routes/elementos'))
app.use('/api/notificaciones', require('./routes/notificaciones'))
app.use('/api/auditoria', require('./routes/auditoria'))

app.get('/api/health', (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }))

// Cualquier otra ruta /api: 404 en JSON (antes devolvía el index.html con 200)
app.use('/api', (_req, res) => res.status(404).json({ error: 'No encontrado' }))

// App interna, no pública: se pide a los robots que no rastreen nada
app.get('/robots.txt', (_req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'))

// ── Frontend estático (build de Vite) ─────────────────────────────
const PUBLIC = path.join(__dirname, 'public')
app.use(express.static(PUBLIC, {
  setHeaders: (res, ruta) => {
    // Los ficheros de /assets llevan hash en el nombre: se pueden cachear para siempre
    if (ruta.includes(path.sep + 'assets' + path.sep)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  },
}))

// Rutas que existen en el front (App.jsx). El resto recibe el index.html con
// 404 real: la SPA pinta su página de «no encontrada» y el código es correcto.
const RUTAS_SPA = /^\/(|apps|panel|dashboard|nuevo|historial|albaranes|estadisticas|clientes|portales|configuracion|usuarios|auditoria|perfil|auth\/callback)\/?$|^\/(albaran|clientes)\/[^/]+\/?$|^\/(trabajo|campo)(\/.*)?$/
app.get('*', (req, res) => {
  res.status(RUTAS_SPA.test(req.path) ? 200 : 404).sendFile(path.join(PUBLIC, 'index.html'))
})

// ── Errores no controlados: respuesta genérica, sin detalles internos ──
app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500
  if (status >= 500) console.error('Error no controlado:', err)
  if (res.headersSent) return
  res.status(status).json({ error: status < 500 ? 'Petición no válida' : 'Error interno' })
})

// ── Arranque ──────────────────────────────────────────────────────
initMinio().catch(e => console.error('MinIO init error:', e))
app.listen(PORT, () => console.log(`Servidor escuchando en :${PORT}`))
