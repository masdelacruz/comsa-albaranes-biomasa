import { useState, useEffect, useCallback, useRef } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useParams, useSearchParams, useLocation } from 'react-router-dom'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import NuevoAlbaran from './pages/NuevoAlbaran'
import DetalleAlbaran from './pages/DetalleAlbaran'
import VistaCampo from './pages/VistaCampo'
import PanelInstalacion from './pages/PanelInstalacion'
import PanelEmpresa from './pages/PanelEmpresa'
import Historial from './pages/Historial'
import Estadisticas from './pages/Estadisticas'
import Administracion from './pages/Administracion'
import Clientes from './pages/Clientes'
import ClienteDetalle from './pages/ClienteDetalle'
import Login from './pages/Login'
import IntroTrazam from './components/IntroTrazam'
import AuthCallback from './pages/AuthCallback'
import SelectorApp from './pages/SelectorApp'
import Trabajo from './pages/Trabajo'
import Perfil from './pages/Perfil'
import NoEncontrada from './pages/NoEncontrada'
import { useAlbaranes } from './hooks/useAlbaranes'
import { api } from './lib/api'
import { useAlbaranActions } from './hooks/useAlbaranActions'
import { useAuth } from './hooks/useAuth'

const Spinner = () => (
  <div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',flexDirection:'column',gap:12}}>
    <div style={{width:32,height:32,border:'3px solid #e0deda',borderTop:'3px solid #1D9E75',borderRadius:'50%',animation:'spin 0.8s linear infinite'}}/>
    <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
  </div>
)

const Bloqueado = () => (
  <div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',flexDirection:'column',gap:16,padding:20,background:'#f8f8f6'}}>
    <div style={{width:56,height:56,borderRadius:'50%',background:'#fde8e8',display:'flex',alignItems:'center',justifyContent:'center',fontSize:24}}>🔒</div>
    <div style={{fontSize:18,fontWeight:600,color:'#1a1917'}}>Acceso desactivado</div>
    <div style={{fontSize:13,color:'#9e9b94',textAlign:'center',maxWidth:320}}>
      Tu cuenta ha sido desactivada. Contacta con administración (albaranes.bio@comsa.com) para recuperar el acceso.
    </div>
  </div>
)

// Huella del albarán para detectar cambios reales: las URLs de ficheros van
// firmadas con una caducidad nueva en cada respuesta, así que se ignoran
// exp y sig (si no, siempre parecería que hay una actualización).
const huella = data => JSON.stringify(data).replace(/\?exp=\d+&sig=[0-9a-f]+/g, '')

function VistaCampoPublica() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('t') || ''
  const [albaran,          setAlbaran]          = useState(null)
  const [loading,          setLoading]          = useState(true)
  const [notFound,         setNotFound]         = useState(false)
  const [hayActualizacion, setHayActualizacion] = useState(false)
  const pendingRef = useRef(null)
  const currentRef = useRef(null)

  const urlAlbaran = `/api/albaranes/${id}?t=${encodeURIComponent(token)}`

  const refetchAlbaran = useCallback(async () => {
    try {
      const res  = await fetch(urlAlbaran)
      if (!res.ok) { setNotFound(true); return }
      const data = await res.json()
      if (data?.id) {
        setAlbaran(data)
        currentRef.current = huella(data)
        setHayActualizacion(false)
        pendingRef.current = null
      }
    } catch {}
  }, [urlAlbaran])

  useEffect(() => {
    refetchAlbaran().finally(() => setLoading(false))
  }, [refetchAlbaran])

  // Polling: detecta cambios sin aplicarlos hasta que el usuario lo pida
  useEffect(() => {
    const check = async () => {
      try {
        const res  = await fetch(urlAlbaran)
        if (!res.ok) return
        const data = await res.json()
        if (!data?.id) return
        if (currentRef.current && huella(data) !== currentRef.current) {
          pendingRef.current = data
          setHayActualizacion(true)
        }
      } catch {}
    }
    const timer = setInterval(check, 30000)
    return () => clearInterval(timer)
  }, [urlAlbaran])

  const aplicarActualizacion = () => {
    if (pendingRef.current) {
      setAlbaran(pendingRef.current)
      currentRef.current = huella(pendingRef.current)
      pendingRef.current = null
      setHayActualizacion(false)
    }
  }

  const { updateFirma, subirTicketPesada } = useAlbaranActions(refetchAlbaran, null, token)

  if (loading) return <Spinner />
  if (notFound || !albaran) return (
    <div style={{padding:40,textAlign:'center',color:'#999'}}>
      Enlace no válido o caducado. Pide a la oficina que te envíe uno nuevo.
    </div>
  )
  return (
    <VistaCampo
      albaranes={[albaran]}
      updateFirma={updateFirma}
      subirTicketPesada={subirTicketPesada}
      hayActualizacion={hayActualizacion}
      onAplicarActualizacion={aplicarActualizacion}
      token={token}
    />
  )
}

// Decide a dónde ir desde "/": si el usuario tiene acceso a las dos apps,
// pasa por el selector; si solo tiene una, entra directo a esa.
function InicioRedirect({ usuario }) {
  const tieneBiomasa = usuario?.acceso_biomasa !== false
  const tieneTrabajo = !!usuario?.acceso_trabajo
  if (tieneBiomasa && tieneTrabajo) return <Navigate to="/apps" replace />
  if (tieneTrabajo && !tieneBiomasa) return <Navigate to="/trabajo" replace />
  return <Navigate to="/panel" replace />
}

function AppConDatos({ usuario, logout, actualizarUsuario }) {
  const { albaranes, loading: dataLoading, refetch } = useAlbaranes()
  const { addAlbaran, enviarACampoAlbaran, updateFirma, simularFirmaOficina, subirDocumento, eliminarDocumento, subirTicketPesada, actualizarAlbaran, borrarAlbaran, reabrirAlbaran, regenerarEnlaceCampo } = useAlbaranActions(refetch, usuario)

  const [empresas, setEmpresas] = useState([])
  useEffect(() => { api.get('/empresas').then(d => setEmpresas(d || [])).catch(() => {}) }, [])
  // Contacto añadido al compartir: los contactos son comunes a todas las fichas de la empresa
  const actualizarEmpresa = useCallback(fila => {
    if (!fila?.nombre) return
    setEmpresas(prev => prev.map(e => e.nombre.toLowerCase() === fila.nombre.toLowerCase()
      ? { ...e, contactos: fila.contactos, contacto: fila.contacto, telefono: fila.telefono } : e))
  }, [])

  if (dataLoading) return <Spinner />

  const tieneBiomasa = usuario?.acceso_biomasa !== false
  const tieneTrabajo = !!usuario?.acceso_trabajo

  return (
    <Routes>
      <Route path="/apps" element={
        tieneBiomasa && tieneTrabajo
          ? <SelectorApp usuario={usuario} logout={logout} />
          : <Navigate to={tieneTrabajo ? '/trabajo' : '/panel'} replace />
      } />
      <Route path="/trabajo/*" element={
        tieneTrabajo
          ? <Trabajo usuario={usuario} logout={logout} />
          : <Navigate to={tieneBiomasa ? '/panel' : '/apps'} replace />
      } />
      <Route path="/" element={
        tieneBiomasa
          ? <Layout usuario={usuario} albaranes={albaranes} logout={logout} />
          : <Navigate to={tieneTrabajo ? '/trabajo' : '/apps'} replace />
      }>
        <Route index element={<InicioRedirect usuario={usuario} />} />
        <Route path="dashboard"      element={<Navigate to="/panel" replace />} />
        <Route path="panel"          element={<Dashboard albaranes={albaranes} empresas={empresas} onEmpresaActualizada={actualizarEmpresa} usuario={usuario} borrarAlbaran={borrarAlbaran} refetch={refetch} />} />
        <Route path="nuevo"          element={<NuevoAlbaran addAlbaran={addAlbaran} usuario={usuario} />} />
        <Route path="albaran/:id"    element={<DetalleAlbaran albaranes={albaranes} simularFirma={simularFirmaOficina} updateFirma={updateFirma} subirDocumento={subirDocumento} eliminarDocumento={eliminarDocumento} subirTicketPesada={subirTicketPesada} actualizarAlbaran={actualizarAlbaran} borrarAlbaran={borrarAlbaran} reabrirAlbaran={reabrirAlbaran} enviarACampoAlbaran={enviarACampoAlbaran} regenerarEnlaceCampo={regenerarEnlaceCampo} usuario={usuario} refetch={refetch} />} />
        <Route path="historial"      element={<Navigate to="/albaranes" replace />} />
        <Route path="albaranes"      element={<Historial albaranes={albaranes} empresas={empresas} usuario={usuario} refetch={refetch} borrarAlbaran={borrarAlbaran} enviarACampoAlbaran={enviarACampoAlbaran} />} />
        <Route path="estadisticas"   element={<Estadisticas albaranes={albaranes} />} />
        <Route path="clientes"       element={<Clientes albaranes={albaranes} usuario={usuario} />} />
        <Route path="clientes/:id"   element={<ClienteDetalle albaranes={albaranes} usuario={usuario} />} />
        <Route path="portales"       element={<Navigate to="/clientes" replace />} />
        <Route path="configuracion"  element={
          usuario?.nivel !== 'basico'
            ? <Administracion usuario={usuario} />
            : <Navigate to="/albaranes" replace />
        } />
        <Route path="usuarios"       element={
          usuario?.nivel === 'superadmin'
            ? <Navigate to="/configuracion?tab=usuarios" replace />
            : <Navigate to="/albaranes" replace />
        } />
        <Route path="auditoria"      element={
          usuario?.nivel === 'superadmin'
            ? <Navigate to="/configuracion?tab=auditoria" replace />
            : <Navigate to="/albaranes" replace />
        } />
        <Route path="perfil"         element={<Perfil usuario={usuario} actualizarUsuario={actualizarUsuario} logout={logout} />} />
        <Route path="*"              element={<NoEncontrada />} />
      </Route>
    </Routes>
  )
}

function AppInner() {
  const { session, usuario, loading: authLoading, bloqueado, verificado, logout, actualizarUsuario } = useAuth()

  if (!verificado || authLoading) return <Spinner />
  if (bloqueado) return <Bloqueado />
  if (!session) return <Login />

  return <AppConDatos usuario={usuario} logout={logout} actualizarUsuario={actualizarUsuario} />
}

// Título de pestaña por sección, para distinguir varias pestañas abiertas.
const TITULOS = [
  [/^\/panel/, 'Panel'], [/^\/albaranes/, 'Albaranes'], [/^\/albaran\//, 'Albarán'],
  [/^\/nuevo/, 'Nuevo albarán'], [/^\/estadisticas/, 'Estadísticas'], [/^\/clientes\/./, 'Cliente'],
  [/^\/clientes/, 'Clientes'], [/^\/configuracion/, 'Configuración'], [/^\/perfil/, 'Perfil'],
  [/^\/apps/, 'Aplicaciones'], [/^\/trabajo/, 'Trabajo'], [/^\/campo\//, 'Campo'],
]
function TituloPestana() {
  const { pathname } = useLocation()
  useEffect(() => {
    const seccion = TITULOS.find(([re]) => re.test(pathname))?.[1]
    document.title = seccion ? `${seccion} · Trazam` : 'Trazam · COMSA Service'
  }, [pathname])
  return null
}

export default function App() {
  return (
    <BrowserRouter>
      <TituloPestana />
      <Routes>
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/campo/instalacion/:nombre" element={<PanelInstalacion />} />
        <Route path="/campo/astilladora/:nombre" element={<PanelEmpresa key="astilladora" tipo="astilladora" />} />
        <Route path="/campo/proveedor/:nombre" element={<PanelEmpresa key="proveedor" tipo="proveedor" />} />
        <Route path="/campo/:id" element={<VistaCampoPublica />} />
        <Route path="/campo/:id/:roles" element={<VistaCampoPublica />} />
        <Route path="/*" element={<><IntroTrazam /><AppInner /></>} />
      </Routes>
    </BrowserRouter>
  )
}