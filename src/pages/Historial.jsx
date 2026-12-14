import { useState, useRef, useMemo, useEffect, useLayoutEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, Search, FileSpreadsheet, Upload, Trash2, X, Send, SlidersHorizontal, ListChecks, Plus, Pencil, Ban } from 'lucide-react'
import { Badge, FirmaSteps } from '../components/Badge'
import PdfLoadingOverlay from '../components/PdfLoadingOverlay'
import FilterSelect from '../components/FilterSelect'
import SelectField from '../components/SelectField'
import { useScrollEstable } from '../hooks/useScrollEstable'
import { useEstadoSesion, useAlCambiar, useScrollSesion } from '../hooks/useEstadoSesion'
import { generarPDF, precargarPDF } from '../utils/generarPDF'
import { alEstarLibre } from '../utils/alEstarLibre'
import { api } from '../lib/api'
import '../components/shared.css'
import './Historial.css'

// exceljs pesa mucho: se carga aparte, no con el arranque de la app
const cargarExcelJS = () => import('exceljs').then(m => m.default)

const DOCS_COMPLETA   = '__completa'
const DOCS_INCOMPLETA = '__incompleta'
const DOCS_TICKET_SI  = '__ticket_si'
const DOCS_TICKET_NO  = '__ticket_no'
const pesoNeto = (a) => a.pesada?.entrada && a.pesada?.salida ? a.pesada.entrada - a.pesada.salida : null
const TIPOS_DOC = ['Autodeclaración','Acuerdo de cesión','Contrato prestación servicios','Permiso de corta','Certificado SURE','Permiso de obra']

const RAIZ_SESION = 'historial'

// Edición en bloque: columnas del listado de Fecha a Estella.
// Un campo vacío significa "no tocar"; solo se envían los que se rellenan.
const CAMPOS_MASIVOS = ['fecha', 'proveedor', 'astilladora', 'transportista', 'instalacion', 'especie', 'estella']
const ETIQUETA_CAMPO = { fecha: 'Fecha', proveedor: 'Proveedor', astilladora: 'Astilladora', transportista: 'Transportista', instalacion: 'Instalación', especie: 'Especie', estella: 'Estella' }
const SOLO_OP1 = new Set(['astilladora', 'transportista'])  // en Opción 2 no existen
const EMPRESAS = new Set(['proveedor', 'astilladora', 'transportista', 'instalacion'])
const esOp1 = (a) => !!a.tipo?.includes('1')
const formMasivoVacio = () => Object.fromEntries(CAMPOS_MASIVOS.map(k => [k, '']))
const ANULABLE = (a) => !!a && a.estado !== 'cerrado' && a.estado !== 'cancelado'

// Lanza las peticiones de pocas en pocas para no saturar la API con selecciones grandes
async function enTandas(items, fn, tam = 5) {
  for (let i = 0; i < items.length; i += tam) await Promise.all(items.slice(i, i + tam).map(fn))
}

// Pestañas del listado: separan lo que está en marcha de lo ya terminado
const ESTADOS_RECHAZADO = ['rechazado_campo_astilladora', 'rechazado_campo_instalacion', 'cancelado']
const enVista = (vista, a) => {
  if (vista === 'activos')    return a.estado !== 'cerrado' && !ESTADOS_RECHAZADO.includes(a.estado)
  if (vista === 'cerrados')   return a.estado === 'cerrado'
  if (vista === 'rechazados') return ESTADOS_RECHAZADO.includes(a.estado)
  return true
}
const VISTAS = [
  { val: 'activos',    label: 'Activos' },
  { val: 'cerrados',   label: 'Finalizados' },
  { val: 'rechazados', label: 'Rechazados' },
  { val: 'todos',      label: 'Todos' },
]

export default function Historial({ albaranes, empresas = [], usuario, refetch, borrarAlbaran, enviarACampoAlbaran }) {
  const navigate = useNavigate()
  const raizRef  = useRef(null)
  // La cabecera de la tabla queda fija al hacer scroll (position: sticky).
  // Un contenedor con overflow-x: auto anula el sticky, así que el scroll
  // horizontal solo se activa cuando la tabla de verdad no cabe.
  const tablaWrapRef = useRef(null)
  const [tablaDesborda, setTablaDesborda] = useState(false)
  useLayoutEffect(() => {
    const wrap = tablaWrapRef.current
    const tabla = wrap?.firstElementChild
    if (!wrap || !tabla || typeof ResizeObserver === 'undefined') return
    const medir = () => setTablaDesborda(tabla.scrollWidth > wrap.clientWidth + 1)
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(wrap); ro.observe(tabla)
    return () => ro.disconnect()
  }, [])
  useEffect(() => alEstarLibre(() => {
    precargarPDF()
    cargarExcelJS().catch(() => {})  // si falla, se reintenta al exportar
  }), [])
  const [vista,    setVista]    = useEstadoSesion('historial:vista', 'activos')
  const [busqueda, setBusqueda] = useEstadoSesion('historial:busqueda', '')
  const [filtroInstalacion,  setFiltroInstalacion]  = useEstadoSesion('historial:filtroInstalacion', [])
  const [filtroAstilladora,  setFiltroAstilladora]  = useEstadoSesion('historial:filtroAstilladora', [])
  const [filtroProveedor,    setFiltroProveedor]    = useEstadoSesion('historial:filtroProveedor', [])
  const [filtroTransportista,setFiltroTransportista]= useEstadoSesion('historial:filtroTransportista', [])
  const [filtroEstado,       setFiltroEstado]       = useEstadoSesion('historial:filtroEstado', [])
  const [filtroFechaDesde,   setFiltroFechaDesde]   = useEstadoSesion('historial:filtroFechaDesde', '')
  const [filtroFechaHasta,   setFiltroFechaHasta]   = useEstadoSesion('historial:filtroFechaHasta', '')
  // Filtros avanzados (segunda fila, se despliega con "Más filtros")
  const [masFiltros,         setMasFiltros]         = useEstadoSesion('historial:masFiltros', false)
  const [filtroDocs,         setFiltroDocs]         = useEstadoSesion('historial:filtroDocs', [])
  const [filtroBiomasa,      setFiltroBiomasa]      = useEstadoSesion('historial:filtroBiomasa', [])
  const [filtroEspecie,      setFiltroEspecie]      = useEstadoSesion('historial:filtroEspecie', [])
  const [filtroEstella,      setFiltroEstella]      = useEstadoSesion('historial:filtroEstella', [])
  const [filtroTipoOp,       setFiltroTipoOp]       = useEstadoSesion('historial:filtroTipoOp', [])
  const [filtroHumedad,      setFiltroHumedad]      = useEstadoSesion('historial:filtroHumedad', [])
  const [filtroPesoMin,      setFiltroPesoMin]      = useEstadoSesion('historial:filtroPesoMin', '')
  const [filtroPesoMax,      setFiltroPesoMax]      = useEstadoSesion('historial:filtroPesoMax', '')

  // ── Selección masiva ──────────────────────────────────────────────
  const [seleccionados,   setSeleccionados]   = useState(new Set())
  const [seleccionando,   setSeleccionando]   = useState(false)  // modo selección: casillas visibles y clic en fila = marcar
  const [modalAdjuntar,   setModalAdjuntar]   = useState(false)
  const [docTipo,         setDocTipo]         = useState('')
  const [docFichero,      setDocFichero]      = useState(null)
  const [adjuntando,      setAdjuntando]      = useState(false)
  const [descargando,     setDescargando]     = useState(false)
  const [confirmEliminar,   setConfirmEliminar]   = useState(false)
  const [eliminando,        setEliminando]        = useState(false)
  const [enviandoACampo,    setEnviandoACampo]    = useState(false)
  const [confirmBorrarFila, setConfirmBorrarFila] = useState(null)  // id del albaran a borrar individualmente
  const [modalEditar,       setModalEditar]       = useState(false)
  const [pasoEditar,        setPasoEditar]        = useState('form')  // 'form' | 'confirmar' (cambio de empresa)
  const [formMasivo,        setFormMasivo]        = useState(formMasivoVacio)
  const [guardandoMasivo,   setGuardandoMasivo]   = useState(false)
  const [opcionesMaterial,  setOpcionesMaterial]  = useState(null)  // { especie, estella } de /elementos, se carga al abrir
  const [modalAnular,       setModalAnular]       = useState(false)
  const [conMotivo,         setConMotivo]         = useState(false)
  const [motivoMasivo,      setMotivoMasivo]      = useState('')
  const [anulandoMasivo,    setAnulandoMasivo]    = useState(false)
  const [errorMasivo,       setErrorMasivo]       = useState('')
  const [pagina,          setPagina]          = useEstadoSesion('historial:pagina', 1)
  const POR_PAGINA = 25

  const esSuperadmin = usuario?.nivel === 'superadmin'

  // Con una ventana abierta, la rueda solo mueve la ventana: el listado de detrás queda quieto
  const hayModal = modalEditar || modalAnular || modalAdjuntar || confirmEliminar || !!confirmBorrarFila
  useEffect(() => {
    if (!hayModal) return
    const html = document.documentElement
    const barra = window.innerWidth - html.clientWidth   // evita el salto al desaparecer la barra
    const antes = { overflow: html.style.overflow, paddingRight: html.style.paddingRight }
    html.style.overflow = 'hidden'
    if (barra > 0) html.style.paddingRight = `${barra}px`
    return () => { html.style.overflow = antes.overflow; html.style.paddingRight = antes.paddingRight }
  }, [hayModal])

  const toggleSeleccion   = (id) => setSeleccionados(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const seleccionarTodos  = () => setSeleccionados(new Set(filtrados.map(a => a.id)))
  const cancelarSeleccion = () => { setSeleccionando(false); setSeleccionados(new Set()) }
  const toggleTodos       = () => todosMarcados ? setSeleccionados(new Set()) : seleccionarTodos()

  const subirDocumento = async (albaranId, docNombre, fichero) => {
    const fd = new FormData()
    fd.append('file', fichero)
    fd.append('docNombre', docNombre)
    await api.upload(`/storage/upload/${albaranId}/doc`, fd)
  }

  const handleAdjuntarDoc = async () => {
    if (!docTipo || !docFichero) return
    setAdjuntando(true)
    try {
      for (const id of seleccionados) {
        await subirDocumento(id, docTipo, docFichero)
      }
      setModalAdjuntar(false); setDocTipo(''); setDocFichero(null)
      cancelarSeleccion()
      if (refetch) await refetch()
    } finally { setAdjuntando(false) }
  }

  const handleDescargarPDFs = async () => {
    setDescargando(true)
    // generarPDF dibuja de forma síncrona (bloquea el hilo principal);
    // cedemos el hilo un instante para que el navegador pinte el loader
    // antes de que arranque ese bloqueo (ver mismo fix en DetalleAlbaran.jsx).
    await new Promise(r => setTimeout(r, 0))
    const inicio = Date.now()
    for (const id of seleccionados) {
      const a = albaranes.find(x => x.id === id)
      if (a) await generarPDF(a)
    }
    // Igual que en DetalleAlbaran.jsx: forzamos que la ventana visible dure
    // al menos un par de ciclos de la animación (0.7s) para que se note.
    const espera = 900 - (Date.now() - inicio)
    if (espera > 0) await new Promise(r => setTimeout(r, espera))
    setDescargando(false)
    cancelarSeleccion()
  }

  const handleEliminar = async () => {
    setEliminando(true)
    try {
      for (const id of seleccionados) {
        await api.delete(`/albaranes/${id}`)
      }
      setConfirmEliminar(false)
      cancelarSeleccion()
      if (refetch) await refetch()
    } finally { setEliminando(false) }
  }

  const handleEnviarACampo = async () => {
    if (!enviarACampoAlbaran) return
    setEnviandoACampo(true)
    try {
      const programadosIds = [...seleccionados].filter(id => {
        const a = albaranes.find(x => x.id === id)
        return a?.estado === 'programado'
      })
      if (programadosIds.length) await enviarACampoAlbaran(programadosIds)
      cancelarSeleccion()
    } finally { setEnviandoACampo(false) }
  }

  const albaranesSeleccionados = () => [...seleccionados].map(id => albaranes.find(x => x.id === id)).filter(Boolean)

  const abrirEditarMasivo = () => {
    setFormMasivo(formMasivoVacio()); setErrorMasivo(''); setPasoEditar('form'); setModalEditar(true)
    if (!opcionesMaterial) {
      api.get('/elementos')
        .then(d => setOpcionesMaterial({ especie: (d?.especie || []).map(e => e.valor), estella: (d?.estella || []).map(e => e.valor) }))
        .catch(() => setOpcionesMaterial({ especie: [], estella: [] }))
    }
  }

  // Un albarán cerrado solo lo puede editar un superadmin (la API también lo impide)
  const editables = () => albaranesSeleccionados().filter(a => esSuperadmin || a.estado !== 'cerrado')

  // Qué se enviará a cada albarán: sin campos que no aplican a su tipo, sin los que
  // ya tienen ese valor y sin cambiar una empresa que ya ha firmado (su firma no se traspasa)
  const planEdicion = () => {
    const cambios = CAMPOS_MASIVOS.filter(k => formMasivo[k])
    const plan = []
    const bloqueados = []  // { a, k } empresa ya firmada
    for (const a of editables()) {
      const campos = {}
      for (const k of cambios) {
        if (SOLO_OP1.has(k) && !esOp1(a)) continue
        const actual = k === 'fecha' ? a.fecha?.slice(0, 10) : a[k]
        if ((actual || '') === formMasivo[k]) continue
        if (EMPRESAS.has(k) && a.firmas?.[k]?.firmado) { bloqueados.push({ a, k }); continue }
        campos[k] = formMasivo[k]
      }
      if (Object.keys(campos).length) plan.push({ a, campos })
    }
    // Por cada empresa que cambia: de qué empresas salen los albaranes y a cuál van
    const movimientos = cambios.filter(k => EMPRESAS.has(k)).map(k => {
      const origen = {}
      for (const { a, campos } of plan) if (k in campos) { const o = a[k] || ''; origen[o] = (origen[o] || 0) + 1 }
      return { k, destino: formMasivo[k], origen: Object.entries(origen) }
    }).filter(m => m.origen.length)
    return { plan, bloqueados, movimientos }
  }

  const ejecutarEdicionMasiva = async () => {
    const { plan } = planEdicion()
    setGuardandoMasivo(true); setErrorMasivo('')
    const errores = []
    try {
      await enTandas(plan, async ({ a, campos }) => {
        try { await api.patch(`/albaranes/${a.id}`, { campos, descripcion: 'Edición múltiple' }) }
        catch (e) { errores.push(`${a.id}: ${e.message}`) }
      })
      if (refetch) await refetch()
      if (errores.length) { setPasoEditar('form'); setErrorMasivo(`No se pudieron actualizar ${errores.length}: ${errores.slice(0, 3).join(' · ')}${errores.length > 3 ? '…' : ''}`); return }
      setModalEditar(false); cancelarSeleccion()
    } finally { setGuardandoMasivo(false) }
  }

  // Si se cambia alguna empresa, antes de aplicar se pide confirmación explícita
  const handleEditarMasivo = () => {
    const { plan, movimientos } = planEdicion()
    if (!plan.length) return
    if (movimientos.length) { setPasoEditar('confirmar'); return }
    ejecutarEdicionMasiva()
  }

  const abrirAnularMasivo = () => { setConMotivo(false); setMotivoMasivo(''); setErrorMasivo(''); setModalAnular(true) }

  const handleAnularMasivo = async () => {
    setAnulandoMasivo(true); setErrorMasivo('')
    let fallos = 0
    try {
      const motivo = conMotivo ? motivoMasivo : ''
      await enTandas(albaranesSeleccionados().filter(ANULABLE), async (a) => {
        try { await api.post(`/albaranes/${a.id}/cancelar`, { motivo }) }
        catch { fallos++ }
      })
      if (refetch) await refetch()
      if (fallos) { setErrorMasivo(`${fallos} no se pudieron anular.`); return }
      setModalAnular(false); cancelarSeleccion()
    } finally { setAnulandoMasivo(false) }
  }

  const empresasByTipo = (tipo) => empresas.filter(e => e.tipo === tipo).map(e => e.nombre)
  const empresasActivas = (tipo) => empresas.filter(e => e.tipo === tipo && e.activo !== false).map(e => e.nombre).sort()
  const instalaciones   = [...new Set([...empresasByTipo('instalacion'),   ...albaranes.map(a => a.instalacion)  ].filter(Boolean))].sort()
  const astilladoras    = [...new Set([...empresasByTipo('astilladora'),   ...albaranes.map(a => a.astilladora)  ].filter(Boolean))].sort()
  const proveedores     = [...new Set([...empresasByTipo('proveedor'),     ...albaranes.map(a => a.proveedor)    ].filter(Boolean))].sort()
  const transportistas  = [...new Set([...empresasByTipo('transportista'), ...albaranes.map(a => a.transportista)].filter(Boolean))].sort()

  // Opciones de los filtros avanzados, sacadas de los propios albaranes
  const valoresDe = (campo) => [...new Set(albaranes.map(a => a[campo]).filter(Boolean))].sort()
  const tiposBiomasa = valoresDe('tipoBiomasa')
  const especies     = valoresDe('especie')
  const estellas     = valoresDe('estella')
  const tiposOp      = [...new Set(albaranes.map(a => a.tipo?.split(' — ')[0]).filter(Boolean))].sort()
    .map(op => ({ value: op, label: albaranes.find(a => a.tipo?.startsWith(op))?.tipo || op }))
  const nombresDocs  = [...new Set([...TIPOS_DOC, ...albaranes.flatMap(a => Object.keys(a.docs || {}))])].sort()
  const opcionesDocs = [
    { value: DOCS_COMPLETA,   label: 'Documentación completa' },
    { value: DOCS_INCOMPLETA, label: 'Falta documentación' },
    { value: DOCS_TICKET_SI,  label: 'Con ticket de pesada' },
    { value: DOCS_TICKET_NO,  label: 'Sin ticket de pesada' },
    ...nombresDocs.map(n => ({ value: n, label: `Con ${n}` })),
  ]

  const filtrados = useMemo(() => albaranes.filter(a => {
    if (!enVista(vista, a)) return false
    if (busqueda) {
      const q = busqueda.toLowerCase()
      const hay = [a.id, a.proveedor, a.astilladora, a.transportista, a.instalacion, a.especie, a.estella, a.origen, a.permiso]
        .join(' ').toLowerCase()
      if (!hay.includes(q)) return false
    }
    if (filtroInstalacion.length   && !filtroInstalacion.includes(a.instalacion))   return false
    if (filtroAstilladora.length   && !filtroAstilladora.includes(a.astilladora))   return false
    if (filtroProveedor.length     && !filtroProveedor.includes(a.proveedor))     return false
    if (filtroTransportista.length && !filtroTransportista.includes(a.transportista)) return false
    if (filtroEstado.length        && !filtroEstado.includes(a.estado))        return false
    if (filtroFechaDesde    && a.fecha         <  filtroFechaDesde)     return false
    if (filtroFechaHasta    && a.fecha         >  filtroFechaHasta)     return false
    if (filtroBiomasa.length && !filtroBiomasa.includes(a.tipoBiomasa)) return false
    if (filtroEspecie.length && !filtroEspecie.includes(a.especie))     return false
    if (filtroEstella.length && !filtroEstella.includes(a.estella))     return false
    if (filtroTipoOp.length  && !filtroTipoOp.some(op => a.tipo?.startsWith(op))) return false
    if (filtroHumedad.length) {
      const tiene = a.pesada?.humedad != null
      if (!filtroHumedad.includes(tiene ? 'con' : 'pendiente')) return false
    }
    if (filtroPesoMin || filtroPesoMax) {
      const neto = pesoNeto(a)
      if (neto == null) return false
      // Los filtros se escriben en toneladas, como la columna Peso neto
      if (filtroPesoMin && neto < Number(filtroPesoMin) * 1000) return false
      if (filtroPesoMax && neto > Number(filtroPesoMax) * 1000) return false
    }
    if (filtroDocs.length) {
      const docs = Object.entries(a.docs || {})
      const completa = docs.length > 0 && docs.every(([, d]) => d.adjunto)
      for (const f of filtroDocs) {
        const ticket = !!a.pesada?.ticketAdjunto
        if      (f === DOCS_COMPLETA)   { if (!completa) return false }
        else if (f === DOCS_INCOMPLETA) { if (completa)  return false }
        else if (f === DOCS_TICKET_SI)  { if (!ticket)   return false }
        else if (f === DOCS_TICKET_NO)  { if (ticket)    return false }
        else if (!a.docs?.[f]?.adjunto) return false
      }
    }
    return true
  }), [albaranes, vista, busqueda, filtroInstalacion, filtroAstilladora, filtroProveedor, filtroTransportista, filtroEstado, filtroFechaDesde, filtroFechaHasta,
       filtroDocs, filtroBiomasa, filtroEspecie, filtroEstella, filtroTipoOp, filtroHumedad, filtroPesoMin, filtroPesoMax])

  // Resetear página al cambiar filtros
  useAlCambiar(() => { setPagina(1) }, [vista, busqueda, filtroInstalacion, filtroAstilladora, filtroProveedor, filtroTransportista, filtroEstado, filtroFechaDesde, filtroFechaHasta,
    filtroDocs, filtroBiomasa, filtroEspecie, filtroEstella, filtroTipoOp, filtroHumedad, filtroPesoMin, filtroPesoMax])

  const totalPaginas = Math.ceil(filtrados.length / POR_PAGINA)
  const paginados    = filtrados.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA)
  const todosMarcados = filtrados.length > 0 && filtrados.every(a => seleccionados.has(a.id))

  const exportarExcel = async () => {
    let ExcelJS
    try {
      ExcelJS = await cargarExcelJS()
    } catch {
      alert('No se ha podido cargar el exportador de Excel. Recarga la página e inténtalo de nuevo.')
      return
    }
    const wb = new ExcelJS.Workbook()
    wb.creator = 'Comsa Service'
    const ws = wb.addWorksheet('Albaranes', { views: [{ state: 'frozen', ySplit: 1 }] })
    ws.columns = [
      { key: 'fecha',       header: 'Fecha',              width: 13 },
      { key: 'id',          header: 'Nº Albarán',         width: 13 },
      { key: 'origen',      header: 'Origen',             width: 32 },
      { key: 'permiso',     header: 'Permiso / Ref.',     width: 20 },
      { key: 'instalacion', header: 'Instalación',        width: 26 },
      { key: 'proveedor',   header: 'Proveedor',          width: 22 },
      { key: 'astilladora', header: 'Astilladora',        width: 22 },
      { key: 'transportista',header:'Transportista',      width: 22 },
      { key: 'ast_mat',     header: 'Matr. astilladora',  width: 17 },
      { key: 'tractora',    header: 'Matrícula tractora', width: 17 },
      { key: 'remolque',    header: 'Matrícula remolque', width: 17 },
      { key: 'chofer',      header: 'Chófer',             width: 16 },
      { key: 'especie',     header: 'Especie',            width: 14 },
      { key: 'biomasa',     header: 'Tipo biomasa',       width: 18 },
      { key: 'estella',     header: 'Estella',            width: 18 },
      { key: 'sure',        header: 'SURE',               width: 7  },
      { key: 'pefc',        header: 'PEFC',               width: 7  },
      { key: 'bruto',       header: 'Peso bruto (kg)',    width: 16 },
      { key: 'tara',        header: 'Tara (kg)',          width: 13 },
      { key: 'neto_kg',     header: 'Peso neto (kg)',     width: 16 },
      { key: 'neto_t',      header: 'Peso neto (t)',      width: 14 },
      { key: 'humedad',     header: 'Humedad (%)',        width: 13 },
      { key: 'estado',      header: 'Estado',             width: 22 },
      { key: 'obs',         header: 'Observaciones',      width: 34 },
    ]
    const headerRow = ws.getRow(1)
    headerRow.height = 22
    headerRow.eachCell(cell => {
      cell.fill   = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D9E75' } }
      cell.font   = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11, name: 'Calibri' }
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: false }
      cell.border = { bottom: { style: 'medium', color: { argb: 'FF0F6E56' } } }
    })
    ws.autoFilter = { from: 'A1', to: { row: 1, column: ws.columns.length } }
    filtrados.forEach((a, i) => {
      const certs    = Array.isArray(a.certificacion) ? a.certificacion : (a.certificacion ? a.certificacion.split(',') : [])
      const pesoNeto = a.pesada.entrada && a.pesada.salida ? a.pesada.entrada - a.pesada.salida : null
      const esPar    = i % 2 === 0
      const row = ws.addRow({
        fecha: a.fecha?.slice(0,10).split('-').reverse().join('/'),
        id: a.id, origen: a.origen||'', permiso: a.permiso||'',
        instalacion: a.instalacion||'', proveedor: a.proveedor||'',
        astilladora: a.astilladora||'', transportista: a.transportista||'',
        ast_mat: a.matriculaAstilladora||'',
        tractora: a.matriculaTractora||'', remolque: a.matriculaRemolque||'',
        chofer: a.chofer||'', especie: a.especie||'', biomasa: a.tipoBiomasa||'', estella: a.estella||'',
        sure: certs.includes('SURE') ? '✓' : '',
        pefc: certs.includes('PEFC') ? '✓' : '',
        bruto: a.pesada.entrada??'', tara: a.pesada.salida??'',
        neto_kg: pesoNeto??'',
        neto_t: pesoNeto != null ? Number((pesoNeto/1000).toFixed(3)) : '',
        humedad: a.pesada.humedad??'', estado: a.estado||'', obs: a.observaciones||'',
      })
      row.height = 18
      const bgColor = esPar ? 'FFFFFFFF' : 'FFF4FAF7'
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } }
        cell.font = { size: 10, name: 'Calibri' }
        cell.alignment = { vertical: 'middle' }
        cell.border = { bottom: { style: 'hair', color: { argb: 'FFD1D5DB' } } }
      })
      ;['sure','pefc'].forEach(key => {
        const col = ws.columns.findIndex(c => c.key === key) + 1
        const cell = row.getCell(col)
        cell.alignment = { vertical: 'middle', horizontal: 'center' }
        if (cell.value === '✓') cell.font = { size: 12, bold: true, color: { argb: 'FF1D9E75' }, name: 'Calibri' }
      })
      ;['bruto','tara','neto_kg','neto_t','humedad'].forEach(key => {
        const col = ws.columns.findIndex(c => c.key === key) + 1
        row.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' }
      })
    })
    const buffer = await wb.xlsx.writeBuffer()
    const blob   = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url    = URL.createObjectURL(blob)
    const link   = document.createElement('a')
    link.href = url; link.download = `comsa_albaranes_${new Date().toISOString().split('T')[0]}.xlsx`
    link.click(); URL.revokeObjectURL(url)
  }

  const limpiarFiltros = () => {
    setBusqueda(''); setFiltroInstalacion([]); setFiltroAstilladora([])
    setFiltroProveedor([]); setFiltroTransportista([])
    setFiltroEstado([]); setFiltroFechaDesde(''); setFiltroFechaHasta('')
    setFiltroDocs([]); setFiltroBiomasa([]); setFiltroEspecie([]); setFiltroEstella([])
    setFiltroTipoOp([]); setFiltroHumedad([]); setFiltroPesoMin(''); setFiltroPesoMax('')
  }

  const numAvanzados = [filtroDocs, filtroBiomasa, filtroEspecie, filtroEstella, filtroTipoOp, filtroHumedad].filter(f => f.length).length
    + (filtroPesoMin || filtroPesoMax ? 1 : 0)
  const hayFiltros = !!(busqueda || filtroInstalacion.length || filtroAstilladora.length || filtroProveedor.length || filtroTransportista.length || filtroEstado.length || filtroFechaDesde || filtroFechaHasta || numAvanzados)
  // Al filtrar, la página conserva el scroll en vez de saltar hacia arriba
  useScrollEstable(raizRef, `${filtrados.length}|${pagina}`)
  // Al volver del detalle de un albarán: misma posición de scroll que al salir
  useScrollSesion(RAIZ_SESION, albaranes.length > 0)
  // Si al volver hay menos resultados que antes, no quedarse en una página vacía
  useEffect(() => { if (totalPaginas > 0 && pagina > totalPaginas) setPagina(totalPaginas) }, [totalPaginas, pagina])
  const conteoVistas = Object.fromEntries(VISTAS.map(v => [v.val, albaranes.filter(a => enVista(v.val, a)).length]))
  const ADJETIVO = { activos: 'activos', cerrados: 'finalizados', rechazados: 'rechazados' }
  const mensajeVacio = hayFiltros ? 'No hay albaranes con los filtros seleccionados'
    : ADJETIVO[vista] ? `No hay albaranes ${ADJETIVO[vista]} actualmente` : 'No hay albaranes actualmente'

  return (
    <div className="historial-page" ref={raizRef}>
      <PdfLoadingOverlay show={descargando} texto="Generando PDFs..." />
      <div className="page-header">
        <div className="historial-cabecera" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16}}>
          <div>
            <div className="page-title">Albaranes</div>
            <div className="page-sub historial-sub">
              {filtrados.length} {filtrados.length === 1 ? 'albarán' : 'albaranes'}
              {/* Fuera de la barra de filtros para que al aparecer no la haga crecer */}
              {hayFiltros && <button className="list-clear-filtros" onClick={limpiarFiltros}>× Limpiar filtros</button>}
            </div>
          </div>
          <div className="historial-acciones">
            <button className="btn" onClick={exportarExcel} title="Exporta los albaranes filtrados">
              <FileSpreadsheet size={15} /> Exportar Excel
            </button>
            <button className="btn btn-primary" onClick={() => navigate('/nuevo')}>
              <Plus size={16} /> Nuevo albarán
            </button>
          </div>
        </div>
      </div>

      <div className="historial-content">
        <div className="card" style={{padding:0, overflow:'clip'}}>
          {/* Pestañas: en marcha / terminados / rechazados / todos */}
          <div className="historial-tabs" role="tablist">
            {VISTAS.map(v => (
              <button key={v.val} role="tab" aria-selected={vista === v.val}
                className={`historial-tab${vista === v.val ? ' activa' : ''}`}
                onClick={() => { setVista(v.val); setFiltroEstado([]) }}>
                {v.label} <span className="historial-tab-num">{conteoVistas[v.val]}</span>
              </button>
            ))}
          </div>
          {/* Filtros — cabecera de la misma tarjeta que la tabla */}
          <div className="filters-bar historial-filtros">
            {/* Primero, sobre la columna de casillas: activa/desactiva el modo selección.
                Misma etiqueta en ambos estados para que la barra no se reordene. */}
            <button type="button" className={`btn mas-filtros-btn seleccionar-btn${seleccionando ? ' activo' : ''}`}
              onClick={() => seleccionando ? cancelarSeleccion() : setSeleccionando(true)} aria-pressed={seleccionando}
              title={seleccionando ? 'Salir del modo selección' : 'Seleccionar varios albaranes'}>
              {seleccionando ? <X size={13} /> : <ListChecks size={13} />} Seleccionar
            </button>
            <div className="search-field">
              <Search size={14} className="search-field-icon" />
              <input type="text" className="search-field-input" placeholder="Buscar por ID, empresa, especie, origen..." value={busqueda} onChange={e => setBusqueda(e.target.value)} />
            </div>
            <FilterSelect label="Proveedor"     value={filtroProveedor}     onChange={setFiltroProveedor}     options={proveedores} />
            <FilterSelect label="Astilladora"   value={filtroAstilladora}   onChange={setFiltroAstilladora}   options={astilladoras} />
            <FilterSelect label="Transportista" value={filtroTransportista} onChange={setFiltroTransportista} options={transportistas} />
            <FilterSelect label="Instalación"   value={filtroInstalacion}   onChange={setFiltroInstalacion}   options={instalaciones} />
            <FilterSelect label="Estado"        value={filtroEstado}        onChange={setFiltroEstado}
              options={[
                { value: 'programado',        label: 'Programado' },
                { value: 'pendiente_campo',   label: 'Pendiente campo' },
                { value: 'pendiente_oficina', label: 'Pendiente oficina' },
                { value: 'humedad_pendiente', label: 'Humedad pendiente' },
                { value: 'cerrado',           label: 'Cerrado' },
                { value: 'rechazado_campo_astilladora', label: 'No gestionado · Astilladora' },
                { value: 'rechazado_campo_instalacion', label: 'No gestionado · Instalación' },
                { value: 'cancelado',         label: 'Anulado' },
              ].filter(o => enVista(vista, { estado: o.value }))} />
            <div className={`date-range${filtroFechaDesde || filtroFechaHasta ? ' is-active' : ''}`}>
              <div className="date-range-field">
                <span>Desde</span>
                <input type="date" value={filtroFechaDesde} onChange={e => setFiltroFechaDesde(e.target.value)} />
              </div>
              <div className="date-range-sep" />
              <div className="date-range-field">
                <span>Hasta</span>
                <input type="date" value={filtroFechaHasta} onChange={e => setFiltroFechaHasta(e.target.value)} />
              </div>
            </div>
            <button type="button" className={`btn mas-filtros-btn${masFiltros || numAvanzados ? ' activo' : ''}`}
              onClick={() => setMasFiltros(v => !v)} aria-expanded={masFiltros}>
              <SlidersHorizontal size={13} /> Más filtros{numAvanzados > 0 && ` · ${numAvanzados}`}
            </button>
          </div>

          {(masFiltros || numAvanzados > 0) && (
            <div className="historial-filtros historial-filtros-mas">
              {/* Material */}
              <FilterSelect label="Tipo operación" value={filtroTipoOp}  onChange={setFiltroTipoOp}  options={tiposOp} />
              <FilterSelect label="Tipo biomasa"   value={filtroBiomasa} onChange={setFiltroBiomasa} options={tiposBiomasa} />
              <FilterSelect label="Especie"        value={filtroEspecie} onChange={setFiltroEspecie} options={especies} />
              <FilterSelect label="Estella"        value={filtroEstella} onChange={setFiltroEstella} options={estellas} />
              {/* Control: peso, humedad y papeles */}
              <div className={`date-range peso-range${filtroPesoMin || filtroPesoMax ? ' is-active' : ''}`} title="Peso neto en toneladas">
                <span className="peso-range-label">Toneladas</span>
                <div className="date-range-sep" />
                <div className="date-range-field">
                  <input type="number" min="0" step="0.1" inputMode="decimal" placeholder="Mín." aria-label="Peso neto mínimo en toneladas" value={filtroPesoMin} onChange={e => setFiltroPesoMin(e.target.value)} />
                </div>
                <span className="peso-range-guion">—</span>
                <div className="date-range-field">
                  <input type="number" min="0" step="0.1" inputMode="decimal" placeholder="Máx." aria-label="Peso neto máximo en toneladas" value={filtroPesoMax} onChange={e => setFiltroPesoMax(e.target.value)} />
                </div>
              </div>
              <FilterSelect label="Humedad"        value={filtroHumedad} onChange={setFiltroHumedad}
                options={[{ value: 'con', label: 'Analizada' }, { value: 'pendiente', label: 'Pendiente de análisis' }]} />
              <FilterSelect label="Documentación"  value={filtroDocs}    onChange={setFiltroDocs}    options={opcionesDocs} />
            </div>
          )}

          <div className={`historial-tabla-wrap${tablaDesborda ? ' desborda' : ''}`} ref={tablaWrapRef}>
          <table className="data-table historial-table">
            <thead>
              <tr>
                {seleccionando && (
                  <th className="col-check">
                    <input type="checkbox" checked={todosMarcados} onChange={toggleTodos}
                      ref={el => { if (el) el.indeterminate = seleccionados.size > 0 && !todosMarcados }}
                      title={todosMarcados ? 'Quitar selección' : `Seleccionar los ${filtrados.length} albaranes filtrados`}
                      aria-label="Seleccionar todos" disabled={filtrados.length === 0} />
                  </th>
                )}
                {/* Anchos fijos por columna (Historial.css): no dependen de las filas visibles */}
                <th className="col-id">Nº albarán</th>
                <th className="col-fecha">Fecha</th>
                <th className="col-texto">Proveedor</th>
                <th className="col-texto col-opcional">Astilladora</th>
                <th className="col-texto col-opcional">Transportista</th>
                <th className="col-texto">Instalación</th>
                <th className="col-especie">Especie</th>
                <th className="col-estella">Estella</th>
                <th className="col-peso" style={{textAlign:'right'}}>Peso neto</th>
                <th className="col-hum" style={{textAlign:'right'}}>Humedad</th>
                <th className="col-estado">Estado</th>
                <th className="col-firmas">Firmas</th>
                {esSuperadmin && <th className="col-borrar" style={{padding:'10px 4px'}}></th>}
              </tr>
            </thead>
            <tbody>
              {filtrados.length === 0 ? (
                <tr><td colSpan={(seleccionando ? 1 : 0) + 12 + (esSuperadmin ? 1 : 0)} className="empty-state">{mensajeVacio}</td></tr>
              ) : paginados.map(a => (
                <tr key={a.id} onClick={() => seleccionando ? toggleSeleccion(a.id) : navigate(`/albaran/${a.id}`)}
                  className={seleccionados.has(a.id) ? 'fila-marcada' : undefined} style={{cursor:'pointer'}}>
                  {/* En modo selección toda la fila marca/desmarca; la casilla solo refleja el estado */}
                  {seleccionando && (
                    <td className="col-check">
                      <input type="checkbox" checked={seleccionados.has(a.id)} readOnly tabIndex={-1} aria-label={`Seleccionar albarán ${a.id}`} />
                    </td>
                  )}
                  <td className="row-id col-id">
                    {a.id}
                    {a.permiso && <div className="row-permiso" title={`Permiso: ${a.permiso}`}>{a.permiso}</div>}
                  </td>
                  <td className="col-fecha">{a.fecha?.slice(0,10).split('-').reverse().join('/')}</td>
                  <td className="col-texto col-prov">{a.proveedor}</td>
                  <td className="col-texto col-opcional">{a.astilladora}</td>
                  <td className="col-texto col-opcional">{a.transportista}</td>
                  <td className="col-texto col-inst">{a.instalacion}</td>
                  <td className="col-especie">{a.especie}</td>
                  <td className="col-estella">{a.estella}</td>
                  <td className="col-peso" style={{textAlign:'right'}}>{a.pesada.entrada && a.pesada.salida ? ((a.pesada.entrada-a.pesada.salida)/1000).toFixed(1)+' t' : <span style={{color:'var(--gray-300)'}}>—</span>}</td>
                  <td className="col-hum" style={{textAlign:'right'}}>{a.pesada.humedad != null ? `${a.pesada.humedad}%` : <span style={{color:'var(--gray-300)'}}>—</span>}</td>
                  <td className="col-estado" style={{whiteSpace:'nowrap'}}>
                    <Badge estado={a.estado} />
                    {a.solicitaRevision && <span title="Solicitud de revisión desde campo" style={{marginLeft:6,color:'#d97706',fontSize:13,verticalAlign:'middle'}}>⚠</span>}                  </td>
                  <td className="col-firmas"><FirmaSteps firmas={a.firmas} estado={a.estado} /></td>
                  {esSuperadmin && (
                    <td className="col-borrar" style={{width:36,padding:'4px',textAlign:'center'}} onClick={e => e.stopPropagation()}>
                      <button
                        style={{background:'none',border:'none',cursor:'pointer',padding:4,color:'var(--gray-300)',display:'inline-flex',alignItems:'center'}}
                        onClick={() => setConfirmBorrarFila(a.id)}
                        title="Borrar albarán"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          </div>

          {/* Paginación — pie de la misma tarjeta, no un bloque aparte */}
          {totalPaginas > 1 && (
            <div className="list-pagination">
              <div className="list-pagination-info">
                Mostrando {(pagina-1)*POR_PAGINA+1}–{Math.min(pagina*POR_PAGINA, filtrados.length)} de {filtrados.length}
              </div>
              <div className="list-pagination-pages">
                <button className="btn" disabled={pagina===1} onClick={() => setPagina(1)}>«</button>
                <button className="btn" disabled={pagina===1} onClick={() => setPagina(p => p-1)}>‹</button>
                {Array.from({length:Math.min(5,totalPaginas)}, (_, i) => {
                  const inicio = Math.max(1, Math.min(pagina-2, totalPaginas-4))
                  const p = inicio + i
                  if (p > totalPaginas) return null
                  return (
                    <button key={p} className={`btn${p===pagina?' btn-primary':''}`} onClick={() => setPagina(p)}>
                      {p}
                    </button>
                  )
                })}
                <button className="btn" disabled={pagina===totalPaginas} onClick={() => setPagina(p => p+1)}>›</button>
                <button className="btn" disabled={pagina===totalPaginas} onClick={() => setPagina(totalPaginas)}>»</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Pill flotante de acciones masivas — posición fija, no afecta al layout */}
      {seleccionados.size > 0 && (
        <div style={{position:'fixed',bottom:28,left:'50%',transform:'translateX(-50%)',display:'flex',alignItems:'center',gap:6,padding:'10px 16px',background:'var(--gray-900)',borderRadius:10,boxShadow:'0 8px 32px rgba(0,0,0,0.28)',zIndex:200,whiteSpace:'nowrap'}}>
          <span style={{fontSize:13,fontWeight:600,color:'rgba(255,255,255,0.75)',marginRight:6}}>{seleccionados.size} seleccionados</span>
          {!todosMarcados && (
            <button onClick={seleccionarTodos}
              style={{display:'inline-flex',alignItems:'center',gap:5,padding:'6px 12px',borderRadius:5,border:'1px solid rgba(255,255,255,0.15)',background:'transparent',color:'#fff',fontSize:12,fontWeight:500,cursor:'pointer'}}>
              Todos ({filtrados.length})
            </button>
          )}
          {[...seleccionados].some(id => albaranes.find(x => x.id === id)?.estado === 'programado') && (
            <button onClick={handleEnviarACampo} disabled={enviandoACampo}
              style={{display:'inline-flex',alignItems:'center',gap:5,padding:'6px 12px',borderRadius:5,border:'1px solid rgba(29,158,117,0.5)',background:'rgba(29,158,117,0.2)',color:'#6ee7c7',fontSize:12,fontWeight:500,cursor:'pointer',opacity:enviandoACampo?0.6:1}}>
              <Send size={13}/> {enviandoACampo ? 'Enviando...' : 'Enviar a campo'}
            </button>
          )}
          <button onClick={abrirEditarMasivo}
            style={{display:'inline-flex',alignItems:'center',gap:5,padding:'6px 12px',borderRadius:5,border:'1px solid rgba(255,255,255,0.15)',background:'rgba(255,255,255,0.1)',color:'#fff',fontSize:12,fontWeight:500,cursor:'pointer'}}>
            <Pencil size={13}/> Editar
          </button>
          {[...seleccionados].some(id => ANULABLE(albaranes.find(x => x.id === id))) && (
            <button onClick={abrirAnularMasivo}
              style={{display:'inline-flex',alignItems:'center',gap:5,padding:'6px 12px',borderRadius:5,border:'1px solid rgba(255,255,255,0.15)',background:'rgba(255,255,255,0.1)',color:'#fdba74',fontSize:12,fontWeight:500,cursor:'pointer'}}>
              <Ban size={13}/> Anular
            </button>
          )}
          <button onClick={() => setModalAdjuntar(true)}
            style={{display:'inline-flex',alignItems:'center',gap:5,padding:'6px 12px',borderRadius:5,border:'1px solid rgba(255,255,255,0.15)',background:'rgba(255,255,255,0.1)',color:'#fff',fontSize:12,fontWeight:500,cursor:'pointer'}}>
            <Upload size={13}/> Adjuntar doc
          </button>
          <button onClick={handleDescargarPDFs} disabled={descargando}
            style={{display:'inline-flex',alignItems:'center',gap:5,padding:'6px 12px',borderRadius:5,border:'1px solid rgba(255,255,255,0.15)',background:'rgba(255,255,255,0.1)',color:'#fff',fontSize:12,fontWeight:500,cursor:'pointer',opacity:descargando?0.6:1}}>
            <Download size={13}/> {descargando ? 'Descargando...' : 'PDFs'}
          </button>
          {esSuperadmin && (
            <button onClick={() => setConfirmEliminar(true)}
              style={{display:'inline-flex',alignItems:'center',gap:5,padding:'6px 12px',borderRadius:5,border:'1px solid rgba(231,75,74,0.4)',background:'rgba(231,75,74,0.15)',color:'#ff8080',fontSize:12,fontWeight:500,cursor:'pointer'}}>
              <Trash2 size={13}/> Eliminar
            </button>
          )}
          <button onClick={cancelarSeleccion}
            style={{display:'inline-flex',alignItems:'center',gap:4,padding:'6px 10px',borderRadius:5,border:'1px solid rgba(255,255,255,0.15)',background:'transparent',color:'rgba(255,255,255,0.5)',fontSize:12,cursor:'pointer',marginLeft:4}}>
            × Cancelar
          </button>
        </div>
      )}

      {/* Modal adjuntar documento */}
      {modalAdjuntar && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:200,padding:20}}>
          <div style={{background:'#fff',borderRadius:'var(--radius-xl)',padding:28,width:'100%',maxWidth:400,boxShadow:'0 20px 60px rgba(0,0,0,0.15)'}}>
            <div style={{fontSize:16,fontWeight:600,marginBottom:16}}>Adjuntar documento a {seleccionados.size} albaranes</div>
            <div style={{marginBottom:12}}>
              <label style={{fontSize:12,fontWeight:600,color:'var(--gray-600)',display:'block',marginBottom:6}}>Tipo de documento</label>
              <select value={docTipo} onChange={e => setDocTipo(e.target.value)} style={{width:'100%'}}>
                <option value="">Selecciona tipo...</option>
                {TIPOS_DOC.map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div style={{marginBottom:20}}>
              <label style={{fontSize:12,fontWeight:600,color:'var(--gray-600)',display:'block',marginBottom:6}}>Fichero</label>
              <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e => setDocFichero(e.target.files[0])} />
              {docFichero && <div style={{fontSize:11,color:'var(--gray-500)',marginTop:4}}>{docFichero.name}</div>}
            </div>
            <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
              <button className="btn" onClick={() => { setModalAdjuntar(false); setDocTipo(''); setDocFichero(null) }}>Cancelar</button>
              <button className="btn btn-primary" disabled={!docTipo || !docFichero || adjuntando} onClick={handleAdjuntarDoc}>
                {adjuntando ? 'Adjuntando...' : `Adjuntar a ${seleccionados.size} albaranes`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal edición múltiple: Fecha → Estella. Vacío = sin cambios */}
      {modalEditar && (() => {
        const ed = editables()
        const omitidos = seleccionados.size - ed.length
        const sinOp1 = ed.filter(a => !esOp1(a)).length
        const tocaOp1 = !!(formMasivo.astilladora || formMasivo.transportista)
        const { plan, bloqueados, movimientos } = planEdicion()
        const set = (k, v) => setFormMasivo(f => ({ ...f, [k]: v }))
        const confirmando = pasoEditar === 'confirmar'
        const nAlb = (n) => `${n} ${n === 1 ? 'albarán' : 'albaranes'}`
        const opciones = {
          proveedor: empresasActivas('proveedor'), astilladora: empresasActivas('astilladora'),
          transportista: empresasActivas('transportista'), instalacion: empresasActivas('instalacion'),
          especie: opcionesMaterial?.especie?.length ? opcionesMaterial.especie : especies,
          estella: opcionesMaterial?.estella?.length ? opcionesMaterial.estella : estellas,
        }
        return (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',display:'flex',justifyContent:'center',zIndex:200,padding:20,overflowY:'auto',overscrollBehavior:'contain'}}>
          {/* Sin overflow propio: si no, recorta los desplegables. El scroll, si hace falta, lo hace el fondo */}
          <div className="masivo-modal" data-sf-limite style={{background:'#fff',borderRadius:'var(--radius-xl)',padding:28,width:'100%',maxWidth:440,boxShadow:'0 20px 60px rgba(0,0,0,0.15)',margin:'auto 0',height:'fit-content'}}>
            {confirmando ? (<>
            {/* Confirmación del cambio de empresa: de X a Y */}
            <div style={{fontSize:16,fontWeight:600,marginBottom:12}}>¿Seguro que quieres cambiar de empresa {plan.length === 1 ? 'este albarán' : `estos ${plan.length} albaranes`}?</div>
            {movimientos.map(m => (
              <div key={m.k} className="masivo-movimiento">
                <div className="masivo-label">{ETIQUETA_CAMPO[m.k]}</div>
                {m.origen.map(([o, n]) => (
                  <div key={o}>Quitar {nAlb(n)} de <strong>{o || `sin ${ETIQUETA_CAMPO[m.k].toLowerCase()}`}</strong> y {n === 1 ? 'pasarlo' : 'pasarlos'} a <strong>{m.destino}</strong></div>
                ))}
              </div>
            ))}
            <ul className="masivo-consecuencias">
              <li>Dejarán de verse en el panel y en los avisos de la empresa anterior.</li>
              <li>Su firma pendiente pasa a la nueva empresa.</li>
              <li>El enlace de campo actual dejará de funcionar; se genera uno nuevo.</li>
              <li>Cada cambio queda registrado en la actividad del albarán y en auditoría.</li>
            </ul>
            {bloqueados.length > 0 && (
              <p className="masivo-nota">{nAlb(bloqueados.length)} no cambia{bloqueados.length === 1 ? '' : 'n'} de empresa porque esa empresa ya ha firmado: {bloqueados.slice(0, 5).map(b => b.a.id).join(', ')}{bloqueados.length > 5 ? '…' : ''}.</p>
            )}
            {errorMasivo && <p className="masivo-nota masivo-error">{errorMasivo}</p>}
            <div style={{display:'flex',gap:8,justifyContent:'flex-end',marginTop:20}}>
              <button className="btn" onClick={() => setPasoEditar('form')} disabled={guardandoMasivo}>Volver</button>
              <button className="btn btn-primary" disabled={guardandoMasivo} onClick={ejecutarEdicionMasiva}>
                {guardandoMasivo ? 'Guardando...' : 'Sí, cambiar'}
              </button>
            </div>
            </>) : (<>
            <div style={{fontSize:16,fontWeight:600,marginBottom:4}}>Editar {nAlb(ed.length)}</div>
            <p style={{fontSize:13,color:'var(--gray-500)',margin:'0 0 16px'}}>Solo se cambian los campos que rellenes; el resto se mantiene como está.</p>
            {CAMPOS_MASIVOS.map(k => (
              <div key={k} className="masivo-campo">
                <label className="masivo-label">{ETIQUETA_CAMPO[k]}</label>
                {k === 'fecha'
                  ? <input type="date" className="masivo-input" value={formMasivo.fecha} onChange={e => set('fecha', e.target.value)} />
                  : <SelectField value={formMasivo[k]} onChange={v => set(k, v)} options={opciones[k]} placeholder="Sin cambios" clearable />}
              </div>
            ))}
            {(omitidos > 0 || (sinOp1 > 0 && tocaOp1) || bloqueados.length > 0) && (
              <p className="masivo-nota">
                {omitidos > 0 && <>{omitidos} {omitidos === 1 ? 'está cerrado y no se modificará' : 'están cerrados y no se modificarán'}. </>}
                {sinOp1 > 0 && tocaOp1 && <>Astilladora y transportista no se aplican a {sinOp1 === 1 ? 'el de' : `los ${sinOp1} de`} Opción 2. </>}
                {bloqueados.length > 0 && <>{nAlb(bloqueados.length)} no cambia{bloqueados.length === 1 ? '' : 'n'} de empresa porque ya está firmado por la actual.</>}
              </p>
            )}
            {CAMPOS_MASIVOS.some(k => formMasivo[k]) && !plan.length && (
              <p className="masivo-nota">Los albaranes seleccionados ya tienen esos valores.</p>
            )}
            {errorMasivo && <p className="masivo-nota masivo-error">{errorMasivo}</p>}
            <div style={{display:'flex',gap:8,justifyContent:'flex-end',marginTop:20}}>
              <button className="btn" onClick={() => setModalEditar(false)} disabled={guardandoMasivo}>Cancelar</button>
              <button className="btn btn-primary" disabled={!plan.length || guardandoMasivo} onClick={handleEditarMasivo}>
                {guardandoMasivo ? 'Guardando...' : movimientos.length ? 'Continuar' : 'Aplicar cambios'}
              </button>
            </div>
            </>)}
          </div>
        </div>
        )
      })()}

      {/* Modal anulación múltiple: el motivo es opcional y queda plegado */}
      {modalAnular && (() => {
        const anulables = albaranesSeleccionados().filter(ANULABLE)
        const omitidos  = seleccionados.size - anulables.length
        return (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:200,padding:20}}>
          <div style={{background:'#fff',borderRadius:'var(--radius-xl)',padding:28,width:'100%',maxWidth:400,boxShadow:'0 20px 60px rgba(0,0,0,0.15)'}}>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
              <Ban size={20} color='var(--orange-700)' />
              <span style={{fontSize:16,fontWeight:600}}>Anular {anulables.length} {anulables.length === 1 ? 'albarán' : 'albaranes'}</span>
            </div>
            <p style={{fontSize:14,color:'var(--gray-600)',margin:'0 0 12px'}}>
              Quedarán marcados como <em>anulados</em>. Podrán consultarse en Albaranes pero no se podrán firmar.
              {omitidos > 0 && <> {omitidos === 1 ? '1 ya estaba cerrado o anulado y no se toca.' : `${omitidos} ya estaban cerrados o anulados y no se tocan.`}</>}
            </p>
            {conMotivo ? (
              <textarea autoFocus value={motivoMasivo} onChange={e => setMotivoMasivo(e.target.value)}
                placeholder="Motivo común para todos (opcional)" rows={2} className="masivo-motivo" />
            ) : (
              <button type="button" className="masivo-enlace" onClick={() => setConMotivo(true)}>+ Añadir motivo</button>
            )}
            {errorMasivo && <p className="masivo-nota masivo-error">{errorMasivo}</p>}
            <div style={{display:'flex',gap:8,justifyContent:'flex-end',marginTop:18}}>
              <button className="btn" onClick={() => setModalAnular(false)} disabled={anulandoMasivo}>Cancelar</button>
              <button className="btn" disabled={anulandoMasivo || !anulables.length}
                style={{background:'var(--orange-400)',color:'#fff',borderColor:'var(--orange-400)',opacity:anulandoMasivo?0.6:1}}
                onClick={handleAnularMasivo}>
                <Ban size={14} /> {anulandoMasivo ? 'Anulando...' : 'Confirmar anulación'}
              </button>
            </div>
          </div>
        </div>
        )
      })()}

      {/* Modal borrar fila individual */}
      {confirmBorrarFila && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:200,padding:20}}>
          <div style={{background:'#fff',borderRadius:'var(--radius-xl)',padding:28,width:'100%',maxWidth:380,boxShadow:'0 20px 60px rgba(0,0,0,0.15)'}}>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
              <Trash2 size={20} color='var(--red-400)' />
              <span style={{fontSize:16,fontWeight:600}}>Borrar albarán</span>
            </div>
            <p style={{fontSize:14,color:'var(--gray-600)',marginBottom:20}}>
              ¿Seguro que quieres borrar el albarán <strong>{confirmBorrarFila}</strong>? Esta acción no se puede deshacer.
            </p>
            <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
              <button className="btn" onClick={() => setConfirmBorrarFila(null)}>Cancelar</button>
              <button
                className="btn"
                style={{background:'var(--red-400)',color:'#fff',borderColor:'var(--red-400)'}}
                onClick={async () => {
                  if (borrarAlbaran) await borrarAlbaran(confirmBorrarFila)
                  setConfirmBorrarFila(null)
                }}
              >
                <Trash2 size={14} /> Borrar definitivamente
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal confirmar eliminar */}
      {confirmEliminar && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:200,padding:20}}>
          <div style={{background:'#fff',borderRadius:'var(--radius-xl)',padding:28,width:'100%',maxWidth:380,boxShadow:'0 20px 60px rgba(0,0,0,0.15)'}}>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
              <Trash2 size={20} color="var(--red-400)" />
              <span style={{fontSize:16,fontWeight:600}}>Eliminar {seleccionados.size} albaranes</span>
            </div>
            <p style={{fontSize:13,color:'var(--gray-600)',marginBottom:20}}>Esta acción no se puede deshacer.</p>
            <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
              <button className="btn" onClick={() => setConfirmEliminar(false)}>Cancelar</button>
              <button className="btn" style={{background:'var(--red-400)',color:'#fff',borderColor:'var(--red-400)'}} disabled={eliminando} onClick={handleEliminar}>
                {eliminando ? 'Eliminando...' : 'Eliminar todo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
