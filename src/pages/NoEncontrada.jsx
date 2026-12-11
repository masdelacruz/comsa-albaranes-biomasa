import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

// Ruta que no existe dentro de la app. El servidor ya responde con 404 real
// (server.js); aquí solo damos un camino de vuelta.
export default function NoEncontrada() {
  const navigate = useNavigate()
  return (
    <div style={{ maxWidth: 480, margin: '12vh auto 0', padding: '0 20px', textAlign: 'center' }}>
      <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--gray-400)', letterSpacing: '0.04em', margin: 0 }}>ERROR 404</p>
      <h1 style={{ fontSize: 24, fontWeight: 600, color: 'var(--gray-900)', margin: '8px 0 10px' }}>Esta página no existe</h1>
      <p style={{ fontSize: 15, color: 'var(--gray-600)', lineHeight: 1.5, margin: '0 0 24px' }}>
        Puede que el enlace esté mal escrito o que la página ya no esté disponible.
      </p>
      <button className="btn btn-primary" style={{ minHeight: 40 }} onClick={() => navigate('/', { replace: true })}>
        <ArrowLeft size={15} /> Volver al inicio
      </button>
      <p style={{ fontSize: 14, color: 'var(--gray-600)', marginTop: 24 }}>
        O ve a <Link to="/albaranes">Albaranes</Link> · <Link to="/clientes">Clientes</Link> · <Link to="/estadisticas">Estadísticas</Link>
      </p>
    </div>
  )
}
