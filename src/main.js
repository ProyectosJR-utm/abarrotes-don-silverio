import { supabase } from './supabase.js'

const CARRITO_KEY = 'abarrotes_don_silverio_carrito'
const BUCKET_PRODUCTOS = 'productos'
const FALLBACK_IMG = 'https://placehold.co/400x400/eef6fe/1558b0?text=Don+Silverio'
const ESTADOS_PEDIDO = ['aceptado', 'confirmacion de pago', 'pagado', 'entregado', 'cancelado']

let carrito = cargarCarrito()
let productosCache = []
let horariosCache = []
let fotosGaleria = []
let indiceGaleria = 0
let scannerStream = null
let scannerTimer = null
let scannerOrigen = 'pedidos'
let vistaPreviaClienteActiva = false

actualizarContadorCarrito()
ocultarBotonesMercadoPago()

function escHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escJs(val) {
  return String(val ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function normalizarTexto(val) {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

function limpiarTel(tel) {
  return String(tel ?? '').replace(/\D/g, '')
}

function categoriaPrincipal(p) {
  const cat = String(p?.categoria ?? '').trim()
  return cat || 'General'
}

function subcategoriaOpcional(p) {
  return String(p?.subcategoria ?? '').trim()
}

function etiquetaCategoria(p) {
  const mainCat = categoriaPrincipal(p)
  const subCat = subcategoriaOpcional(p)
  return subCat ? `${mainCat} / ${subCat}` : mainCat
}

function extraerImagenes(p) {
  const urls = []
  if (typeof p?.imagen_url === 'string' && p.imagen_url.trim()) {
    urls.push(p.imagen_url.trim())
  }

  if (Array.isArray(p?.imagenes_url)) {
    p.imagenes_url.forEach(u => {
      if (typeof u === 'string' && u.trim() && !urls.includes(u.trim())) urls.push(u.trim())
    })
  } else if (typeof p?.imagenes_url === 'string' && p.imagenes_url.trim()) {
    try {
      const arr = JSON.parse(p.imagenes_url)
      if (Array.isArray(arr)) {
        arr.forEach(u => {
          if (typeof u === 'string' && u.trim() && !urls.includes(u.trim())) urls.push(u.trim())
        })
      }
    } catch {
      p.imagenes_url.split(',').forEach(u => {
        const clean = u.trim()
        if (clean && !urls.includes(clean)) urls.push(clean)
      })
    }
  }

  return urls.length ? urls : [FALLBACK_IMG]
}

function hoyISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function sumarDias(fechaIso, dias = 7) {
  if (!fechaIso) return ''
  const [y, m, d] = String(fechaIso).slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return ''
  const dt = new Date(y, m - 1, d + Number(dias || 0))
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

function nombreDia(fechaIso) {
  if (!fechaIso) return ''
  const [y, m, d] = String(fechaIso).slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return ''
  const dt = new Date(y, m - 1, d)
  const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
  return dias[dt.getDay()] || ''
}

function formatoFechaDia(fechaIso) {
  if (!fechaIso) return 'Por definir'
  const clean = String(fechaIso).slice(0, 10)
  const dia = nombreDia(clean)
  return dia ? `${clean} (${dia})` : clean
}

// ==========================================
// QUITAR OPCIONES DE MERCADO PAGO EN DOM
// ==========================================
function ocultarBotonesMercadoPago() {
  const modalPago = document.getElementById('payment-options-modal')
  if (!modalPago) return
  modalPago.querySelectorAll('button, [role="button"], label').forEach(el => {
    const txt = normalizarTexto(el.textContent || '')
    const attr = normalizarTexto(`${el.id || ''} ${el.getAttribute('onclick') || ''}`)
    if (txt.includes('mercado pago') || txt.includes('mercadopago') || attr.includes('mercado')) {
      el.style.display = 'none'
    }
  })
}

// ==========================================
// VISTA CLIENTE DESDE PANEL DEL DUEÑO
// ==========================================
function asegurarBarraVistaPrevia() {
  let bar = document.getElementById('admin-preview-return-bar')
  if (bar) return bar
  const mainApp = document.getElementById('main-app')
  if (!mainApp) return null
  bar = document.createElement('div')
  bar.id = 'admin-preview-return-bar'
  bar.style.cssText = 'display:none;justify-content:space-between;align-items:center;gap:12px;background:#eef6fe;border:1px solid #b8d1ea;color:#0f2942;padding:10px 14px;border-radius:10px;margin:12px auto;max-width:1160px;font-size:0.88rem;'
  bar.innerHTML = `
    <span><strong>Vista previa como cliente</strong> · Estás viendo la tienda en blanco y azul con tu sesión de dueño activa.</span>
    <button type="button" onclick="volverAPanelDueno()" style="background:#1558b0;color:#ffffff;border:none;padding:7px 12px;border-radius:7px;cursor:pointer;font-weight:bold;font-size:0.82rem;">Volver a Administración</button>
  `
  mainApp.prepend(bar)
  return bar
}

window.verComoCliente = async function() {
  vistaPreviaClienteActiva = true
  if (!localStorage.getItem('silverio_dni')) {
    localStorage.setItem('silverio_dni', 'ADMIN-PREVIEW')
    localStorage.setItem('silverio_nombre', 'Vista Previa Cliente')
  }
  const adminDash = document.getElementById('admin-dashboard')
  const welcome = document.getElementById('welcome-screen')
  const mainApp = document.getElementById('main-app')
  if (adminDash) adminDash.style.display = 'none'
  if (welcome) welcome.style.display = 'none'
  if (mainApp) mainApp.style.display = 'block'

  const badge = document.getElementById('user-badge')
  if (badge) badge.innerText = 'Vista Cliente · Abarrotes don Silverio'

  const bar = asegurarBarraVistaPrevia()
  if (bar) bar.style.display = 'flex'

  carrito = cargarCarrito()
  actualizarContadorCarrito()
  ocultarBotonesMercadoPago()
  iniciarTienda()
}

window.volverAPanelDueno = async function() {
  vistaPreviaClienteActiva = false
  const bar = document.getElementById('admin-preview-return-bar')
  if (bar) bar.style.display = 'none'
  const mainApp = document.getElementById('main-app')
  const adminDash = document.getElementById('admin-dashboard')
  if (mainApp) mainApp.style.display = 'none'
  if (adminDash) adminDash.style.display = 'block'
  await cargarClientesAdmin()
}

// ==========================================
// CARRITO
// ==========================================
function cargarCarrito() {
  try {
    const raw = localStorage.getItem(CARRITO_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function guardarCarrito() {
  localStorage.setItem(CARRITO_KEY, JSON.stringify(carrito))
}

function actualizarContadorCarrito() {
  const el = document.getElementById('cart-count')
  if (el) el.innerText = String(carrito.length)
}

function tieneEntregaSemana() {
  return carrito.some(i => Boolean(i.entregaUnaSemana))
}

function actualizarAvisoSemana() {
  const banner = document.getElementById('cart-week-delay-banner')
  if (!banner) return
  if (tieneEntregaSemana()) {
    banner.style.display = 'block'
    banner.innerText = 'Aviso: hay productos marcados con entrega en +1 semana por disponibilidad.'
  } else {
    banner.style.display = 'none'
  }
}

function calcularSubtotal() {
  return carrito.reduce((acc, item) => acc + Number(item.precio || 0), 0)
}

function recalcularTotal() {
  const total = calcularSubtotal()
  const subEl = document.getElementById('cart-subtotal')
  const totEl = document.getElementById('cart-total')
  if (subEl) subEl.innerText = `$${total} MXN`
  if (totEl) totEl.innerText = `$${total} MXN`
}

window.agregarAlCarrito = function(id, nombre, precio, maxStock = 999, entregaUnaSemana = false) {
  if (Number(maxStock) <= 0) {
    alert(`"${nombre}" está agotado.`)
    return
  }
  const enCarrito = carrito.filter(i => i.id === id).length
  if (enCarrito >= Number(maxStock)) {
    alert(`Solo hay ${maxStock} disponible(s) de "${nombre}".`)
    return
  }
  carrito.push({ id, nombre, precio: Number(precio || 0), entregaUnaSemana: Boolean(entregaUnaSemana) })
  guardarCarrito()
  actualizarContadorCarrito()
  alert(`"${nombre}" agregado al carrito.`)
}

window.eliminarDelCarrito = function(idx) {
  carrito.splice(idx, 1)
  guardarCarrito()
  actualizarContadorCarrito()
  abrirCarrito()
}

window.abrirCarrito = function() {
  carrito = cargarCarrito()
  actualizarContadorCarrito()
  actualizarAvisoSemana()

  const modal = document.getElementById('cart-modal')
  const itemsEl = document.getElementById('cart-items')
  if (itemsEl) {
    if (!carrito.length) {
      itemsEl.innerHTML = '<p style="color:#557391;text-align:center;">Tu carrito está vacío.</p>'
    } else {
      itemsEl.innerHTML = carrito.map((item, idx) => `
        <div style="display:flex;justify-content:space-between;align-items:center;background:#f3f8fd;border:1px solid #cfe0f2;padding:8px 12px;border-radius:8px;margin-bottom:8px;">
          <div>
            <strong style="color:#0f2942;">${escHtml(item.nombre)}</strong><br>
            <span style="color:#1558b0;font-weight:bold;font-size:0.85rem;">$${Number(item.precio || 0)} MXN</span>
            ${item.entregaUnaSemana ? '<span style="color:#1d6fd8;font-size:0.75rem;display:block;">Entrega +1 semana</span>' : ''}
          </div>
          <button onclick="eliminarDelCarrito(${idx})" style="background:#ffffff;color:#1558b0;border:1px solid #b8d1ea;border-radius:6px;padding:5px 9px;cursor:pointer;font-size:0.8rem;font-weight:bold;">Quitar</button>
        </div>
      `).join('')
    }
  }

  recalcularTotal()
  cargarHorariosEntregas()
  if (modal) modal.style.display = 'flex'
}

window.cerrarCarrito = function() {
  const modal = document.getElementById('cart-modal')
  if (modal) modal.style.display = 'none'
}

// ==========================================
// QR LOCAL
// ==========================================
function dibujarQrCanvas(canvas, codigo) {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const size = canvas.width || 200
  const cells = 25
  const margin = 12
  const cell = (size - margin * 2) / cells

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, size, size)

  const esFinder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= cells - 7) || (r >= cells - 7 && c < 7)
  const drawFinder = (sr, sc) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const edge = r === 0 || r === 6 || c === 0 || c === 6
        const center = r >= 2 && r <= 4 && c >= 2 && c <= 4
        ctx.fillStyle = edge || center ? '#0f2942' : '#ffffff'
        ctx.fillRect(Math.round(margin + (sc + c) * cell), Math.round(margin + (sr + r) * cell), Math.ceil(cell), Math.ceil(cell))
      }
    }
  }

  let hash = 2166136261
  const str = String(codigo || 'DS-QR')
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      if (esFinder(r, c)) continue
      const factor = str.charCodeAt((r * cells + c) % str.length)
      const bit = (((hash ^ (r * 73856093) ^ (c * 19349663) ^ (factor * 83492791)) >>> ((r + c) % 7)) & 1) === 1
      ctx.fillStyle = bit ? '#0f2942' : '#ffffff'
      ctx.fillRect(Math.round(margin + c * cell), Math.round(margin + r * cell), Math.ceil(cell), Math.ceil(cell))
    }
  }

  drawFinder(0, 0)
  drawFinder(0, cells - 7)
  drawFinder(cells - 7, 0)
}

function qrDataUrl(codigo, size = 84) {
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  dibujarQrCanvas(c, codigo)
  return c.toDataURL('image/png')
}

// ==========================================
// ACCESO CLIENTES Y DUEÑO
// ==========================================
window.cambiarModoAcceso = function(modo) {
  const regBox = document.getElementById('client-register-box')
  const codeBox = document.getElementById('client-code-box')
  const btnReg = document.getElementById('btn-mode-register')
  const btnCode = document.getElementById('btn-mode-login')

  if (modo === 'registro') {
    if (regBox) regBox.style.display = 'block'
    if (codeBox) codeBox.style.display = 'none'
    btnReg?.classList.add('active')
    btnCode?.classList.remove('active')
  } else {
    if (regBox) regBox.style.display = 'none'
    if (codeBox) codeBox.style.display = 'block'
    btnCode?.classList.add('active')
    btnReg?.classList.remove('active')
  }
}

async function generarCodigoCliente() {
  for (let i = 0; i < 8; i++) {
    const cand = 'DS-' + Math.floor(1000 + Math.random() * 9000)
    const { data } = await supabase.from('clientes').select('id').eq('dni_cliente', cand).maybeSingle()
    if (!data) return cand
  }
  return 'DS-' + Date.now().toString().slice(-5)
}

async function asegurarUsuarioId(dni, clienteId) {
  const correo = `${dni.toLowerCase()}@abarrotesdonsilverio.local`
  try {
    const { data: existente } = await supabase.from('usuarios').select('id').eq('dni_id', dni).maybeSingle()
    if (existente?.id) return existente.id

    const payload = { correo, dni_id: dni }
    if (clienteId) {
      const { data: porId } = await supabase.from('usuarios').select('id').eq('id', clienteId).maybeSingle()
      if (!porId) payload.id = clienteId
    }

    const { data: inserted, error } = await supabase.from('usuarios').insert([payload]).select('id').single()
    if (!error && inserted?.id) return inserted.id

    const { data: fallback } = await supabase.from('usuarios').select('id').eq('dni_id', dni).maybeSingle()
    return fallback?.id || clienteId || null
  } catch (err) {
    console.error('Error asegurando usuario:', err)
    return clienteId || null
  }
}

async function entrarSesionCliente({ dni, nombre, clienteId }) {
  vistaPreviaClienteActiva = false
  const bar = document.getElementById('admin-preview-return-bar')
  if (bar) bar.style.display = 'none'

  const uid = await asegurarUsuarioId(dni, clienteId)
  localStorage.setItem('silverio_dni', dni)
  localStorage.setItem('silverio_nombre', nombre)
  if (uid) localStorage.setItem('silverio_usuario_id', uid)

  carrito = cargarCarrito()
  actualizarContadorCarrito()
  ocultarBotonesMercadoPago()

  document.getElementById('welcome-screen').style.display = 'none'
  document.getElementById('main-app').style.display = 'block'
  const badge = document.getElementById('user-badge')
  if (badge) badge.innerText = `${nombre} · Código: ${dni}`

  iniciarTienda()
}

window.ingresarConNombreYContacto = async function() {
  const nombreRaw = (document.getElementById('login-client-name')?.value || '').trim()
  const contactoRaw = (document.getElementById('login-client-contact')?.value || '').trim()

  if (!nombreRaw || !contactoRaw) {
    alert('Ingresa tu nombre y tu celular o correo.')
    return
  }

  const nombreNorm = normalizarTexto(nombreRaw)
  const correoBuscado = contactoRaw.toLowerCase()
  const telBuscado = limpiarTel(contactoRaw)

  try {
    const { data: lista, error } = await supabase.from('clientes').select('*').eq('es_invitado', false)
    if (error) throw error

    const match = (lista || []).find(c => {
      const cCorreo = String(c.correo || '').trim().toLowerCase()
      const cTel = limpiarTel(c.telefono || '')
      const cNom = normalizarTexto(c.apellido ? `${c.nombre || ''} ${c.apellido || ''}` : (c.nombre || ''))
      const contactoOk = (correoBuscado && cCorreo === correoBuscado) || (telBuscado.length >= 10 && cTel === telBuscado)
      const nombreOk = cNom === nombreNorm || cNom.startsWith(`${nombreNorm} `)
      return contactoOk && nombreOk
    })

    if (!match) {
      alert('No encontramos una cuenta con esos datos. Verifica o regístrate.')
      return
    }

    const fullName = match.apellido ? `${match.nombre} ${match.apellido}` : (match.nombre || 'Cliente')
    await entrarSesionCliente({ dni: match.dni_cliente, nombre: fullName, clienteId: match.id })
  } catch (err) {
    console.error('Error al ingresar:', err)
    alert('No se pudo validar tu acceso.')
  }
}

window.entrarConCodigoUnico = async function() {
  const codigo = (document.getElementById('client-unique-code')?.value || '').trim().toUpperCase()
  if (!codigo) {
    alert('Escribe tu código único.')
    return
  }

  try {
    const { data: cli, error } = await supabase.from('clientes').select('*').ilike('dni_cliente', codigo).maybeSingle()
    if (error) throw error
    if (!cli) {
      alert('Código no encontrado.')
      return
    }
    const fullName = cli.apellido ? `${cli.nombre} ${cli.apellido}` : (cli.nombre || 'Cliente')
    await entrarSesionCliente({ dni: cli.dni_cliente, nombre: fullName, clienteId: cli.id })
  } catch (err) {
    console.error('Error código único:', err)
    alert('No se pudo validar el código.')
  }
}

window.registrarOIngresarCliente = async function() {
  const nombre = (document.getElementById('client-first-name')?.value || '').trim()
  const apellido = (document.getElementById('client-last-name')?.value || '').trim()
  const correo = (document.getElementById('client-email')?.value || '').trim().toLowerCase()
  const telefono = limpiarTel(document.getElementById('client-phone')?.value || '')

  if (!nombre || !apellido) {
    alert('Ingresa tu nombre y apellido.')
    return
  }
  if (!correo && telefono.length < 10) {
    alert('Ingresa un correo o celular de 10 dígitos.')
    return
  }

  try {
    const { data: existentes, error: errFind } = await supabase.from('clientes').select('*').eq('es_invitado', false)
    if (errFind) throw errFind

    const encontrado = (existentes || []).find(c =>
      (correo && String(c.correo || '').toLowerCase() === correo) ||
      (telefono.length >= 10 && limpiarTel(c.telefono || '') === telefono)
    )

    if (encontrado) {
      const fullName = encontrado.apellido ? `${encontrado.nombre} ${encontrado.apellido}` : encontrado.nombre
      alert(`Ya tienes cuenta registrada. Tu código es: ${encontrado.dni_cliente}`)
      await entrarSesionCliente({ dni: encontrado.dni_cliente, nombre: fullName, clienteId: encontrado.id })
      return
    }

    const dniNuevo = await generarCodigoCliente()
    const { data: creado, error: errIns } = await supabase
      .from('clientes')
      .insert([{
        dni_cliente: dniNuevo,
        nombre,
        apellido,
        correo: correo || null,
        telefono: telefono || null,
        es_invitado: false
      }])
      .select()
      .single()

    if (errIns) throw errIns

    alert(`Registro listo. Tu código único es: ${dniNuevo}`)
    await entrarSesionCliente({ dni: dniNuevo, nombre: `${nombre} ${apellido}`, clienteId: creado?.id || null })
  } catch (err) {
    console.error('Error registrando cliente:', err)
    alert(`No se pudo registrar: ${err?.message || 'Error de conexión'}`)
  }
}

window.ingresarComoInvitado = async function() {
  try {
    const dniInv = await generarCodigoCliente()
    const { data: inv, error } = await supabase
      .from('clientes')
      .insert([{ dni_cliente: dniInv, nombre: 'Invitado', es_invitado: true }])
      .select()
      .single()
    if (error) throw error
    await entrarSesionCliente({ dni: dniInv, nombre: 'Invitado', clienteId: inv?.id || null })
  } catch (err) {
    console.error('Error invitado:', err)
    alert('No se pudo entrar como invitado.')
  }
}

window.cerrarSesionCliente = async function() {
  if (vistaPreviaClienteActiva) {
    await volverAPanelDueno()
    return
  }
  localStorage.removeItem('silverio_dni')
  localStorage.removeItem('silverio_nombre')
  localStorage.removeItem('silverio_usuario_id')
  carrito = cargarCarrito()
  actualizarContadorCarrito()
  document.getElementById('main-app').style.display = 'none'
  document.getElementById('welcome-screen').style.display = 'flex'
}

window.mostrarAdmin = function() {
  document.getElementById('client-options').style.display = 'none'
  document.getElementById('admin-login').style.display = 'block'
}

window.ocultarAdmin = function() {
  document.getElementById('admin-login').style.display = 'none'
  document.getElementById('client-options').style.display = 'block'
}

window.verificarAdmin = async function() {
  const email = (document.getElementById('admin-email')?.value || '').trim()
  const password = document.getElementById('admin-password')?.value || ''
  if (!email || !password) {
    alert('Ingresa correo y contraseña del dueño.')
    return
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error || !data?.session) {
      alert('Credenciales incorrectas.')
      return
    }
    vistaPreviaClienteActiva = false
    document.getElementById('admin-password').value = ''
    document.getElementById('welcome-screen').style.display = 'none'
    document.getElementById('admin-dashboard').style.display = 'block'
    await cargarClientesAdmin()
  } catch (err) {
    console.error('Error auth dueño:', err)
    alert('No se pudo iniciar sesión.')
  }
}

window.cerrarAdmin = async function() {
  vistaPreviaClienteActiva = false
  cerrarEscanerQrAdmin()
  const bar = document.getElementById('admin-preview-return-bar')
  if (bar) bar.style.display = 'none'
  try {
    await supabase.auth.signOut()
  } catch {}
  document.getElementById('admin-dashboard').style.display = 'none'
  document.getElementById('welcome-screen').style.display = 'flex'
  document.getElementById('admin-login').style.display = 'none'
  document.getElementById('client-options').style.display = 'block'
}

window.cambiarPestana = function(pestana) {
  document.querySelectorAll('.nav-tab').forEach(b => b.classList.remove('active'))
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'))

  const mapa = {
    clientes: [0, 'tab-clientes', cargarClientesAdmin],
    productos: [1, 'tab-productos', cargarProductosAdmin],
    lugares: [2, 'tab-lugares', cargarLugaresAdmin],
    pedidos: [3, 'tab-pedidos', cargarPedidosAdmin],
    finanzas: [4, 'tab-finanzas', cargarFinanzasAdmin]
  }
  const cfg = mapa[pestana]
  if (!cfg) return
  document.querySelectorAll('.nav-tab')[cfg[0]]?.classList.add('active')
  document.getElementById(cfg[1])?.classList.add('active')
  cfg[2]()
}

async function cargarClientesAdmin() {
  const box = document.getElementById('admin-clients-list')
  if (!box) return
  box.innerHTML = 'Cargando clientes...'

  try {
    const { data, error } = await supabase.from('clientes').select('*').order('created_at', { ascending: false })
    if (error) throw error
    if (!data?.length) {
      box.innerHTML = '<p style="color:#557391;">No hay clientes registrados.</p>'
      return
    }
    box.innerHTML = `
      <table style="width:100%;border-collapse:collapse;text-align:left;font-size:0.85rem;color:#0f2942;">
        <thead>
          <tr style="border-bottom:2px solid #cfe0f2;color:#1558b0;">
            <th style="padding:8px;">Código</th>
            <th style="padding:8px;">Nombre</th>
            <th style="padding:8px;">Contacto</th>
            <th style="padding:8px;">Tipo</th>
          </tr>
        </thead>
        <tbody>
          ${data.map(c => {
            const nom = c.apellido ? `${c.nombre || ''} ${c.apellido || ''}`.trim() : (c.nombre || '')
            const contacto = [c.correo, c.telefono].filter(Boolean).join(' · ') || 'Sin dato'
            return `
              <tr style="border-bottom:1px solid #e3eef9;">
                <td style="padding:8px;font-family:monospace;font-weight:bold;color:#1558b0;">${escHtml(c.dni_cliente)}</td>
                <td style="padding:8px;">${escHtml(nom)}</td>
                <td style="padding:8px;color:#4a6885;">${escHtml(contacto)}</td>
                <td style="padding:8px;color:${c.es_invitado ? '#6b85a0' : '#1d6fd8'};font-weight:600;">${c.es_invitado ? 'Invitado' : 'Registrado'}</td>
              </tr>
            `
          }).join('')}
        </tbody>
      </table>
    `
  } catch (err) {
    console.error('Error clientes admin:', err)
    box.innerHTML = '<p style="color:#1558b0;">Error al cargar clientes.</p>'
  }
}

// ==========================================
// PRODUCTOS (FOTO PRINCIPAL + GALERÍA)
// ==========================================
async function subirFotosStorage(archivos) {
  const urls = []
  for (const file of archivos || []) {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `catalogo/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext || 'jpg'}`
    const { error } = await supabase.storage.from(BUCKET_PRODUCTOS).upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/jpeg'
    })
    if (error) throw error
    const { data } = supabase.storage.from(BUCKET_PRODUCTOS).getPublicUrl(path)
    if (data?.publicUrl && !urls.includes(data.publicUrl)) urls.push(data.publicUrl)
  }
  return urls
}

window.crearProductoAdmin = async function() {
  const nombre = (document.getElementById('new-prod-nombre')?.value || '').trim()
  const categoria = (document.getElementById('new-prod-categoria')?.value || '').trim() || 'General'
  const subcategoria = (document.getElementById('new-prod-subcategoria')?.value || '').trim() || null
  const talla = (document.getElementById('new-prod-talla')?.value || '').trim() || 'Unitalla'
  const descripcion = (document.getElementById('new-prod-descripcion')?.value || '').trim() || null
  const precio = Number(document.getElementById('new-prod-precio')?.value)
  const existencias = Math.max(0, Number(document.getElementById('new-prod-stock')?.value || 1))
  const entrega_una_semana = Boolean(document.getElementById('new-prod-entrega-semana')?.checked)
  const archivos = Array.from(document.getElementById('new-prod-archivo')?.files || [])
  const urlsManuales = (document.getElementById('new-prod-imagen')?.value || '').split(',').map(s => s.trim()).filter(Boolean)

  if (!nombre || isNaN(precio) || precio <= 0) {
    alert('Ingresa nombre y precio válido.')
    return
  }

  try {
    const subidas = archivos.length ? await subirFotosStorage(archivos) : []
    const galeria = [...subidas]
    urlsManuales.forEach(u => {
      if (!galeria.includes(u)) galeria.push(u)
    })

    const fotoPrincipal = galeria[0] || null

    const { error } = await supabase.from('productos').insert([{
      nombre,
      categoria,
      subcategoria,
      talla,
      descripcion,
      precio,
      existencias,
      imagen_url: fotoPrincipal,
      imagenes_url: galeria,
      entrega_una_semana,
      disponible: existencias > 0
    }])
    if (error) throw error

    ['new-prod-nombre', 'new-prod-categoria', 'new-prod-subcategoria', 'new-prod-talla', 'new-prod-descripcion', 'new-prod-precio', 'new-prod-stock', 'new-prod-imagen'].forEach(id => {
      const el = document.getElementById(id)
      if (el) el.value = ''
    })
    const chk = document.getElementById('new-prod-entrega-semana')
    if (chk) chk.checked = false
    const inpFile = document.getElementById('new-prod-archivo')
    if (inpFile) inpFile.value = ''

    alert('Producto guardado.')
    await cargarProductosAdmin()
  } catch (err) {
    console.error('Error creando producto:', err)
    alert(`No se pudo guardar: ${err?.message || 'Error en base de datos'}`)
  }
}

window.subirFotoPrincipalProducto = async function(id) {
  const inputMain = document.getElementById(`prod-main-file-${id}`)
  const archivo = inputMain?.files?.[0]
  if (!archivo) {
    alert('Selecciona una imagen para establecer como foto principal.')
    return
  }

  try {
    const [nuevaUrl] = await subirFotosStorage([archivo])
    if (!nuevaUrl) throw new Error('No se obtuvo la URL pública de la imagen')

    const imgInput = document.getElementById(`prod-img-${id}`)
    const actuales = (imgInput?.value || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .filter(u => u !== nuevaUrl)

    const actualizada = [nuevaUrl, ...actuales]

    const { error } = await supabase
      .from('productos')
      .update({
        imagen_url: nuevaUrl,
        imagenes_url: actualizada
      })
      .eq('id', id)
    if (error) throw error

    inputMain.value = ''
    alert('Foto principal actualizada.')
    await cargarProductosAdmin()
  } catch (err) {
    console.error('Error subiendo foto principal:', err)
    alert(`No se pudo subir la foto principal: ${err?.message || 'Error en Storage'}`)
  }
}

window.agregarFotosProductoAdmin = async function(id) {
  const inputFile = document.getElementById(`prod-add-files-${id}`)
  const archivos = Array.from(inputFile?.files || [])
  if (!archivos.length) {
    alert('Selecciona una o más fotos para agregar.')
    return
  }

  try {
    const nuevasUrls = await subirFotosStorage(archivos)
    const imgInput = document.getElementById(`prod-img-${id}`)
    const actuales = (imgInput?.value || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)

    nuevasUrls.forEach(u => {
      if (!actuales.includes(u)) actuales.push(u)
    })

    const { error } = await supabase
      .from('productos')
      .update({
        imagen_url: actuales[0] || null,
        imagenes_url: actuales
      })
      .eq('id', id)
    if (error) throw error

    if (inputFile) inputFile.value = ''
    alert(`Se agregaron ${nuevasUrls.length} foto(s) al producto.`)
    await cargarProductosAdmin()
  } catch (err) {
    console.error('Error subiendo fotos adicionales:', err)
    alert(`No se pudieron subir las fotos: ${err?.message || 'Error en Storage'}`)
  }
}

window.hacerFotoPrincipalProducto = async function(id, indice) {
  const imgInput = document.getElementById(`prod-img-${id}`)
  const urls = (imgInput?.value || '').split(',').map(s => s.trim()).filter(Boolean)
  if (indice < 0 || indice >= urls.length) return
  const [elegida] = urls.splice(indice, 1)
  urls.unshift(elegida)

  try {
    const { error } = await supabase
      .from('productos')
      .update({ imagen_url: urls[0] || null, imagenes_url: urls })
      .eq('id', id)
    if (error) throw error
    await cargarProductosAdmin()
  } catch (err) {
    console.error('Error cambiando foto principal:', err)
    alert('No se pudo actualizar la foto principal.')
  }
}

window.quitarFotoProductoAdmin = async function(id, indice) {
  const imgInput = document.getElementById(`prod-img-${id}`)
  const urls = (imgInput?.value || '').split(',').map(s => s.trim()).filter(Boolean)
  if (indice < 0 || indice >= urls.length) return
  urls.splice(indice, 1)

  try {
    const { error } = await supabase
      .from('productos')
      .update({ imagen_url: urls[0] || null, imagenes_url: urls })
      .eq('id', id)
    if (error) throw error
    await cargarProductosAdmin()
  } catch (err) {
    console.error('Error quitando foto:', err)
    alert('No se pudo quitar la foto.')
  }
}

window.guardarCambiosProducto = async function(id) {
  const nombre = (document.getElementById(`prod-nombre-${id}`)?.value || '').trim()
  const categoria = (document.getElementById(`prod-cat-${id}`)?.value || '').trim() || 'General'
  const subcategoria = (document.getElementById(`prod-subcat-${id}`)?.value || '').trim() || null
  const talla = (document.getElementById(`prod-talla-${id}`)?.value || '').trim() || 'Unitalla'
  const descripcion = (document.getElementById(`prod-desc-${id}`)?.value || '').trim() || null
  const precio = Number(document.getElementById(`prod-precio-${id}`)?.value)
  const existencias = Math.max(0, Number(document.getElementById(`prod-stock-${id}`)?.value || 0))
  const entrega_una_semana = Boolean(document.getElementById(`prod-sem-${id}`)?.checked)
  const disponible = Boolean(document.getElementById(`prod-disp-${id}`)?.checked)
  const archivoPrincipal = document.getElementById(`prod-main-file-${id}`)?.files?.[0]
  const archivosNuevos = Array.from(document.getElementById(`prod-add-files-${id}`)?.files || [])
  let galeria = (document.getElementById(`prod-img-${id}`)?.value || '').split(',').map(s => s.trim()).filter(Boolean)

  if (!nombre || isNaN(precio) || precio < 0) {
    alert('Revisa nombre y precio.')
    return
  }

  try {
    if (archivoPrincipal) {
      const [urlPrincipal] = await subirFotosStorage([archivoPrincipal])
      if (urlPrincipal) {
        galeria = [urlPrincipal, ...galeria.filter(u => u !== urlPrincipal)]
      }
    }

    if (archivosNuevos.length) {
      const subidas = await subirFotosStorage(archivosNuevos)
      subidas.forEach(u => {
        if (!galeria.includes(u)) galeria.push(u)
      })
    }

    const fotoPrincipal = galeria[0] || null

    const { error } = await supabase
      .from('productos')
      .update({
        nombre,
        categoria,
        subcategoria,
        talla,
        descripcion,
        precio,
        existencias,
        imagen_url: fotoPrincipal,
        imagenes_url: galeria,
        entrega_una_semana,
        disponible
      })
      .eq('id', id)
    if (error) throw error
    alert('Producto actualizado.')
    await cargarProductosAdmin()
  } catch (err) {
    console.error('Error actualizando producto:', err)
    alert('No se pudo actualizar el producto.')
  }
}

window.eliminarProductoAdmin = async function(id, nombre) {
  if (!confirm(`¿Eliminar "${nombre}"?`)) return
  try {
    const { error } = await supabase.from('productos').delete().eq('id', id)
    if (error) throw error
    await cargarProductosAdmin()
  } catch (err) {
    console.error('Error eliminando producto:', err)
    alert('No se pudo eliminar (puede tener pedidos asociados).')
  }
}

async function cargarProductosAdmin() {
  const box = document.getElementById('admin-productos-list')
  if (!box) return
  box.innerHTML = 'Cargando productos...'

  try {
    const { data, error } = await supabase.from('productos').select('*').order('creado_en', { ascending: false })
    if (error) throw error
    if (!data?.length) {
      box.innerHTML = '<p style="color:#557391;">No hay productos registrados.</p>'
      return
    }

    box.innerHTML = `
      <table style="width:100%;border-collapse:collapse;text-align:left;font-size:0.84rem;color:#0f2942;">
        <thead>
          <tr style="border-bottom:2px solid #cfe0f2;color:#1558b0;">
            <th style="padding:8px;">Principal</th>
            <th style="padding:8px;">Nombre / Talla</th>
            <th style="padding:8px;">Categoría / Subcat</th>
            <th style="padding:8px;">Precio / Stock</th>
            <th style="padding:8px;">Fotos (Principal y Galería)</th>
            <th style="padding:8px;">Estado</th>
            <th style="padding:8px;">Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${data.map(p => {
            const imgs = extraerImagenes(p)
            const idSafe = escHtml(p.id)
            const idJs = escJs(p.id)
            const miniaturasHtml = imgs.map((u, i) => `
              <div style="display:inline-flex;align-items:center;gap:3px;background:#f3f8fd;border:1px solid #cfe0f2;border-radius:5px;padding:2px 4px;margin:2px 2px 0 0;font-size:0.68rem;">
                <img src="${escHtml(u)}" onerror="this.onerror=null;this.src='${FALLBACK_IMG}';" style="width:22px;height:22px;object-fit:cover;border-radius:3px;" />
                ${i > 0 ? `<button type="button" onclick="hacerFotoPrincipalProducto('${idJs}',${i})" title="Hacer principal" style="background:#ffffff;color:#1558b0;border:1px solid #b8d1ea;border-radius:3px;padding:0 4px;cursor:pointer;font-weight:bold;">★</button>` : '<span style="color:#1558b0;font-weight:bold;" title="Foto principal">★</span>'}
                <button type="button" onclick="quitarFotoProductoAdmin('${idJs}',${i})" title="Quitar foto" style="background:#ffffff;color:#1558b0;border:1px solid #b8d1ea;border-radius:3px;padding:0 4px;cursor:pointer;">×</button>
              </div>
            `).join('')

            return `
              <tr style="border-bottom:1px solid #e3eef9;">
                <td style="padding:8px;">
                  <img src="${escHtml(imgs[0])}" onerror="this.onerror=null;this.src='${FALLBACK_IMG}';" style="width:52px;height:52px;object-fit:cover;border-radius:6px;border:2px solid #1d6fd8;" />
                  <div style="font-size:0.7rem;color:#557391;margin-top:2px;">${imgs.length} foto(s)</div>
                </td>
                <td style="padding:8px;">
                  <input type="text" id="prod-nombre-${idSafe}" value="${escHtml(p.nombre || '')}" style="width:140px;padding:4px;margin:0 0 4px 0;font-size:0.82rem;" /><br>
                  <input type="text" id="prod-talla-${idSafe}" value="${escHtml(p.talla || 'Unitalla')}" style="width:140px;padding:4px;margin:0;font-size:0.78rem;" />
                </td>
                <td style="padding:8px;">
                  <input type="text" id="prod-cat-${idSafe}" value="${escHtml(categoriaPrincipal(p))}" placeholder="Categoría" style="width:130px;padding:4px;margin:0 0 4px 0;font-size:0.78rem;" /><br>
                  <input type="text" id="prod-subcat-${idSafe}" value="${escHtml(subcategoriaOpcional(p))}" placeholder="Subcategoría (opc)" style="width:130px;padding:4px;margin:0;font-size:0.78rem;" />
                  <input type="hidden" id="prod-desc-${idSafe}" value="${escHtml(p.descripcion || '')}" />
                </td>
                <td style="padding:8px;">
                  <input type="number" id="prod-precio-${idSafe}" value="${Number(p.precio || 0)}" style="width:76px;padding:4px;margin:0 0 4px 0;font-size:0.8rem;" /><br>
                  <input type="number" min="0" id="prod-stock-${idSafe}" value="${Number(p.existencias ?? 0)}" style="width:76px;padding:4px;margin:0;font-size:0.8rem;" />
                </td>
                <td style="padding:8px;">
                  <input type="text" id="prod-img-${idSafe}" value="${escHtml(imgs.join(', '))}" style="width:185px;padding:4px;margin:0 0 4px 0;font-size:0.74rem;" />
                  <div style="background:#f8fbff;border:1px solid #d5e4f3;border-radius:6px;padding:5px;margin-bottom:4px;width:185px;">
                    <div style="font-size:0.7rem;font-weight:bold;color:#1558b0;margin-bottom:2px;">Cambiar foto principal:</div>
                    <input type="file" id="prod-main-file-${idSafe}" accept="image/*" style="width:100%;padding:2px;margin:0 0 4px 0;font-size:0.7rem;" />
                    <button type="button" onclick="subirFotoPrincipalProducto('${idJs}')" style="background:#1d6fd8;color:#ffffff;border:none;padding:3px 7px;border-radius:4px;cursor:pointer;font-size:0.7rem;font-weight:bold;">Subir principal</button>
                  </div>
                  <div style="width:185px;">
                    <div style="font-size:0.7rem;color:#27496d;margin-bottom:2px;">Agregar a galería:</div>
                    <input type="file" id="prod-add-files-${idSafe}" accept="image/*" multiple style="width:100%;padding:2px;margin:0 0 4px 0;font-size:0.7rem;" />
                    <button type="button" onclick="agregarFotosProductoAdmin('${idJs}')" style="background:#eef6fe;color:#1558b0;border:1px solid #b8d1ea;padding:3px 7px;border-radius:4px;cursor:pointer;font-size:0.7rem;font-weight:bold;">+ Subir fotos</button>
                  </div>
                  <div style="margin-top:4px;max-width:190px;">${miniaturasHtml}</div>
                </td>
                <td style="padding:8px;font-size:0.76rem;color:#27496d;">
                  <label style="display:block;margin-bottom:4px;"><input type="checkbox" id="prod-sem-${idSafe}" ${p.entrega_una_semana ? 'checked' : ''} style="width:auto;" /> +1 sem</label>
                  <label style="display:block;"><input type="checkbox" id="prod-disp-${idSafe}" ${p.disponible !== false ? 'checked' : ''} style="width:auto;" /> Visible</label>
                </td>
                <td style="padding:8px;">
                  <button onclick="guardarCambiosProducto('${idJs}')" style="background:#1d6fd8;color:#fff;border:none;padding:5px 9px;border-radius:5px;cursor:pointer;font-size:0.78rem;font-weight:bold;margin-right:4px;">Guardar</button>
                  <button onclick="eliminarProductoAdmin('${idJs}','${escJs(p.nombre || '')}')" style="background:#eef6fe;color:#1558b0;border:1px solid #b8d1ea;padding:5px 8px;border-radius:5px;cursor:pointer;font-size:0.78rem;font-weight:bold;">X</button>
                </td>
              </tr>
            `
          }).join('')}
        </tbody>
      </table>
    `
  } catch (err) {
    console.error('Error productos admin:', err)
    box.innerHTML = '<p style="color:#1558b0;">Error al cargar productos.</p>'
  }
}

// ==========================================
// CATÁLOGO Y FILTROS (CATEGORÍA + SUBCATEGORÍA)
// ==========================================
function iniciarTienda() {
  testConnection()
  cargarProductos()
}

async function testConnection() {
  const el = document.getElementById('db-status')
  try {
    const { error } = await supabase.from('productos').select('id').limit(1)
    if (error) throw error
    if (el) {
      el.innerText = 'Conectado'
      el.style.color = '#1d6fd8'
    }
  } catch {
    if (el) {
      el.innerText = 'Sin conexión'
      el.style.color = '#557391'
    }
  }
}

function poblarSubcategorias() {
  const catSel = document.getElementById('catalog-category-filter')?.value || 'TODAS'
  const subSel = document.getElementById('catalog-subcategory-filter')
  if (!subSel) return

  const baseLista = catSel === 'TODAS'
    ? productosCache
    : productosCache.filter(p => normalizarTexto(categoriaPrincipal(p)) === normalizarTexto(catSel))

  const mapaSub = new Map()
  baseLista.forEach(p => {
    const sub = subcategoriaOpcional(p)
    if (!sub) return
    const key = normalizarTexto(sub)
    if (!mapaSub.has(key)) mapaSub.set(key, sub)
  })

  subSel.innerHTML =
    '<option value="TODAS">Todas las subcategorías</option>' +
    Array.from(mapaSub.values()).map(s => `<option value="${escHtml(s)}">${escHtml(s)}</option>`).join('')
}

window.onCambioCategoriaCatalogo = function() {
  poblarSubcategorias()
  filtrarCatalogo()
}

window.filtrarCatalogo = function() {
  const texto = normalizarTexto(document.getElementById('catalog-search')?.value || '')
  const catSel = normalizarTexto(document.getElementById('catalog-category-filter')?.value || 'TODAS')
  const subSel = normalizarTexto(document.getElementById('catalog-subcategory-filter')?.value || 'TODAS')
  const tallaSel = normalizarTexto(document.getElementById('catalog-size-filter')?.value || 'TODAS')

  const filtrados = productosCache.filter(p => {
    const nom = normalizarTexto(p.nombre)
    const desc = normalizarTexto(p.descripcion)
    const cat = normalizarTexto(categoriaPrincipal(p))
    const sub = normalizarTexto(subcategoriaOpcional(p))
    const talla = normalizarTexto(p.talla || 'Unitalla')

    const okTexto = !texto || nom.includes(texto) || desc.includes(texto) || cat.includes(texto) || sub.includes(texto) || talla.includes(texto)
    const okCat = catSel === 'todas' || cat === catSel
    const okSub = subSel === 'todas' || sub === subSel
    const okTalla = tallaSel === 'todas' || talla === tallaSel
    return okTexto && okCat && okSub && okTalla
  })

  renderCatalogo(filtrados)
}

window.limpiarFiltrosCatalogo = function() {
  const s = document.getElementById('catalog-search')
  const c = document.getElementById('catalog-category-filter')
  const sub = document.getElementById('catalog-subcategory-filter')
  const t = document.getElementById('catalog-size-filter')
  if (s) s.value = ''
  if (c) c.value = 'TODAS'
  poblarSubcategorias()
  if (sub) sub.value = 'TODAS'
  if (t) t.value = 'TODAS'
  filtrarCatalogo()
}

function renderCatalogo(lista) {
  const listEl = document.getElementById('product-list')
  if (!listEl) return
  if (!lista?.length) {
    listEl.innerHTML = '<p style="color:#557391;">No hay productos con ese filtro.</p>'
    return
  }

  listEl.innerHTML = lista.map(p => {
    const imgs = extraerImagenes(p)
    const maxStock = p.existencias !== null && p.existencias !== undefined ? Math.max(0, Number(p.existencias)) : 999
    const stockTxt = p.existencias !== null && p.existencias !== undefined ? `Stock: ${p.existencias}` : 'Disponible'
    const sem = Boolean(p.entrega_una_semana)
    return `
      <div style="background:#ffffff;padding:12px;border-radius:10px;border:1px solid #cfe0f2;box-shadow:0 4px 14px rgba(15,41,66,0.05);display:flex;flex-direction:column;justify-content:space-between;">
        <div>
          <img src="${escHtml(imgs[0])}" alt="${escHtml(p.nombre)}" onclick="abrirGaleriaProducto('${escJs(p.id)}',0)" onerror="this.onerror=null;this.src='${FALLBACK_IMG}';" style="width:100%;height:190px;object-fit:cover;border-radius:8px;cursor:pointer;margin-bottom:8px;border:1px solid #e3eef9;" />
          <div style="font-size:0.74rem;color:#557391;">${escHtml(etiquetaCategoria(p))} · ${escHtml(p.talla || 'Unitalla')}</div>
          <strong style="display:block;margin-top:4px;font-size:0.98rem;color:#0f2942;">${escHtml(p.nombre)}</strong>
          <span style="color:#1558b0;font-weight:bold;">$${Number(p.precio || 0)} MXN</span> · <span style="font-size:0.8rem;color:#557391;">${escHtml(stockTxt)}</span>
          ${p.descripcion ? `<p style="font-size:0.78rem;color:#3c6288;margin:6px 0 0 0;">${escHtml(p.descripcion)}</p>` : ''}
          ${sem ? '<div style="margin-top:6px;font-size:0.74rem;color:#1d6fd8;font-weight:600;">Entrega +1 semana</div>' : ''}
        </div>
        <button onclick="agregarAlCarrito('${escJs(p.id)}','${escJs(p.nombre)}',${Number(p.precio || 0)},${maxStock},${sem})" style="margin-top:10px;padding:9px;border:none;border-radius:8px;background:#1d6fd8;color:#ffffff;font-weight:bold;cursor:pointer;">
          Agregar al carrito
        </button>
      </div>
    `
  }).join('')
}

async function cargarProductos() {
  const listEl = document.getElementById('product-list')
  const catSel = document.getElementById('catalog-category-filter')
  const tallaSel = document.getElementById('catalog-size-filter')

  try {
    const { data, error } = await supabase.from('productos').select('*').order('creado_en', { ascending: false })
    if (error) throw error

    productosCache = (data || []).filter(p => {
      const visible = p.disponible !== false
      const stockOk = p.existencias === null || p.existencias === undefined || Number(p.existencias) > 0
      return visible && stockOk
    })

    if (catSel) {
      const mapaCat = new Map()
      productosCache.forEach(p => {
        const c = categoriaPrincipal(p)
        const k = normalizarTexto(c)
        if (!mapaCat.has(k)) mapaCat.set(k, c)
      })
      catSel.innerHTML = '<option value="TODAS">Todas las categorías</option>' + Array.from(mapaCat.values()).map(c => `<option value="${escHtml(c)}">${escHtml(c)}</option>`).join('')
    }

    if (tallaSel) {
      const mapaTalla = new Map()
      productosCache.forEach(p => {
        const t = String(p.talla || 'Unitalla').trim() || 'Unitalla'
        const k = normalizarTexto(t)
        if (!mapaTalla.has(k)) mapaTalla.set(k, t)
      })
      tallaSel.innerHTML = '<option value="TODAS">Todas las tallas / presentaciones</option>' + Array.from(mapaTalla.values()).map(t => `<option value="${escHtml(t)}">${escHtml(t)}</option>`).join('')
    }

    poblarSubcategorias()

    if (!productosCache.length) {
      if (listEl) listEl.innerHTML = '<p style="color:#557391;">No hay productos disponibles por el momento.</p>'
      return
    }
    filtrarCatalogo()
  } catch (err) {
    console.error('Error cargando productos:', err)
    if (listEl) listEl.innerHTML = '<p style="color:#1558b0;">Error al cargar productos.</p>'
  }
}

// ==========================================
// GALERÍA
// ==========================================
window.abrirGaleriaProducto = function(id, idx = 0) {
  const prod = productosCache.find(p => String(p.id) === String(id))
  if (!prod) return
  fotosGaleria = extraerImagenes(prod)
  indiceGaleria = Math.max(0, Math.min(idx, fotosGaleria.length - 1))

  const titleEl = document.getElementById('gallery-title')
  const subEl = document.getElementById('gallery-subtitle')
  const descEl = document.getElementById('gallery-description')
  if (titleEl) titleEl.innerText = prod.nombre || 'Producto'
  if (subEl) subEl.innerText = `${etiquetaCategoria(prod)} · $${Number(prod.precio || 0)} MXN`
  if (descEl) descEl.innerText = prod.descripcion || ''

  renderGaleria()
  const modal = document.getElementById('gallery-modal')
  if (modal) modal.style.display = 'flex'
}

function renderGaleria() {
  const imgEl = document.getElementById('gallery-main-img')
  const cntEl = document.getElementById('gallery-counter')
  const url = fotosGaleria[indiceGaleria] || FALLBACK_IMG
  if (imgEl) imgEl.src = url
  if (cntEl) cntEl.innerText = `Foto ${indiceGaleria + 1} de ${fotosGaleria.length}`
}

window.moverGaleria = function(delta) {
  if (fotosGaleria.length <= 1) return
  indiceGaleria = (indiceGaleria + delta + fotosGaleria.length) % fotosGaleria.length
  renderGaleria()
}

window.cerrarGaleria = function() {
  const modal = document.getElementById('gallery-modal')
  if (modal) modal.style.display = 'none'
}

// ==========================================
// LUGARES, HORARIOS Y PEDIDOS
// ==========================================
async function cargarHorariosEntregas() {
  const puntoSel = document.getElementById('select-punto-entrega')
  const horSel = document.getElementById('select-horario-entrega')
  if (!puntoSel || !horSel) return

  puntoSel.innerHTML = '<option value="">Cargando lugares...</option>'
  horSel.innerHTML = '<option value="">Selecciona un lugar</option>'

  try {
    const { data, error } = await supabase.from('horarios_entregas').select('*').order('fecha_entrega', { ascending: true })
    if (error) throw error

    const hoy = hoyISO()
    horariosCache = (data || []).filter(h => {
      const ocup = Number(h.lugares_ocupados || 0)
      const cupo = h.cupo_maximo !== null && h.cupo_maximo !== undefined ? Number(h.cupo_maximo) : Infinity
      const fecha = h.fecha_entrega ? String(h.fecha_entrega).slice(0, 10) : ''
      return (!fecha || fecha >= hoy) && ocup < cupo
    })

    const puntos = [...new Set(horariosCache.map(h => h.punto_entrega).filter(Boolean))]
    if (!puntos.length) {
      puntoSel.innerHTML = '<option value="">Sin fechas disponibles</option>'
      return
    }
    puntoSel.innerHTML = '<option value="">-- Elige un punto --</option>' + puntos.map(p => `<option value="${escHtml(p)}">${escHtml(p)}</option>`).join('')
  } catch (err) {
    console.error('Error horarios:', err)
    puntoSel.innerHTML = '<option value="">Error al cargar lugares</option>'
  }
}

window.actualizarHorariosDisponibles = function() {
  const punto = document.getElementById('select-punto-entrega')?.value || ''
  const horSel = document.getElementById('select-horario-entrega')
  if (!horSel) return
  if (!punto) {
    horSel.innerHTML = '<option value="">Selecciona un lugar</option>'
    return
  }

  const lista = horariosCache.filter(h => h.punto_entrega === punto)
  const recorre = tieneEntregaSemana()
  horSel.innerHTML = '<option value="">-- Elige fecha y horario --</option>' + lista.map(h => {
    const base = h.fecha_entrega ? String(h.fecha_entrega).slice(0, 10) : ''
    const ef = recorre && base ? sumarDias(base, 7) : base
    const fTxt = ef ? formatoFechaDia(ef) : (h.dia_semana || 'Por definir')
    const nota = recorre && base ? ' (+1 sem)' : ''
    return `<option value="${escHtml(h.id)}">${escHtml(fTxt + nota)} · ${escHtml(h.bloque_horario || '')}</option>`
  }).join('')
}

window.crearHorarioAdmin = async function() {
  const punto_entrega = (document.getElementById('new-hor-punto')?.value || '').trim()
  const fecha_entrega = document.getElementById('new-hor-fecha')?.value || ''
  const bloque_horario = (document.getElementById('new-hor-bloque')?.value || '').trim()
  const cupo_maximo = Math.max(1, Number(document.getElementById('new-hor-cupo')?.value || 10))

  if (!punto_entrega || !fecha_entrega || !bloque_horario) {
    alert('Completa punto, fecha y bloque horario.')
    return
  }

  try {
    const { error } = await supabase.from('horarios_entregas').insert([{
      punto_entrega,
      fecha_entrega,
      dia_semana: nombreDia(fecha_entrega) || null,
      bloque_horario,
      cupo_maximo,
      lugares_ocupados: 0
    }])
    if (error) throw error
    ['new-hor-punto', 'new-hor-fecha', 'new-hor-bloque', 'new-hor-cupo'].forEach(id => {
      const el = document.getElementById(id)
      if (el) el.value = ''
    })
    alert('Horario agregado.')
    await cargarLugaresAdmin()
  } catch (err) {
    console.error('Error creando horario:', err)
    alert('No se pudo guardar el horario.')
  }
}

async function cargarLugaresAdmin() {
  const box = document.getElementById('admin-lugares-list')
  if (!box) return
  box.innerHTML = 'Cargando horarios...'

  try {
    const { data, error } = await supabase.from('horarios_entregas').select('*').order('fecha_entrega', { ascending: true })
    if (error) throw error
    if (!data?.length) {
      box.innerHTML = '<p style="color:#557391;">No hay horarios registrados.</p>'
      return
    }
    box.innerHTML = `
      <table style="width:100%;min-width:620px;border-collapse:collapse;text-align:left;font-size:0.86rem;color:#0f2942;">
        <thead>
          <tr style="border-bottom:2px solid #cfe0f2;color:#1558b0;background:#f8fbff;">
            <th style="padding:10px 12px;">Punto de entrega</th>
            <th style="padding:10px 12px;">Fecha y día</th>
            <th style="padding:10px 12px;">Bloque horario</th>
            <th style="padding:10px 12px;">Cupo ocupado</th>
          </tr>
        </thead>
        <tbody>
          ${data.map(h => {
            const ocup = Number(h.lugares_ocupados || 0)
            const cupo = Number(h.cupo_maximo || 0)
            return `
              <tr style="border-bottom:1px solid #e3eef9;">
                <td style="padding:10px 12px;font-weight:600;">${escHtml(h.punto_entrega || '-')}</td>
                <td style="padding:10px 12px;white-space:nowrap;">${escHtml(formatoFechaDia(h.fecha_entrega))}</td>
                <td style="padding:10px 12px;white-space:nowrap;">${escHtml(h.bloque_horario || '-')}</td>
                <td style="padding:10px 12px;white-space:nowrap;">
                  <span style="display:inline-block;background:#eef6fe;color:#1558b0;border:1px solid #c5daf0;border-radius:999px;padding:3px 10px;font-weight:bold;font-size:0.8rem;">
                    ${ocup} / ${cupo}
                  </span>
                </td>
              </tr>
            `
          }).join('')}
        </tbody>
      </table>
    `
  } catch (err) {
    console.error('Error horarios admin:', err)
    box.innerHTML = '<p style="color:#1558b0;">Error al cargar horarios.</p>'
  }
}

window.abrirOpcionesPago = function() {
  ocultarBotonesMercadoPago()
  if (!carrito.length) {
    alert('Tu carrito está vacío.')
    return
  }
  const horId = document.getElementById('select-horario-entrega')?.value || ''
  if (!horId) {
    alert('Selecciona punto de entrega y horario.')
    return
  }
  const totalEl = document.getElementById('payment-total-text')
  if (totalEl) totalEl.innerText = `$${calcularSubtotal()} MXN`
  const modal = document.getElementById('payment-options-modal')
  if (modal) modal.style.display = 'flex'
}

window.cerrarOpcionesPago = function() {
  const modal = document.getElementById('payment-options-modal')
  if (modal) modal.style.display = 'none'
}

window.finalizarCompra = async function(metodoPago = 'efectivo') {
  const metodoLimpio = normalizarTexto(metodoPago).includes('mercado') ? 'efectivo' : (metodoPago || 'efectivo')
  if (!carrito.length) return
  const horId = document.getElementById('select-horario-entrega')?.value || ''
  if (!horId) {
    alert('Selecciona un horario de entrega.')
    return
  }

  const dni = localStorage.getItem('silverio_dni') || 'DS-0000'
  let uid = localStorage.getItem('silverio_usuario_id')
  if (!uid) {
    const { data: u } = await supabase.from('usuarios').select('id').eq('dni_id', dni).maybeSingle()
    uid = u?.id || null
  }
  if (!uid) {
    alert('Vuelve a iniciar sesión para registrar el pedido.')
    return
  }

  const hor = horariosCache.find(h => String(h.id) === String(horId))
  const fechaBase = hor?.fecha_entrega ? String(hor.fecha_entrega).slice(0, 10) : ''
  const qrBase = `QR-${dni}-${Date.now().toString().slice(-6)}`
  const expira = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()

  try {
    const filas = carrito.map((item, idx) => {
      const sem = Boolean(item.entregaUnaSemana)
      return {
        usuario_id: uid,
        producto_id: item.id || null,
        horario_entrega_id: horId,
        monto_pagado: Number(item.precio || 0),
        estado_pedido: 'aceptado',
        codigo_qr: carrito.length > 1 ? `${qrBase}-${idx + 1}` : qrBase,
        reserva_expira_en: expira,
        metodo_pago: metodoLimpio,
        entrega_recorrida_semana: sem,
        fecha_entrega_estimada: fechaBase ? (sem ? sumarDias(fechaBase, 7) : fechaBase) : null
      }
    })

    const { error } = await supabase.from('pedidos').insert(filas)
    if (error) throw error

    for (const item of carrito) {
      if (!item.id) continue
      const { data: pAct } = await supabase.from('productos').select('existencias').eq('id', item.id).maybeSingle()
      if (pAct?.existencias !== null && pAct?.existencias !== undefined) {
        const nuevoStock = Math.max(0, Number(pAct.existencias) - 1)
        await supabase.from('productos').update({ existencias: nuevoStock, disponible: nuevoStock > 0 }).eq('id', item.id)
      }
    }

    if (hor) {
      const nuevoOcup = Number(hor.lugares_ocupados || 0) + 1
      await supabase.from('horarios_entregas').update({ lugares_ocupados: nuevoOcup }).eq('id', horId)
    }

    carrito = []
    guardarCarrito()
    actualizarContadorCarrito()
    cerrarOpcionesPago()
    cerrarCarrito()
    await cargarProductos()

    const c = document.getElementById('qr-receipt-canvas')
    const codeEl = document.getElementById('qr-receipt-code')
    const detEl = document.getElementById('qr-receipt-details')
    const qrModal = document.getElementById('qr-receipt-modal')
    if (c) dibujarQrCanvas(c, filas[0].codigo_qr)
    if (codeEl) codeEl.innerText = filas[0].codigo_qr
    if (detEl) detEl.innerHTML = `Total: <strong>$${filas.reduce((a, b) => a + b.monto_pagado, 0)} MXN</strong> · Pago: ${escHtml(metodoLimpio)}`
    if (qrModal) qrModal.style.display = 'flex'
  } catch (err) {
    console.error('Error guardando pedido:', err)
    alert(`No se pudo registrar el pedido: ${err?.message || 'Error'}`)
  }
}

window.cerrarQrReceiptModal = function() {
  const modal = document.getElementById('qr-receipt-modal')
  if (modal) modal.style.display = 'none'
}

window.abrirMisPedidos = async function() {
  const modal = document.getElementById('my-orders-modal')
  const list = document.getElementById('my-orders-list')
  if (modal) modal.style.display = 'flex'
  if (!list) return
  list.innerHTML = 'Cargando...'

  const uid = localStorage.getItem('silverio_usuario_id')
  if (!uid) {
    list.innerHTML = '<p style="color:#557391;">No hay pedidos aún.</p>'
    return
  }

  try {
    const { data, error } = await supabase
      .from('pedidos')
      .select('*, productos(nombre), horarios_entregas(punto_entrega, fecha_entrega, bloque_horario)')
      .eq('usuario_id', uid)
      .order('creado_en', { ascending: false })
    if (error) throw error
    if (!data?.length) {
      list.innerHTML = '<p style="color:#557391;">Aún no tienes pedidos.</p>'
      return
    }
    list.innerHTML = data.map(p => `
      <div style="display:flex;gap:10px;align-items:center;background:#f3f8fd;border:1px solid #cfe0f2;padding:10px;border-radius:8px;margin-bottom:8px;">
        <img src="${qrDataUrl(p.codigo_qr || p.id, 76)}" style="width:64px;height:64px;background:#ffffff;border:1px solid #cfe0f2;padding:4px;border-radius:6px;" />
        <div style="font-size:0.83rem;color:#0f2942;">
          <strong>${escHtml(p.productos?.nombre || 'Producto')}</strong><br>
          <span style="font-family:monospace;color:#1558b0;font-weight:bold;">${escHtml(p.codigo_qr || '')}</span> · $${Number(p.monto_pagado || 0)} MXN<br>
          <span style="color:#4a6885;">${escHtml(p.estado_pedido || 'aceptado')}</span>
        </div>
      </div>
    `).join('')
  } catch (err) {
    console.error('Error mis pedidos:', err)
    list.innerHTML = '<p style="color:#1558b0;">Error al cargar pedidos.</p>'
  }
}

window.cerrarMisPedidos = function() {
  const modal = document.getElementById('my-orders-modal')
  if (modal) modal.style.display = 'none'
}

window.actualizarEstadoPedido = async function(id, estado) {
  try {
    const { error } = await supabase.from('pedidos').update({ estado_pedido: estado }).eq('id', id)
    if (error) throw error
    await cargarPedidosAdmin()
  } catch (err) {
    console.error('Error estado pedido:', err)
    alert('No se pudo cambiar el estado.')
  }
}

async function cargarPedidosAdmin() {
  const box = document.getElementById('admin-pedidos-container')
  const countEl = document.getElementById('admin-pedidos-contador')
  if (!box) return
  box.innerHTML = 'Cargando pedidos...'

  const filtro = (document.getElementById('filtro-estado-pedido')?.value || 'todos').toLowerCase()
  try {
    const { data, error } = await supabase
      .from('pedidos')
      .select('*, productos(nombre), horarios_entregas(punto_entrega, fecha_entrega, bloque_horario)')
      .order('creado_en', { ascending: false })
    if (error) throw error

    const lista = filtro === 'todos' ? (data || []) : (data || []).filter(p => String(p.estado_pedido || '').toLowerCase() === filtro)
    if (countEl) {
      countEl.innerText = `${lista.length} pedido(s) en vista (${filtro === 'todos' ? 'todos los estados' : filtro})`
    }

    if (!lista.length) {
      box.innerHTML = '<p style="color:#557391;">No hay pedidos en este filtro.</p>'
      return
    }

    box.innerHTML = `
      <table style="width:100%;min-width:780px;border-collapse:collapse;text-align:left;font-size:0.85rem;color:#0f2942;">
        <thead>
          <tr style="border-bottom:2px solid #cfe0f2;color:#1558b0;background:#f8fbff;">
            <th style="padding:10px 12px;">Código QR</th>
            <th style="padding:10px 12px;">Producto</th>
            <th style="padding:10px 12px;">Entrega</th>
            <th style="padding:10px 12px;">Monto</th>
            <th style="padding:10px 12px;">Estado</th>
            <th style="padding:10px 12px;">Cambiar estado</th>
          </tr>
        </thead>
        <tbody>
          ${lista.map(p => {
            const st = String(p.estado_pedido || 'aceptado').toLowerCase()
            const hor = p.horarios_entregas
            const entregaTxt = hor
              ? `${escHtml(hor.punto_entrega || '')}<br><span style="color:#557391;font-size:0.78rem;">${escHtml(formatoFechaDia(p.fecha_entrega_estimada || hor.fecha_entrega))} · ${escHtml(hor.bloque_horario || '')}</span>`
              : '<span style="color:#557391;">Sin horario</span>'

            return `
              <tr style="border-bottom:1px solid #e3eef9;">
                <td style="padding:10px 12px;font-family:monospace;color:#1558b0;font-weight:bold;white-space:nowrap;">${escHtml(p.codigo_qr || '-')}</td>
                <td style="padding:10px 12px;min-width:160px;">
                  <strong>${escHtml(p.productos?.nombre || 'Producto')}</strong>
                  ${p.entrega_recorrida_semana ? '<div style="margin-top:3px;"><span style="background:#eef6fe;color:#1d6fd8;border:1px solid #b8d1ea;border-radius:6px;padding:2px 6px;font-size:0.72rem;font-weight:600;">+1 semana</span></div>' : ''}
                </td>
                <td style="padding:10px 12px;min-width:190px;">${entregaTxt}</td>
                <td style="padding:10px 12px;color:#1558b0;font-weight:bold;white-space:nowrap;">$${Number(p.monto_pagado || 0)} MXN</td>
                <td style="padding:10px 12px;white-space:nowrap;">
                  <span style="display:inline-block;background:#f3f8fd;color:#0f2942;border:1px solid #c5daf0;border-radius:999px;padding:3px 9px;font-size:0.78rem;font-weight:600;">
                    ${escHtml(st)}
                  </span>
                </td>
                <td style="padding:10px 12px;white-space:nowrap;">
                  <select onchange="actualizarEstadoPedido('${escJs(p.id)}',this.value)" style="width:auto;min-width:155px;padding:6px 8px;margin:0;font-size:0.8rem;">
                    ${ESTADOS_PEDIDO.map(opt => `<option value="${opt}" ${st === opt ? 'selected' : ''}>${opt}</option>`).join('')}
                  </select>
                </td>
              </tr>
            `
          }).join('')}
        </tbody>
      </table>
    `
  } catch (err) {
    console.error('Error pedidos admin:', err)
    box.innerHTML = '<p style="color:#1558b0;">Error al cargar pedidos.</p>'
  }
}

async function cargarFinanzasAdmin() {
  const panel = document.getElementById('admin-finanzas-panel')
  if (!panel) return
  panel.innerHTML = 'Calculando...'

  try {
    const { data, error } = await supabase.from('pedidos').select('monto_pagado, estado_pedido')
    if (error) throw error
    const validos = (data || []).filter(p => String(p.estado_pedido || '').toLowerCase() !== 'cancelado')
    const total = validos.reduce((a, b) => a + Number(b.monto_pagado || 0), 0)
    const cobrado = validos
      .filter(p => ['pagado', 'entregado'].includes(String(p.estado_pedido || '').toLowerCase()))
      .reduce((a, b) => a + Number(b.monto_pagado || 0), 0)

    panel.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;">
        <div style="background:#f3f8fd;border:1px solid #cfe0f2;padding:14px;border-radius:8px;">
          <div style="font-size:0.8rem;color:#557391;">Total Activo</div>
          <div style="font-size:1.3rem;font-weight:bold;color:#1558b0;">$${total} MXN</div>
        </div>
        <div style="background:#f3f8fd;border:1px solid #cfe0f2;padding:14px;border-radius:8px;">
          <div style="font-size:0.8rem;color:#557391;">Pagado + Entregado</div>
          <div style="font-size:1.3rem;font-weight:bold;color:#1d6fd8;">$${cobrado} MXN</div>
        </div>
      </div>
    `
  } catch (err) {
    console.error('Error finanzas:', err)
    panel.innerHTML = '<p style="color:#1558b0;">Error al cargar finanzas.</p>'
  }
}

window.abrirEscanerQrAdmin = async function(origen = 'pedidos') {
  scannerOrigen = origen
  const modal = document.getElementById('qr-scanner-modal')
  const statusEl = document.getElementById('qr-scanner-status')
  const video = document.getElementById('qr-scanner-video')
  if (modal) modal.style.display = 'flex'
  if (statusEl) statusEl.innerText = 'Iniciando cámara...'

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      if (statusEl) statusEl.innerText = 'Ingresa el código QR manualmente.'
      return
    }
    scannerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    if (video) {
      video.srcObject = scannerStream
      await video.play()
    }
    if ('BarcodeDetector' in window) {
      const det = new window.BarcodeDetector({ formats: ['qr_code'] })
      if (statusEl) statusEl.innerText = 'Enfoca el código QR...'
      scannerTimer = setInterval(async () => {
        if (!video || video.readyState < 2) return
        try {
          const codes = await det.detect(video)
          if (codes?.[0]?.rawValue) {
            clearInterval(scannerTimer)
            scannerTimer = null
            const inp = document.getElementById('qr-manual-input')
            if (inp) inp.value = codes[0].rawValue.trim()
            await procesarQrEntrega(codes[0].rawValue.trim())
          }
        } catch {}
      }, 450)
    }
  } catch {
    if (statusEl) statusEl.innerText = 'Cámara no disponible; escribe el código QR abajo.'
  }
}

window.cerrarEscanerQrAdmin = function() {
  if (scannerTimer) {
    clearInterval(scannerTimer)
    scannerTimer = null
  }
  if (scannerStream) {
    scannerStream.getTracks().forEach(t => t.stop())
    scannerStream = null
  }
  const modal = document.getElementById('qr-scanner-modal')
  if (modal) modal.style.display = 'none'
}

window.confirmarEntregaPorCodigoQr = async function() {
  const code = (document.getElementById('qr-manual-input')?.value || '').trim()
  if (!code) {
    alert('Escribe o escanea un código QR.')
    return
  }
  await procesarQrEntrega(code)
}

async function procesarQrEntrega(codigo) {
  try {
    const { data, error } = await supabase.from('pedidos').select('id, codigo_qr, estado_pedido').ilike('codigo_qr', codigo)
    if (error) throw error
    if (!data?.length) {
      alert(`No existe pedido con QR "${codigo}".`)
      return
    }
    const { error: upErr } = await supabase.from('pedidos').update({ estado_pedido: 'entregado' }).eq('id', data[0].id)
    if (upErr) throw upErr
    alert(`Pedido ${data[0].codigo_qr} marcado como ENTREGADO.`)
    cerrarEscanerQrAdmin()
    if (scannerOrigen === 'pedidos') await cargarPedidosAdmin()
  } catch (err) {
    console.error('Error QR entrega:', err)
    alert('No se pudo confirmar la entrega.')
  }
}
```[cite: 14]
