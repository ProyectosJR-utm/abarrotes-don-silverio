import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import QRCode from 'https://esm.sh/qrcode@1.5.4';
import jsQR from 'https://esm.sh/jsqr@1.4.0';

// ==========================================
// 1. CONFIGURACIÓN Y CONEXIÓN A SUPABASE
// ==========================================
const SUPABASE_URL = 'https://cxpspkgubulxenpbbolq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_EeYye1woVZAcoGlSvrotCg_hnmPtJn8';
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const STORAGE_KEYS = {
  CLIENT_SESSION: 'don_silverio_client_session_v1',
  ADMIN_SESSION: 'don_silverio_admin_session_v1',
  CART: 'don_silverio_cart_v1',
  APPLIED_COUPON: 'don_silverio_coupon_v1'
};

// ==========================================
// 2. ESTADO GLOBAL DE LA APLICACIÓN
// ==========================================
let currentClient = null;
let isGuest = false;
let isAdmin = false;
let isAdminViewingClient = false;

let allProducts = [];
let filteredProducts = [];
let allHorarios = [];
let cart = [];
let appliedCoupon = null;

let galleryProduct = null;
let galleryIndex = 0;

let newProductImages = [];
let editingProductId = null;
let editingProductExistingImages = [];

let adminPedidosCache = [];
let calendarioFechaSeleccionada = '';
let calendarioMesActual = new Date();
let calendarioVisible = true;

let qrScannerStream = null;
let qrScannerRafId = null;
let qrScannerTarget = 'pedidos';
let qrScannerHandled = false;

let activePaymentMethod = 'efectivo';
let currentPaymentConcepto = '';
let toastTimeout = null;

// ==========================================
// 3. UTILIDADES GENERALES
// ==========================================
function formatMXN(amount) {
  const num = Number(amount) || 0;
  return `$${num.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} MXN`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? '').trim());
}

function getTodayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysToIsoDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getCurrentMonthKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function isSameMonthAsCurrent(dateValue) {
  if (!dateValue) return false;
  const iso = String(dateValue).slice(0, 10);
  return iso.startsWith(getCurrentMonthKey());
}

function parseImagesList(raw) {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim()).filter(Boolean);
  }
  if (!raw) return [];
  const str = String(raw).trim();
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x || '').trim()).filter(Boolean);
      }
    } catch {
      // continuar con split por coma
    }
  }
  return str
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function getProductImages(product) {
  const fromArray = parseImagesList(product?.imagenes_url);
  const fromSingle = parseImagesList(product?.imagen_url);
  const list = [...fromArray, ...fromSingle];
  if (list.length > 0) return list;
  return [
    'data:image/svg+xml;utf8,' +
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
          <rect width="400" height="300" fill="#1e1e1e"/>
          <text x="50%" y="47%" dominant-baseline="middle" text-anchor="middle" fill="#f4f4f4" font-family="sans-serif" font-size="20" font-weight="bold">Don Silverio</text>
          <text x="50%" y="58%" dominant-baseline="middle" text-anchor="middle" fill="#9e9e9e" font-family="sans-serif" font-size="14">Sin foto disponible</text>
        </svg>`
      )
  ];
}

function getProductStock(product) {
  if (product?.existencias !== undefined && product?.existencias !== null) {
    return Number(product.existencias) || 0;
  }
  if (product?.stock !== undefined && product?.stock !== null) {
    return Number(product.stock) || 0;
  }
  return product?.disponible === false ? 0 : 10;
}

function getOrderTotal(order) {
  return Number(order?.monto_pagado ?? order?.total ?? 0) || 0;
}

function getOrderStatus(order) {
  return String(order?.estado_pedido ?? order?.estado ?? 'aceptado');
}

function getHorarioCupoDisponible(h) {
  const max = Number(h?.cupo_maximo ?? 10);
  const ocupados = Number(h?.lugares_ocupados ?? 0);
  return Math.max(0, max - ocupados);
}

function getClientTierInfo(client) {
  const isPremium = Boolean(client?.es_premium) || String(client?.nivel || '').toLowerCase() === 'premium';
  return {
    isPremium,
    label: isPremium ? 'Premium (6%)' : 'Estándar (0%)',
    discountRate: isPremium ? 0.06 : 0,
    badgeClass: isPremium ? 'badge-premium' : 'badge-estandar'
  };
}

function computeOrderTotals(items, client, coupon) {
  const safeItems = Array.isArray(items) ? items : [];
  const subtotal = safeItems.reduce(
    (acc, item) => acc + (Number(item.precio) || 0) * (Number(item.cantidad) || 0),
    0
  );

  const tier = getClientTierInfo(client);
  const premiumDiscount = Number((subtotal * tier.discountRate).toFixed(2));
  const afterPremium = Math.max(0, subtotal - premiumDiscount);

  let couponDiscount = 0;
  if (coupon && subtotal > 0) {
    if (coupon.tipo === 'porcentaje') {
      const pct = Math.min(100, Math.max(0, Number(coupon.valor) || 0));
      couponDiscount = Number((afterPremium * (pct / 100)).toFixed(2));
    } else if (coupon.tipo === 'monto') {
      const monto = Math.max(0, Number(coupon.valor) || 0);
      couponDiscount = Math.min(afterPremium, monto);
    }
  }

  const total = Math.max(0, Number((afterPremium - couponDiscount).toFixed(2)));
  return {
    subtotal,
    premiumDiscount,
    couponDiscount,
    total
  };
}

function saveCartToStorage() {
  try {
    localStorage.setItem(STORAGE_KEYS.CART, JSON.stringify(cart));
  } catch {
    // ignorar error de almacenamiento
  }
}

function loadCartFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CART);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveClientSession(client, guest = false) {
  try {
    localStorage.setItem(
      STORAGE_KEYS.CLIENT_SESSION,
      JSON.stringify({ client: guest ? null : client, isGuest: Boolean(guest) })
    );
  } catch {
    // ignorar
  }
}

function clearClientSession() {
  try {
    localStorage.removeItem(STORAGE_KEYS.CLIENT_SESSION);
  } catch {
    // ignorar
  }
}

function saveAdminSession(active) {
  try {
    if (active) {
      localStorage.setItem(STORAGE_KEYS.ADMIN_SESSION, JSON.stringify({ loggedIn: true }));
    } else {
      localStorage.removeItem(STORAGE_KEYS.ADMIN_SESSION);
    }
  } catch {
    // ignorar
  }
}

function showToast(title, message) {
  const toast = document.getElementById('order-toast');
  const body = document.getElementById('order-toast-body');
  if (!toast || !body) return;
  const headerStrong = toast.querySelector('strong');
  if (headerStrong && title) headerStrong.textContent = title;
  body.innerHTML = message;
  toast.style.display = 'block';

  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.style.display = 'none';
  }, 6000);
}

window.ocultarAvisoPedido = function () {
  const toast = document.getElementById('order-toast');
  if (toast) toast.style.display = 'none';
};

// ==========================================
// 4. NAVEGACIÓN Y ACCESO (CLIENTE / ADMIN)
// ==========================================
function showScreen(screenId) {
  const welcome = document.getElementById('welcome-screen');
  const mainApp = document.getElementById('main-app');
  const adminDash = document.getElementById('admin-dashboard');

  if (welcome) welcome.style.display = screenId === 'welcome' ? 'flex' : 'none';
  if (mainApp) mainApp.style.display = screenId === 'client' ? 'block' : 'none';
  if (adminDash) adminDash.style.display = screenId === 'admin' ? 'block' : 'none';
}

window.cambiarModoAcceso = function (modo) {
  const btnLogin = document.getElementById('btn-mode-login');
  const btnRegister = document.getElementById('btn-mode-register');
  const loginBox = document.getElementById('client-code-box');
  const registerBox = document.getElementById('client-register-box');

  if (modo === 'registro') {
    btnLogin?.classList.remove('active');
    btnRegister?.classList.add('active');
    if (loginBox) loginBox.style.display = 'none';
    if (registerBox) registerBox.style.display = 'block';
  } else {
    btnRegister?.classList.remove('active');
    btnLogin?.classList.add('active');
    if (registerBox) registerBox.style.display = 'none';
    if (loginBox) loginBox.style.display = 'block';
  }
};

window.mostrarAdmin = function () {
  const clientOptions = document.getElementById('client-options');
  const adminLogin = document.getElementById('admin-login');
  if (clientOptions) clientOptions.style.display = 'none';
  if (adminLogin) adminLogin.style.display = 'block';
};

window.ocultarAdmin = function () {
  const clientOptions = document.getElementById('client-options');
  const adminLogin = document.getElementById('admin-login');
  if (adminLogin) adminLogin.style.display = 'none';
  if (clientOptions) clientOptions.style.display = 'block';
};

function updateClientHeaderUI() {
  const badge = document.getElementById('user-badge');
  const tierBadge = document.getElementById('user-tier-badge');
  const btnVolverAdmin = document.getElementById('btn-volver-admin');

  if (btnVolverAdmin) {
    btnVolverAdmin.style.display = isAdmin && isAdminViewingClient ? 'inline-block' : 'none';
  }

  if (isGuest || !currentClient) {
    if (badge) badge.textContent = 'Modo Invitado';
    if (tierBadge) {
      tierBadge.textContent = 'Nivel: Estándar (0%)';
      tierBadge.className = 'badge-nivel badge-estandar';
    }
    return;
  }

  const nombreCompleto = `${currentClient.nombre || ''} ${currentClient.apellido || ''}`.trim() || 'Cliente';
  const codigo = currentClient.dni_cliente ? ` · ${currentClient.dni_cliente}` : '';
  if (badge) badge.textContent = `${nombreCompleto}${codigo}`;

  const tier = getClientTierInfo(currentClient);
  if (tierBadge) {
    tierBadge.textContent = `Nivel: ${tier.label}`;
    tierBadge.className = `badge-nivel ${tier.badgeClass}`;
  }
}

function updateCartCountUI() {
  const el = document.getElementById('cart-count');
  if (!el) return;
  const totalQty = cart.reduce((sum, item) => sum + (Number(item.cantidad) || 0), 0);
  el.textContent = String(totalQty);
}

async function enterClientApp(client, guest = false) {
  currentClient = guest ? null : client;
  isGuest = Boolean(guest);
  isAdminViewingClient = Boolean(isAdmin && !guest && !client);

  saveClientSession(currentClient, isGuest);
  updateClientHeaderUI();
  updateCartCountUI();
  showScreen('client');

  await Promise.all([cargarCatalogoCliente(), cargarHorariosCache()]);
}

window.ingresarComoInvitado = async function () {
  await enterClientApp(null, true);
};

window.ingresarConNombreYContacto = async function () {
  const nameInput = document.getElementById('login-client-name')?.value.trim() || '';
  const contactInput = document.getElementById('login-client-contact')?.value.trim() || '';

  if (!nameInput || !contactInput) {
    alert('Escribe tu nombre y tu celular o correo electrónico.');
    return;
  }

  const cleanPhone = contactInput.replace(/\D/g, '');
  const isEmail = contactInput.includes('@');

  try {
    let query = supabase.from('clientes').select('*');
    if (isEmail) {
      query = query.ilike('correo', contactInput);
    } else if (cleanPhone.length >= 7) {
      query = query.ilike('telefono', `%${cleanPhone}%`);
    } else {
      alert('Ingresa un correo válido o un celular de 10 dígitos.');
      return;
    }

    const { data, error } = await query.limit(10);
    if (error) throw error;

    const matched =
      (data || []).find((c) => {
        const full = `${c.nombre || ''} ${c.apellido || ''}`.toLowerCase();
        return (
          full.includes(nameInput.toLowerCase()) ||
          String(c.nombre || '').toLowerCase().includes(nameInput.toLowerCase())
        );
      }) || (data && data[0]);

    if (!matched) {
      alert('No encontramos una cuenta con esos datos. Puedes registrarte en la pestaña "Registrarme".');
      return;
    }

    await enterClientApp(matched, false);
  } catch (err) {
    console.error(err);
    alert(`Error al iniciar sesión: ${err.message || err}`);
  }
};

window.entrarConCodigoUnico = async function () {
  const code = (document.getElementById('client-unique-code')?.value || '').trim().toUpperCase();
  if (!code) {
    alert('Ingresa tu código único.');
    return;
  }

  try {
    const { data, error } = await supabase
      .from('clientes')
      .select('*')
      .ilike('dni_cliente', code)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      alert('Código único no encontrado.');
      return;
    }

    await enterClientApp(data, false);
  } catch (err) {
    console.error(err);
    alert(`Error al buscar código: ${err.message || err}`);
  }
};

function generateUniqueClientCode() {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `ADS-${rand}`;
}

window.registrarOIngresarCliente = async function () {
  const nombre = (document.getElementById('client-first-name')?.value || '').trim();
  const apellido = (document.getElementById('client-last-name')?.value || '').trim();
  const correo = (document.getElementById('client-email')?.value || '').trim();
  const telefono = (document.getElementById('client-phone')?.value || '').trim();

  if (!nombre) {
    alert('Escribe tu nombre.');
    return;
  }
  if (!correo && !telefono) {
    alert('Escribe tu correo electrónico o tu número de celular.');
    return;
  }

  try {
    if (correo) {
      const { data: existingEmail } = await supabase
        .from('clientes')
        .select('*')
        .ilike('correo', correo)
        .maybeSingle();
      if (existingEmail) {
        alert(`Ya existías con el código ${existingEmail.dni_cliente}. Entrando a tu cuenta...`);
        await enterClientApp(existingEmail, false);
        return;
      }
    }

    const cleanPhone = telefono.replace(/\D/g, '');
    if (cleanPhone.length >= 10) {
      const { data: existingPhone } = await supabase
        .from('clientes')
        .select('*')
        .ilike('telefono', `%${cleanPhone.slice(-10)}%`)
        .maybeSingle();
      if (existingPhone) {
        alert(`Ya existías con el código ${existingPhone.dni_cliente}. Entrando a tu cuenta...`);
        await enterClientApp(existingPhone, false);
        return;
      }
    }

    let codigoUnico = generateUniqueClientCode();
    for (let i = 0; i < 5; i++) {
      const { data: clash } = await supabase
        .from('clientes')
        .select('id')
        .eq('dni_cliente', codigoUnico)
        .maybeSingle();
      if (!clash) break;
      codigoUnico = generateUniqueClientCode();
    }

    const payload = {
      nombre,
      apellido: apellido || null,
      correo: correo || null,
      telefono: telefono || null,
      dni_cliente: codigoUnico,
      es_invitado: false
    };

    const { data: created, error } = await supabase
      .from('clientes')
      .insert([payload])
      .select()
      .single();

    if (error) throw error;

    alert(`¡Bienvenido/a a Abarrotes Don Silverio! Tu código único es: ${created.dni_cliente}`);
    await enterClientApp(created, false);
  } catch (err) {
    console.error(err);
    alert(`Error al registrar cliente: ${err.message || err}`);
  }
};

window.cerrarSesionCliente = function () {
  currentClient = null;
  isGuest = false;
  isAdminViewingClient = false;
  appliedCoupon = null;
  clearClientSession();
  showScreen('welcome');
  window.ocultarAdmin();
};

window.verificarAdmin = async function () {
  const email = (document.getElementById('admin-email')?.value || '').trim();
  const password = document.getElementById('admin-password')?.value || '';

  if (!email || !password) {
    alert('Ingresa correo y contraseña de administrador.');
    return;
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;

    if (!data?.user) {
      alert('No se pudo iniciar sesión.');
      return;
    }

    isAdmin = true;
    isAdminViewingClient = false;
    saveAdminSession(true);
    await abrirPanelAdmin();
  } catch (err) {
    console.error(err);
    alert(`Acceso denegado: ${err.message || err}`);
  }
};

async function abrirPanelAdmin() {
  isAdmin = true;
  isAdminViewingClient = false;
  showScreen('admin');
  await Promise.all([
    cargarClientesYClavesAdmin(),
    cargarTopCompradorasAdmin(),
    cargarPrendasAdmin(),
    cargarLugaresAdmin(),
    cargarPedidosAdmin(),
    cargarFinanzasAdmin()
  ]);
}

window.verComoClienteAdmin = async function () {
  isAdminViewingClient = true;
  currentClient = null;
  isGuest = true;
  updateClientHeaderUI();
  updateCartCountUI();
  showScreen('client');
  await Promise.all([cargarCatalogoCliente(), cargarHorariosCache()]);
};

window.volverAPanelAdmin = async function () {
  if (!isAdmin) return;
  await abrirPanelAdmin();
};

window.cerrarAdmin = async function () {
  try {
    await supabase.auth.signOut();
  } catch {
    // ignorar
  }
  isAdmin = false;
  isAdminViewingClient = false;
  saveAdminSession(false);
  showScreen('welcome');
  window.ocultarAdmin();
};

window.cambiarPestana = function (tabName) {
  const tabs = document.querySelectorAll('.nav-tab');
  const contents = document.querySelectorAll('.tab-content');

  tabs.forEach((btn) => {
    const match = btn.getAttribute('onclick')?.includes(`'${tabName}'`);
    btn.classList.toggle('active', Boolean(match));
  });

  contents.forEach((sec) => {
    sec.classList.toggle('active', sec.id === `tab-${tabName}`);
  });

  if (tabName === 'clientes') cargarClientesYClavesAdmin();
  if (tabName === 'compradoras') cargarTopCompradorasAdmin();
  if (tabName === 'prendas') cargarPrendasAdmin();
  if (tabName === 'lugares') cargarLugaresAdmin();
  if (tabName === 'pedidos') cargarPedidosAdmin();
  if (tabName === 'finanzas') cargarFinanzasAdmin();
};

// ==========================================
// 5. CATÁLOGO DE CLIENTE Y GALERÍA DE FOTOS
// ==========================================
async function cargarCatalogoCliente() {
  const listEl = document.getElementById('product-list');
  if (listEl) {
    listEl.innerHTML = `<p style="color: #aaa;">Cargando productos de Abarrotes Don Silverio...</p>`;
  }

  try {
    const { data, error } = await supabase
      .from('productos')
      .select('*')
      .order('creado_en', { ascending: false });

    if (error) throw error;
    allProducts = data || [];
    poblarFiltrosCatalogo();
    window.filtrarCatalogo();
  } catch (err) {
    console.error(err);
    if (listEl) {
      listEl.innerHTML = `<p style="color: #ff6b81;">Error al cargar catálogo: ${escapeHtml(err.message || err)}</p>`;
    }
  }
}

function poblarFiltrosCatalogo() {
  const catSelect = document.getElementById('catalog-category-filter');
  const sizeSelect = document.getElementById('catalog-size-filter');
  const quickChips = document.getElementById('quick-category-chips');

  const categories = [...new Set(allProducts.map((p) => (p.categoria || '').trim()).filter(Boolean))];
  const sizes = [...new Set(allProducts.map((p) => (p.talla || '').trim()).filter(Boolean))];

  const currentCat = catSelect?.value || 'TODAS';
  const currentSize = sizeSelect?.value || 'TODAS';

  if (catSelect) {
    catSelect.innerHTML =
      `<option value="TODAS">Todas las categorías</option>` +
      categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    catSelect.value = categories.includes(currentCat) ? currentCat : 'TODAS';
  }

  if (sizeSelect) {
    sizeSelect.innerHTML =
      `<option value="TODAS">Todas las presentaciones</option>` +
      sizes.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    sizeSelect.value = sizes.includes(currentSize) ? currentSize : 'TODAS';
  }

  if (quickChips) {
    const topFive = categories.slice(0, 5);
    const activeCat = catSelect?.value || 'TODAS';
    quickChips.innerHTML =
      `<button type="button" class="quick-chip ${activeCat === 'TODAS' ? 'active' : ''}" onclick="seleccionarCategoriaRapida('TODAS')">Todo</button>` +
      topFive
        .map(
          (c) =>
            `<button type="button" class="quick-chip ${normalizeText(activeCat) === normalizeText(c) ? 'active' : ''}" onclick="seleccionarCategoriaRapida('${escapeHtml(c.replace(/'/g, "\\'"))}')">${escapeHtml(c)}</button>`
        )
        .join('');
  }
}

window.seleccionarCategoriaRapida = function (category) {
  const catSelect = document.getElementById('catalog-category-filter');
  if (catSelect) catSelect.value = category;
  poblarFiltrosCatalogo();
  window.filtrarCatalogo();
};

window.limpiarFiltrosCatalogo = function () {
  const searchInput = document.getElementById('catalog-search');
  const catSelect = document.getElementById('catalog-category-filter');
  const sizeSelect = document.getElementById('catalog-size-filter');
  if (searchInput) searchInput.value = '';
  if (catSelect) catSelect.value = 'TODAS';
  if (sizeSelect) sizeSelect.value = 'TODAS';
  poblarFiltrosCatalogo();
  window.filtrarCatalogo();
};

window.filtrarCatalogo = function () {
  const q = normalizeText(document.getElementById('catalog-search')?.value || '');
  const cat = document.getElementById('catalog-category-filter')?.value || 'TODAS';
  const size = document.getElementById('catalog-size-filter')?.value || 'TODAS';

  poblarFiltrosCatalogo();

  filteredProducts = allProducts.filter((p) => {
    const stock = getProductStock(p);
    if (stock <= 0 || p.disponible === false) return false;

    if (cat !== 'TODAS' && normalizeText(p.categoria) !== normalizeText(cat)) {
      return false;
    }
    if (size !== 'TODAS' && normalizeText(p.talla) !== normalizeText(size)) {
      return false;
    }
    if (q) {
      const hay = normalizeText(
        `${p.nombre || ''} ${p.categoria || ''} ${p.talla || ''} ${p.descripcion || ''}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  renderCatalogoCliente();
};

function renderCatalogoCliente() {
  const container = document.getElementById('product-list');
  if (!container) return;

  if (!filteredProducts.length) {
    container.innerHTML = `
      <div style="grid-column: 1 / -1; background: #1e1e1e; border: 1px solid #333; padding: 24px; text-align: center; color: #aaa;">
        No encontramos productos con esos filtros.
      </div>
    `;
    return;
  }

  container.innerHTML = filteredProducts
    .map((p) => {
      const imgs = getProductImages(p);
      const stock = getProductStock(p);
      const weekDelay = Boolean(p.entrega_una_semana);
      const inCart = cart.find((item) => item.id === p.id);
      const qtyInCart = inCart ? inCart.cantidad : 0;

      return `
        <article style="background: #1e1e1e; border: 1px solid #333; padding: 12px; display: flex; flex-direction: column; justify-content: space-between;">
          <div>
            <div style="position: relative; background: #141414; border: 1px solid #2b2b2b; overflow: hidden; margin-bottom: 10px; cursor: pointer;" onclick="abrirGaleriaPrenda('${escapeHtml(p.id)}', 0)">
              <img src="${escapeHtml(imgs[0])}" alt="${escapeHtml(p.nombre)}" style="width: 100%; height: 180px; object-fit: cover; display: block;" />
              ${
                imgs.length > 1
                  ? `<span style="position: absolute; bottom: 6px; right: 6px; background: rgba(0,0,0,0.8); color: #fff; font-size: 11px; padding: 2px 7px; border: 1px solid #555;">+${imgs.length - 1} fotos</span>`
                  : ''
              }
            </div>

            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
              <h3 style="margin: 0; font-size: 15px; color: #fff;">${escapeHtml(p.nombre)}</h3>
              <strong style="color: #66d982; font-size: 14px; white-space: nowrap;">${formatMXN(p.precio)}</strong>
            </div>

            <div style="display: flex; flex-wrap: wrap; gap: 5px; margin: 8px 0; font-size: 11px;">
              ${p.categoria ? `<span style="background: #262626; border: 1px solid #444; padding: 2px 7px; color: #ddd;">${escapeHtml(p.categoria)}</span>` : ''}
              ${p.talla ? `<span style="background: #17273b; border: 1px solid #007bff; color: #8ec5ff; padding: 2px 7px; font-weight: bold;">${escapeHtml(p.talla)}</span>` : ''}
              <span style="background: #262626; border: 1px solid #444; color: #aaa; padding: 2px 7px;">Stock: ${stock}</span>
            </div>

            ${
              weekDelay
                ? `<div style="background: #3b2d00; color: #ffd54f; border: 1px solid #f39c12; font-size: 11px; font-weight: bold; padding: 4px 8px; margin-bottom: 8px;">
                     Entrega en +1 semana (por disponibilidad)
                   </div>`
                : ''
            }

            ${
              p.descripcion
                ? `<p style="margin: 0 0 10px 0; font-size: 12px; color: #bbb; line-height: 1.38;">${escapeHtml(p.descripcion)}</p>`
                : ''
            }
          </div>

          <button class="btn-primary" style="margin-top: 6px;" onclick="agregarAlCarrito('${escapeHtml(p.id)}')">
            Agregar al carrito${qtyInCart > 0 ? ` (${qtyInCart})` : ''}
          </button>
        </article>
      `;
    })
    .join('');
}

window.abrirGaleriaPrenda = function (productId, startIndex = 0) {
  const prod = allProducts.find((p) => String(p.id) === String(productId));
  if (!prod) return;

  galleryProduct = prod;
  const imgs = getProductImages(prod);
  galleryIndex = Math.max(0, Math.min(startIndex, imgs.length - 1));

  const titleEl = document.getElementById('gallery-title');
  const subEl = document.getElementById('gallery-subtitle');
  const descEl = document.getElementById('gallery-description');
  const modal = document.getElementById('gallery-modal');

  if (titleEl) titleEl.textContent = prod.nombre || 'Producto';
  if (subEl) {
    const meta = [prod.categoria, prod.talla, formatMXN(prod.precio)].filter(Boolean).join(' · ');
    subEl.textContent = meta;
  }
  if (descEl) descEl.textContent = prod.descripcion || '';

  renderGaleriaPrenda();
  if (modal) modal.style.display = 'flex';
};

function renderGaleriaPrenda() {
  if (!galleryProduct) return;
  const imgs = getProductImages(galleryProduct);
  const mainImg = document.getElementById('gallery-main-img');
  const counter = document.getElementById('gallery-counter');
  const thumbs = document.getElementById('gallery-thumbs');
  const prevBtn = document.getElementById('gallery-prev-btn');
  const nextBtn = document.getElementById('gallery-next-btn');

  if (mainImg) mainImg.src = imgs[galleryIndex] || imgs[0];
  if (counter) counter.textContent = `Foto ${galleryIndex + 1} de ${imgs.length}`;

  if (prevBtn) prevBtn.style.display = imgs.length > 1 ? 'inline-block' : 'none';
  if (nextBtn) nextBtn.style.display = imgs.length > 1 ? 'inline-block' : 'none';

  if (thumbs) {
    thumbs.innerHTML = imgs
      .map(
        (src, idx) => `
          <img
            src="${escapeHtml(src)}"
            alt="Miniatura ${idx + 1}"
            onclick="seleccionarFotoGaleria(${idx})"
            style="width: 54px; height: 54px; object-fit: cover; cursor: pointer; border: 2px solid ${
              idx === galleryIndex ? '#007bff' : '#444'
            };"
          />
        `
      )
      .join('');
  }
}

window.moverGaleriaPrenda = function (delta) {
  if (!galleryProduct) return;
  const imgs = getProductImages(galleryProduct);
  if (!imgs.length) return;
  galleryIndex = (galleryIndex + delta + imgs.length) % imgs.length;
  renderGaleriaPrenda();
};

window.seleccionarFotoGaleria = function (index) {
  galleryIndex = index;
  renderGaleriaPrenda();
};

window.cerrarGaleriaPrenda = function () {
  const modal = document.getElementById('gallery-modal');
  if (modal) modal.style.display = 'none';
  galleryProduct = null;
};

// ==========================================
// 6. CARRITO, CUPONES Y HORARIOS DE ENTREGA
// ==========================================
window.agregarAlCarrito = function (productId) {
  const prod = allProducts.find((p) => String(p.id) === String(productId));
  if (!prod) return;

  const stock = getProductStock(prod);
  if (stock <= 0 || prod.disponible === false) {
    alert('Este producto está agotado.');
    return;
  }

  const existing = cart.find((item) => String(item.id) === String(prod.id));
  if (existing) {
    if (existing.cantidad + 1 > stock) {
      alert(`Solo hay ${stock} disponibles de ${prod.nombre}.`);
      return;
    }
    existing.cantidad += 1;
  } else {
    cart.push({
      id: prod.id,
      nombre: prod.nombre,
      precio: Number(prod.precio) || 0,
      talla: prod.talla || '',
      categoria: prod.categoria || '',
      entrega_una_semana: Boolean(prod.entrega_una_semana),
      cantidad: 1
    });
  }

  saveCartToStorage();
  updateCartCountUI();
  window.filtrarCatalogo();
  showToast('Agregado al carrito', `${escapeHtml(prod.nombre)} se añadió a tu carrito.`);
};

window.cambiarCantidadCarrito = function (productId, delta) {
  const idx = cart.findIndex((item) => String(item.id) === String(productId));
  if (idx === -1) return;

  const item = cart[idx];
  const prod = allProducts.find((p) => String(p.id) === String(productId));
  const maxStock = prod ? getProductStock(prod) : item.cantidad;

  const nextQty = item.cantidad + delta;
  if (nextQty <= 0) {
    cart.splice(idx, 1);
  } else if (nextQty > maxStock) {
    alert(`Solo hay ${maxStock} disponibles.`);
    return;
  } else {
    item.cantidad = nextQty;
  }

  saveCartToStorage();
  updateCartCountUI();
  window.filtrarCatalogo();
  renderCarritoModal();
};

window.eliminarDelCarrito = function (productId) {
  cart = cart.filter((item) => String(item.id) !== String(productId));
  saveCartToStorage();
  updateCartCountUI();
  window.filtrarCatalogo();
  renderCarritoModal();
};

async function cargarHorariosCache() {
  try {
    const { data, error } = await supabase
      .from('horarios_entregas')
      .select('*')
      .order('fecha_entrega', { ascending: true });

    if (error) throw error;
    allHorarios = data || [];
  } catch (err) {
    console.error('Error cargando horarios:', err);
    allHorarios = [];
  }
}

function poblarPuntosEntregaCarrito() {
  const selectPunto = document.getElementById('select-punto-entrega');
  const selectHorario = document.getElementById('select-horario-entrega');
  if (!selectPunto || !selectHorario) return;

  const today = getTodayIsoDate();
  const availableHorarios = allHorarios.filter((h) => {
    const cupo = getHorarioCupoDisponible(h);
    return cupo > 0 && (!h.fecha_entrega || String(h.fecha_entrega).slice(0, 10) >= today);
  });

  const puntos = [...new Set(availableHorarios.map((h) => (h.punto_entrega || '').trim()).filter(Boolean))];

  if (!puntos.length) {
    selectPunto.innerHTML = `<option value="">No hay puntos de entrega disponibles</option>`;
    selectHorario.innerHTML = `<option value="">Sin horarios disponibles</option>`;
    return;
  }

  selectPunto.innerHTML =
    `<option value="">Selecciona un punto de entrega...</option>` +
    puntos.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');

  selectHorario.innerHTML = `<option value="">Selecciona primero un lugar</option>`;
}

window.actualizarHorariosDisponibles = function () {
  const punto = document.getElementById('select-punto-entrega')?.value || '';
  const selectHorario = document.getElementById('select-horario-entrega');
  if (!selectHorario) return;

  if (!punto) {
    selectHorario.innerHTML = `<option value="">Selecciona primero un lugar</option>`;
    return;
  }

  const today = getTodayIsoDate();
  const matches = allHorarios.filter((h) => {
    const cupo = getHorarioCupoDisponible(h);
    return (
      (h.punto_entrega || '').trim() === punto &&
      cupo > 0 &&
      (!h.fecha_entrega || String(h.fecha_entrega).slice(0, 10) >= today)
    );
  });

  if (!matches.length) {
    selectHorario.innerHTML = `<option value="">Sin horarios con cupo en este lugar</option>`;
    return;
  }

  selectHorario.innerHTML = matches
    .map((h) => {
      const cupo = getHorarioCupoDisponible(h);
      const fechaStr = String(h.fecha_entrega || '').slice(0, 10);
      const bloque = h.bloque_horario || '';
      const desc = h.dia_semana ? ` (${h.dia_semana})` : '';
      return `<option value="${escapeHtml(h.id)}">${escapeHtml(fechaStr)} · ${escapeHtml(bloque)}${escapeHtml(desc)} [${cupo} cupo(s)]</option>`;
    })
    .join('');
};

window.aplicarClaveUnicaCarrito = async function () {
  const feedback = document.getElementById('cupon-feedback');
  const code = (document.getElementById('input-cupon-cliente')?.value || '').trim().toUpperCase();
  appliedCoupon = null;
  if (feedback) {
    feedback.textContent = code
      ? 'La tabla de cupones no está activa en este proyecto.'
      : 'Clave removida.';
    feedback.style.color = '#aaa';
  }
  renderCarritoModal();
};

function renderCarritoModal() {
  const itemsEl = document.getElementById('cart-items');
  const tierBanner = document.getElementById('cart-tier-banner');
  const weekBanner = document.getElementById('cart-week-delay-banner');
  const subEl = document.getElementById('cart-subtotal');
  const premEl = document.getElementById('cart-premium-discount');
  const discEl = document.getElementById('cart-discount');
  const totEl = document.getElementById('cart-total');

  const tier = getClientTierInfo(currentClient);
  if (tierBanner) {
    tierBanner.innerHTML = `Nivel actual: <strong>${escapeHtml(tier.label)}</strong> · ${
      tier.isPremium
        ? 'Tienes 6% de descuento automático en tu pedido.'
        : 'Acumula compras para alcanzar el nivel Premium (6%).'
    }`;
  }

  const hasWeekDelay = cart.some((item) => Boolean(item.entrega_una_semana));
  if (weekBanner) {
    weekBanner.style.display = hasWeekDelay ? 'block' : 'none';
    weekBanner.innerHTML =
      'Tu carrito incluye al menos un producto marcado con <strong>Entrega en +1 semana</strong> por disponibilidad.';
  }

  if (itemsEl) {
    if (!cart.length) {
      itemsEl.innerHTML = `<p style="color: #aaa; text-align: center; padding: 12px 0;">Tu carrito está vacío.</p>`;
    } else {
      itemsEl.innerHTML = cart
        .map((item) => {
          const lineTotal = (Number(item.precio) || 0) * (Number(item.cantidad) || 0);
          return `
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 9px; border: 1px solid #333; background: #181818; margin-bottom: 8px;">
              <div>
                <strong style="color: #fff;">${escapeHtml(item.nombre)}</strong>
                <div style="font-size: 12px; color: #aaa;">
                  ${item.talla ? `${escapeHtml(item.talla)} · ` : ''}${formatMXN(item.precio)} c/u
                  ${item.entrega_una_semana ? ' · <span style="color: #ffd54f;">+1 semana</span>' : ''}
                </div>
              </div>

              <div style="display: flex; align-items: center; gap: 6px;">
                <button class="pill-btn" style="padding: 3px 8px;" onclick="cambiarCantidadCarrito('${escapeHtml(item.id)}', -1)">-</button>
                <strong style="min-width: 18px; text-align: center;">${item.cantidad}</strong>
                <button class="pill-btn" style="padding: 3px 8px;" onclick="cambiarCantidadCarrito('${escapeHtml(item.id)}', 1)">+</button>
                <span style="min-width: 76px; text-align: right; font-weight: bold; font-size: 12px;">${formatMXN(lineTotal)}</span>
                <button class="close-btn" style="padding: 3px 8px;" onclick="eliminarDelCarrito('${escapeHtml(item.id)}')">✕</button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  const totals = computeOrderTotals(cart, currentClient, appliedCoupon);
  if (subEl) subEl.textContent = formatMXN(totals.subtotal);
  if (premEl) premEl.textContent = `-${formatMXN(totals.premiumDiscount)}`;
  if (discEl) discEl.textContent = `-${formatMXN(totals.couponDiscount)}`;
  if (totEl) totEl.textContent = formatMXN(totals.total);
}

window.abrirCarrito = async function () {
  await cargarHorariosCache();
  poblarPuntosEntregaCarrito();
  renderCarritoModal();
  const modal = document.getElementById('cart-modal');
  if (modal) modal.style.display = 'flex';
};

window.cerrarCarrito = function () {
  const modal = document.getElementById('cart-modal');
  if (modal) modal.style.display = 'none';
};

// ==========================================
// 7. OPCIONES DE PAGO, PEDIDOS Y COMPROBANTE QR
// ==========================================
window.abrirOpcionesPago = function () {
  if (!cart.length) {
    alert('Tu carrito está vacío.');
    return;
  }

  const punto = document.getElementById('select-punto-entrega')?.value || '';
  const horarioId = document.getElementById('select-horario-entrega')?.value || '';

  if (!punto || !horarioId) {
    alert('Selecciona un punto de entrega y una fecha/horario disponible.');
    return;
  }

  const totals = computeOrderTotals(cart, currentClient, appliedCoupon);
  const clientCode = currentClient?.dni_cliente || 'INVITADO';
  const randSuffix = Math.floor(1000 + Math.random() * 9000);
  currentPaymentConcepto = `DON-SILVERIO-${clientCode}-${randSuffix}`;

  const totalEl = document.getElementById('payment-total-text');
  const conceptoEl = document.getElementById('payment-concepto-text');
  const waLink = document.getElementById('wa-link-raul');

  if (totalEl) totalEl.textContent = formatMXN(totals.total);
  if (conceptoEl) conceptoEl.textContent = currentPaymentConcepto;

  if (waLink) {
    const msg = encodeURIComponent(
      `Hola Raul, soy ${currentClient?.nombre || 'cliente'} (${clientCode}). Realicé el pago de ${formatMXN(totals.total)} con concepto ${currentPaymentConcepto} para Abarrotes Don Silverio.`
    );
    waLink.href = `https://wa.me/529514235423?text=${msg}`;
  }

  seleccionarMetodoPagoModal('efectivo');
  const modal = document.getElementById('payment-options-modal');
  if (modal) modal.style.display = 'flex';
};

window.cerrarOpcionesPago = function () {
  const modal = document.getElementById('payment-options-modal');
  if (modal) modal.style.display = 'none';
};

window.seleccionarMetodoPagoModal = function (metodo) {
  activePaymentMethod = metodo;

  const tabs = {
    efectivo: document.getElementById('btn-tab-efectivo'),
    mercadopago: document.getElementById('btn-tab-mercadopago'),
    transferencia: document.getElementById('btn-tab-transferencia')
  };
  const panels = {
    efectivo: document.getElementById('panel-pago-efectivo'),
    mercadopago: document.getElementById('panel-pago-mercadopago'),
    transferencia: document.getElementById('panel-pago-transferencia')
  };

  Object.entries(tabs).forEach(([key, btn]) => {
    if (!btn) return;
    const isActive = key === metodo;
    btn.style.background = isActive ? '#28a745' : '#262626';
    btn.style.color = isActive ? '#fff' : '#ddd';
  });

  Object.entries(panels).forEach(([key, panel]) => {
    if (!panel) return;
    panel.style.display = key === metodo ? 'block' : 'none';
  });
};

window.copiarConceptoPago = function () {
  if (!currentPaymentConcepto) return;
  window.copiarTextoRapido(currentPaymentConcepto, 'Concepto');
};

window.copiarTextoRapido = async function (text, label = 'Texto') {
  try {
    await navigator.clipboard.writeText(String(text));
    alert(`${label} copiado al portapapeles.`);
  } catch {
    alert(`${label}: ${text}`);
  }
};

async function descontarStockProductos(items) {
  for (const item of items) {
    const qty = Number(item.cantidad) || 0;
    if (!qty) continue;
    const { data: prod } = await supabase
      .from('productos')
      .select('id, existencias')
      .eq('id', item.id)
      .maybeSingle();

    if (prod) {
      const nextStock = Math.max(0, (Number(prod.existencias) || 0) - qty);
      await supabase
        .from('productos')
        .update({ existencias: nextStock, disponible: nextStock > 0 })
        .eq('id', prod.id);
    }
  }
}

async function ajustarCupoHorarioPorPedido(horarioId, deltaOcupados) {
  if (!horarioId) return;
  const { data: hor } = await supabase
    .from('horarios_entregas')
    .select('id, lugares_ocupados, cupo_maximo')
    .eq('id', horarioId)
    .maybeSingle();

  if (!hor) return;
  const ocupados = Number(hor.lugares_ocupados ?? 0);
  const maxCupo = Number(hor.cupo_maximo ?? 10);
  const nextOcupados = Math.max(0, Math.min(maxCupo, ocupados + deltaOcupados));
  await supabase.from('horarios_entregas').update({ lugares_ocupados: nextOcupados }).eq('id', hor.id);
}

window.finalizarCompra = async function (metodoPago) {
  if (!cart.length) {
    alert('Tu carrito está vacío.');
    return;
  }

  const horarioId = document.getElementById('select-horario-entrega')?.value || '';
  const horarioObj = allHorarios.find((h) => String(h.id) === String(horarioId));
  if (!horarioObj) {
    alert('Selecciona un horario de entrega válido.');
    return;
  }

  const totals = computeOrderTotals(cart, currentClient, appliedCoupon);
  const clientCode = currentClient?.dni_cliente || 'INVITADO';
  const qrCode = `QR-${clientCode}-${Date.now().toString().slice(-6)}`;
  const hasWeekDelay = cart.some((item) => Boolean(item.entrega_una_semana));

  const estadoInicial =
    metodoPago === 'efectivo'
      ? 'aceptado'
      : metodoPago === 'tarjeta'
      ? 'pagado'
      : 'confirmacion de pago';

  const itemsSnapshot = cart.map((item) => ({
    id: item.id,
    nombre: item.nombre,
    cantidad: item.cantidad,
    precio: item.precio,
    talla: item.talla || '',
    entrega_una_semana: Boolean(item.entrega_una_semana)
  }));

  const pedidoPayload = {
    cliente_id: isUuid(currentClient?.id) ? currentClient.id : null,
    producto_id: itemsSnapshot[0]?.id && isUuid(itemsSnapshot[0].id) ? itemsSnapshot[0].id : null,
    horario_entrega_id: isUuid(horarioObj.id) ? horarioObj.id : null,
    monto_pagado: totals.total,
    estado_pedido: estadoInicial,
    codigo_qr: qrCode,
    concepto: currentPaymentConcepto || qrCode,
    metodo_pago: metodoPago,
    entrega_recorrida_semana: hasWeekDelay
  };

  try {
    const { data: createdOrder, error } = await supabase
      .from('pedidos')
      .insert([pedidoPayload])
      .select()
      .single();

    if (error) throw error;

    await descontarStockProductos(itemsSnapshot);
    await ajustarCupoHorarioPorPedido(horarioObj.id, 1);

    cart = [];
    appliedCoupon = null;
    saveCartToStorage();
    updateCartCountUI();

    window.cerrarOpcionesPago();
    window.cerrarCarrito();
    await Promise.all([cargarCatalogoCliente(), cargarHorariosCache()]);
    await mostrarComprobanteQr({
      ...(createdOrder || pedidoPayload),
      cliente_nombre: currentClient
        ? `${currentClient.nombre || ''} ${currentClient.apellido || ''}`.trim()
        : 'Cliente Invitado',
      cliente_codigo: clientCode,
      punto_entrega: horarioObj.punto_entrega,
      fecha_entrega: horarioObj.fecha_entrega,
      bloque_horario: horarioObj.bloque_horario,
      items: itemsSnapshot
    });
  } catch (err) {
    console.error(err);
    alert(`Error al registrar pedido: ${err.message || err}`);
  }
};

async function mostrarComprobanteQr(pedido) {
  const modal = document.getElementById('qr-receipt-modal');
  const canvas = document.getElementById('qr-receipt-canvas');
  const codeEl = document.getElementById('qr-receipt-code');
  const detailsEl = document.getElementById('qr-receipt-details');
  const weekNotice = document.getElementById('qr-receipt-week-notice');

  const code = pedido.codigo_qr || 'SIN-QR';
  if (codeEl) codeEl.textContent = code;

  if (canvas) {
    try {
      await QRCode.toCanvas(canvas, code, { width: 188, margin: 1 });
    } catch {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#111';
        ctx.font = '14px monospace';
        ctx.fillText(code, 16, 100);
      }
    }
  }

  if (weekNotice) {
    const showWeek = Boolean(pedido.entrega_recorrida_semana ?? pedido.entrega_una_semana);
    weekNotice.style.display = showWeek ? 'block' : 'none';
    weekNotice.innerHTML =
      'Este pedido contiene producto(s) con <strong>Entrega en +1 semana</strong> por disponibilidad.';
  }

  if (detailsEl) {
    const itemsHtml = (pedido.items || [])
      .map(
        (it) =>
          `<li>${escapeHtml(it.nombre)} (${escapeHtml(it.talla || 'Unidad')}) × ${it.cantidad} — ${formatMXN(
            (Number(it.precio) || 0) * (Number(it.cantidad) || 0)
          )}</li>`
      )
      .join('');

    detailsEl.innerHTML = `
      <div><strong>Cliente:</strong> ${escapeHtml(pedido.cliente_nombre || '')} (${escapeHtml(pedido.cliente_codigo || '')})</div>
      <div><strong>Entrega:</strong> ${escapeHtml(pedido.punto_entrega || '')} · ${escapeHtml(String(pedido.fecha_entrega || '').slice(0, 10))} (${escapeHtml(pedido.bloque_horario || '')})</div>
      <div><strong>Pago:</strong> ${escapeHtml(pedido.metodo_pago || '')} · <strong>Estado:</strong> ${escapeHtml(getOrderStatus(pedido))}</div>
      <div><strong>Total:</strong> <strong>${formatMXN(getOrderTotal(pedido))}</strong></div>
      ${itemsHtml ? `<ul style="margin: 8px 0 0 0; padding-left: 18px;">${itemsHtml}</ul>` : ''}
    `;
  }

  if (modal) modal.style.display = 'flex';
}

window.cerrarQrReceiptModal = function () {
  const modal = document.getElementById('qr-receipt-modal');
  if (modal) modal.style.display = 'none';
};

window.abrirMisPedidos = async function () {
  const modal = document.getElementById('my-orders-modal');
  const listEl = document.getElementById('my-orders-list');
  if (modal) modal.style.display = 'flex';
  if (!listEl) return;

  if (isGuest || !currentClient) {
    listEl.innerHTML = `<p style="color: #aaa;">Inicia sesión con tu nombre/contacto o código único para ver tu historial de pedidos.</p>`;
    return;
  }

  listEl.innerHTML = `<p style="color: #aaa;">Cargando pedidos...</p>`;

  try {
    let query = supabase.from('pedidos').select('*').order('creado_en', { ascending: false });
    if (isUuid(currentClient.id)) {
      query = query.eq('cliente_id', currentClient.id);
    }

    const { data, error } = await query;
    if (error) throw error;

    const orders = data || [];
    if (!orders.length) {
      listEl.innerHTML = `<p style="color: #aaa;">Aún no tienes pedidos registrados.</p>`;
      return;
    }

    listEl.innerHTML = orders
      .map(
        (ord) => `
          <div style="border: 1px solid #333; padding: 12px; background: #181818; margin-bottom: 10px; font-size: 13px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
              <strong>${escapeHtml(ord.codigo_qr || 'Pedido')}</strong>
              <span style="background: #262626; border: 1px solid #555; padding: 2px 8px; font-weight: bold;">${escapeHtml(getOrderStatus(ord))}</span>
            </div>
            <div style="color: #aaa; margin-top: 4px;">
              ${escapeHtml(ord.concepto || '')}
            </div>
            <div style="margin-top: 6px; display: flex; justify-content: space-between; align-items: center;">
              <span>Total: <strong>${formatMXN(getOrderTotal(ord))}</strong> (${escapeHtml(ord.metodo_pago || '')})</span>
              <button class="pill-btn" style="padding: 4px 10px; font-size: 12px;" onclick='verQrDePedido(${JSON.stringify(ord).replace(/'/g, '&#39;')})'>
                Ver QR
              </button>
            </div>
          </div>
        `
      )
      .join('');
  } catch (err) {
    console.error(err);
    listEl.innerHTML = `<p style="color: #ff6b81;">Error al cargar pedidos: ${escapeHtml(err.message || err)}</p>`;
  }
};

window.verQrDePedido = async function (pedido) {
  await mostrarComprobanteQr(pedido);
};

window.cerrarMisPedidos = function () {
  const modal = document.getElementById('my-orders-modal');
  if (modal) modal.style.display = 'none';
};

// ==========================================
// 8. ADMINISTRACIÓN: CLIENTES, NIVELES Y CLAVES
// ==========================================
async function recalcularNivelCliente() {
  // Mantiene compatibilidad con los botones del panel admin
}

window.recalcularTodosLosNivelesAdmin = async function () {
  alert('Niveles revisados.');
  await cargarClientesYClavesAdmin();
};

window.generarClaveUnicaAdmin = async function () {
  alert('La tabla de cupones no está habilitada en este proyecto de Supabase.');
};

async function cargarClientesYClavesAdmin() {
  const clientsEl = document.getElementById('admin-clients-list');
  const cuponesEl = document.getElementById('admin-cupones-list');

  try {
    const { data: clients, error: cErr } = await supabase
      .from('clientes')
      .select('*')
      .order('created_at', { ascending: false })
      ;

    if (cErr) throw cErr;

    if (clientsEl) {
      if (!clients?.length) {
        clientsEl.innerHTML = `<p style="color: #aaa;">No hay clientes registrados aún.</p>`;
      } else {
        clientsEl.innerHTML = `
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr style="text-align: left; border-bottom: 1px solid #333; color: #aaa;">
                <th style="padding: 8px;">Nombre</th>
                <th style="padding: 8px;">Código</th>
                <th style="padding: 8px;">Contacto</th>
                <th style="padding: 8px;">Invitado</th>
              </tr>
            </thead>
            <tbody>
              ${clients
                .map(
                  (c) => `
                    <tr style="border-bottom: 1px solid #2b2b2b;">
                      <td style="padding: 8px;"><strong>${escapeHtml(`${c.nombre || ''} ${c.apellido || ''}`.trim())}</strong></td>
                      <td style="padding: 8px;"><code>${escapeHtml(c.dni_cliente || '-')}</code></td>
                      <td style="padding: 8px;">${escapeHtml(c.telefono || c.correo || '-')}</td>
                      <td style="padding: 8px;">${c.es_invitado ? 'Sí' : 'No'}</td>
                    </tr>
                  `
                )
                .join('')}
            </tbody>
          </table>
        `;
      }
    }

    if (cuponesEl) {
      cuponesEl.innerHTML = `<p style="color: #aaa;">Sin tabla de cupones en el esquema actual.</p>`;
    }
  } catch (err) {
    console.error(err);
  }
}

// ==========================================
// 9. ADMINISTRACIÓN: TOP COMPRADORES
// ==========================================
window.cargarTopCompradorasAdmin = async function () {
  const container = document.getElementById('admin-top-compradoras-list');
  const period = document.getElementById('filtro-periodo-compradoras')?.value || 'historico';
  if (!container) return;

  try {
    const [{ data: orders, error: oErr }, { data: clients }] = await Promise.all([
      supabase.from('pedidos').select('*'),
      supabase.from('clientes').select('id, nombre, apellido, dni_cliente')
    ]);

    if (oErr) throw oErr;

    const clientMap = new Map((clients || []).map((c) => [String(c.id), c]));
    const map = new Map();

    for (const o of orders || []) {
      const st = getOrderStatus(o);
      if (st === 'cancelado') continue;
      if (period === 'mes' && !isSameMonthAsCurrent(o.creado_en)) continue;

      const cObj = o.cliente_id ? clientMap.get(String(o.cliente_id)) : null;
      const key = cObj?.id || o.cliente_id || o.codigo_qr || 'Cliente';
      const nombre = cObj
        ? `${cObj.nombre || ''} ${cObj.apellido || ''}`.trim() || 'Cliente'
        : 'Cliente';
      const codigo = cObj?.dni_cliente || '-';

      const prev = map.get(key) || { codigo, nombre, pedidos: 0, gasto: 0 };
      prev.pedidos += 1;
      prev.gasto += getOrderTotal(o);
      map.set(key, prev);
    }

    const ranking = [...map.values()].sort((a, b) => b.gasto - a.gasto);
    if (!ranking.length) {
      container.innerHTML = `<p style="color: #aaa;">No hay compras registradas para este periodo.</p>`;
      return;
    }

    container.innerHTML = `
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="text-align: left; border-bottom: 1px solid #333; color: #aaa;">
            <th style="padding: 8px;">#</th>
            <th style="padding: 8px;">Cliente</th>
            <th style="padding: 8px;">Código</th>
            <th style="padding: 8px;">Pedidos</th>
            <th style="padding: 8px;">Gasto acumulado</th>
          </tr>
        </thead>
        <tbody>
          ${ranking
            .map(
              (r, index) => `
                <tr style="border-bottom: 1px solid #2b2b2b;">
                  <td style="padding: 8px;"><strong>${index + 1}</strong></td>
                  <td style="padding: 8px;"><strong>${escapeHtml(r.nombre)}</strong></td>
                  <td style="padding: 8px;"><code>${escapeHtml(r.codigo)}</code></td>
                  <td style="padding: 8px;">${r.pedidos}</td>
                  <td style="padding: 8px;"><strong>${formatMXN(r.gasto)}</strong></td>
                </tr>
              `
            )
            .join('')}
        </tbody>
      </table>
    `;
  } catch (err) {
    console.error(err);
    container.innerHTML = `<p style="color: #ff6b81;">Error al cargar ranking: ${escapeHtml(err.message || err)}</p>`;
  }
};

// ==========================================
// 10. ADMINISTRACIÓN: PRODUCTOS
// ==========================================
window.previsualizarArchivoPrenda = function (input) {
  const labelEl = document.getElementById('new-prod-archivo-nombre');
  const files = Array.from(input?.files || []);
  if (!files.length) return;

  if (labelEl) {
    labelEl.textContent = `${files.length} archivo(s) seleccionado(s)`;
  }

  for (const file of files) {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        newProductImages.push(reader.result);
        renderPreviewNuevaPrenda();
      }
    };
    reader.readAsDataURL(file);
  }
};

window.agregarUrlNuevaPrenda = function () {
  const input = document.getElementById('new-prod-imagen');
  const raw = (input?.value || '').trim();
  if (!raw) return;

  const urls = parseImagesList(raw);
  newProductImages.push(...urls);
  if (input) input.value = '';
  renderPreviewNuevaPrenda();
};

function renderPreviewNuevaPrenda() {
  const container = document.getElementById('new-prod-preview-list');
  if (!container) return;

  const combined = [...editingProductExistingImages, ...newProductImages];
  container.innerHTML = combined
    .map(
      (src, idx) => `
        <div style="position: relative; width: 64px; height: 64px;">
          <img src="${escapeHtml(src)}" alt="Vista previa" style="width: 64px; height: 64px; object-fit: cover; border: 1px solid #555;" />
          <button type="button" onclick="quitarImagenPrevia(${idx})" style="position: absolute; top: -6px; right: -6px; width: 20px; height: 20px; border: none; background: #dc3545; color: #fff; font-size: 11px;">✕</button>
        </div>
      `
    )
    .join('');
}

window.quitarImagenPrevia = function (index) {
  const existingCount = editingProductExistingImages.length;
  if (index < existingCount) {
    editingProductExistingImages.splice(index, 1);
  } else {
    newProductImages.splice(index - existingCount, 1);
  }
  renderPreviewNuevaPrenda();
};

function resetFormularioProductoAdmin() {
  editingProductId = null;
  editingProductExistingImages = [];
  newProductImages = [];

  [
    'new-prod-nombre',
    'new-prod-categoria',
    'new-prod-talla',
    'new-prod-precio',
    'new-prod-stock',
    'new-prod-descripcion',
    'new-prod-imagen'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const weekChk = document.getElementById('new-prod-entrega-semana');
  if (weekChk) weekChk.checked = false;

  const fileLabel = document.getElementById('new-prod-archivo-nombre');
  if (fileLabel) fileLabel.textContent = 'Ningún archivo elegido';

  const btnSave = document.getElementById('btn-guardar-prenda');
  if (btnSave) btnSave.textContent = 'Guardar Producto';

  renderPreviewNuevaPrenda();
}

window.crearPrendaAdmin = async function () {
  const nombre = (document.getElementById('new-prod-nombre')?.value || '').trim();
  const categoria = (document.getElementById('new-prod-categoria')?.value || '').trim();
  const talla = (document.getElementById('new-prod-talla')?.value || '').trim();
  const precio = Number(document.getElementById('new-prod-precio')?.value || 0);
  const existencias = Math.max(0, Number(document.getElementById('new-prod-stock')?.value ?? 0));
  const descripcion = (document.getElementById('new-prod-descripcion')?.value || '').trim();
  const entregaUnaSemana = Boolean(document.getElementById('new-prod-entrega-semana')?.checked);

  const extraUrls = parseImagesList(document.getElementById('new-prod-imagen')?.value || '');
  const finalImages = [...editingProductExistingImages, ...newProductImages, ...extraUrls];

  if (!nombre || precio <= 0) {
    alert('Completa al menos el nombre del producto y un precio válido.');
    return;
  }

  const payload = {
    nombre,
    categoria: categoria || 'Abarrotes',
    talla: talla || 'Pieza',
    precio,
    existencias,
    disponible: existencias > 0,
    descripcion: descripcion || null,
    imagen_url: finalImages[0] || null,
    imagenes_url: finalImages.length > 0 ? finalImages : null,
    entrega_una_semana: entregaUnaSemana
  };

  try {
    if (editingProductId) {
      const { error } = await supabase.from('productos').update(payload).eq('id', editingProductId);
      if (error) throw error;
      alert('Producto actualizado.');
    } else {
      const { error } = await supabase.from('productos').insert([payload]);
      if (error) throw error;
      alert('Producto guardado.');
    }

    resetFormularioProductoAdmin();
    await Promise.all([cargarPrendasAdmin(), cargarCatalogoCliente()]);
  } catch (err) {
    console.error(err);
    alert(`Error al guardar producto: ${err.message || err}`);
  }
};

window.editarPrendaAdmin = function (productId) {
  const prod = allProducts.find((p) => String(p.id) === String(productId));
  if (!prod) return;

  editingProductId = prod.id;
  editingProductExistingImages = getProductImages(prod);
  newProductImages = [];

  document.getElementById('new-prod-nombre').value = prod.nombre || '';
  document.getElementById('new-prod-categoria').value = prod.categoria || '';
  document.getElementById('new-prod-talla').value = prod.talla || '';
  document.getElementById('new-prod-precio').value = prod.precio ?? '';
  document.getElementById('new-prod-stock').value = getProductStock(prod);
  document.getElementById('new-prod-descripcion').value = prod.descripcion || '';
  document.getElementById('new-prod-entrega-semana').checked = Boolean(prod.entrega_una_semana);

  const btnSave = document.getElementById('btn-guardar-prenda');
  if (btnSave) btnSave.textContent = 'Actualizar Producto';

  renderPreviewNuevaPrenda();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.eliminarPrendaAdmin = async function (productId) {
  if (!confirm('¿Eliminar este producto del catálogo?')) return;
  try {
    const { error } = await supabase.from('productos').delete().eq('id', productId);
    if (error) throw error;
    await Promise.all([cargarPrendasAdmin(), cargarCatalogoCliente()]);
  } catch (err) {
    alert(`Error al eliminar producto: ${err.message || err}`);
  }
};

async function cargarPrendasAdmin() {
  const listEl = document.getElementById('admin-prendas-list');
  if (!listEl) return;

  try {
    const { data, error } = await supabase.from('productos').select('*').order('creado_en', { ascending: false });
    if (error) throw error;
    allProducts = data || [];

    if (!allProducts.length) {
      listEl.innerHTML = `<p style="color: #aaa;">No hay productos registrados.</p>`;
      return;
    }

    listEl.innerHTML = `
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="text-align: left; border-bottom: 1px solid #333; color: #aaa;">
            <th style="padding: 8px;">Foto</th>
            <th style="padding: 8px;">Producto</th>
            <th style="padding: 8px;">Categoría / Presentación</th>
            <th style="padding: 8px;">Precio</th>
            <th style="padding: 8px;">Stock</th>
            <th style="padding: 8px;">+1 sem</th>
            <th style="padding: 8px;">Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${allProducts
            .map((p) => {
              const imgs = getProductImages(p);
              return `
                <tr style="border-bottom: 1px solid #2b2b2b;">
                  <td style="padding: 8px;"><img src="${escapeHtml(imgs[0])}" alt="" style="width: 44px; height: 44px; object-fit: cover; border: 1px solid #444;" /></td>
                  <td style="padding: 8px;"><strong>${escapeHtml(p.nombre)}</strong></td>
                  <td style="padding: 8px;">${escapeHtml(p.categoria || '')} · ${escapeHtml(p.talla || '')}</td>
                  <td style="padding: 8px;">${formatMXN(p.precio)}</td>
                  <td style="padding: 8px;">${getProductStock(p)}</td>
                  <td style="padding: 8px;">${p.entrega_una_semana ? 'Sí' : 'No'}</td>
                  <td style="padding: 8px; white-space: nowrap;">
                    <button class="pill-btn" style="padding: 4px 10px; font-size: 12px;" onclick="editarPrendaAdmin('${escapeHtml(p.id)}')">Editar</button>
                    <button class="close-btn" style="padding: 4px 10px; font-size: 12px;" onclick="eliminarPrendaAdmin('${escapeHtml(p.id)}')">Eliminar</button>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  } catch (err) {
    console.error(err);
  }
}

// ==========================================
// 11. ADMINISTRACIÓN: LUGARES Y FECHAS
// ==========================================
window.crearHorarioAdmin = async function () {
  const punto = (document.getElementById('new-hor-punto')?.value || '').trim();
  const descripcion = (document.getElementById('new-hor-descripcion')?.value || '').trim();
  const fecha = document.getElementById('new-hor-fecha')?.value || '';
  const bloque = (document.getElementById('new-hor-bloque')?.value || '').trim();
  const cupo = Number(document.getElementById('new-hor-cupo')?.value || 0);

  if (!punto || !fecha || !bloque || cupo <= 0) {
    alert('Completa punto de entrega, fecha, bloque horario y cupo.');
    return;
  }

  try {
    const { error } = await supabase.from('horarios_entregas').insert([
      {
        punto_entrega: punto,
        dia_semana: descripcion || null,
        fecha_entrega: fecha,
        bloque_horario: bloque,
        cupo_maximo: cupo,
        lugares_ocupados: 0
      }
    ]);
    if (error) throw error;

    ['new-hor-punto', 'new-hor-descripcion', 'new-hor-fecha', 'new-hor-bloque', 'new-hor-cupo'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    await Promise.all([cargarLugaresAdmin(), cargarHorariosCache()]);
  } catch (err) {
    console.error(err);
    alert(`Error al agregar horario: ${err.message || err}`);
  }
};

window.eliminarHorarioAdmin = async function (horarioId) {
  if (!confirm('¿Eliminar este horario de entrega?')) return;
  try {
    const { error } = await supabase.from('horarios_entregas').delete().eq('id', horarioId);
    if (error) throw error;
    await Promise.all([cargarLugaresAdmin(), cargarHorariosCache()]);
  } catch (err) {
    alert(`Error al eliminar horario: ${err.message || err}`);
  }
};

async function cargarLugaresAdmin() {
  const listEl = document.getElementById('admin-lugares-list');
  if (!listEl) return;

  try {
    const { data, error } = await supabase
      .from('horarios_entregas')
      .select('*')
      .order('fecha_entrega', { ascending: true });
    if (error) throw error;
    const rows = data || [];

    if (!rows.length) {
      listEl.innerHTML = `<p style="color: #aaa;">No hay puntos ni fechas de entrega configurados.</p>`;
      return;
    }

    listEl.innerHTML = `
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="text-align: left; border-bottom: 1px solid #333; color: #aaa;">
            <th style="padding: 8px;">Punto de entrega</th>
            <th style="padding: 8px;">Descripción</th>
            <th style="padding: 8px;">Fecha</th>
            <th style="padding: 8px;">Horario</th>
            <th style="padding: 8px;">Cupo</th>
            <th style="padding: 8px;">Acción</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (h) => `
                <tr style="border-bottom: 1px solid #2b2b2b;">
                  <td style="padding: 8px;"><strong>${escapeHtml(h.punto_entrega)}</strong></td>
                  <td style="padding: 8px;">${escapeHtml(h.dia_semana || '-')}</td>
                  <td style="padding: 8px;">${escapeHtml(String(h.fecha_entrega || '').slice(0, 10))}</td>
                  <td style="padding: 8px;">${escapeHtml(h.bloque_horario || '')}</td>
                  <td style="padding: 8px;">${getHorarioCupoDisponible(h)} / ${Number(h.cupo_maximo ?? 0)}</td>
                  <td style="padding: 8px;">
                    <button class="close-btn" style="padding: 4px 10px; font-size: 12px;" onclick="eliminarHorarioAdmin('${escapeHtml(h.id)}')">Eliminar</button>
                  </td>
                </tr>
              `
            )
            .join('')}
        </tbody>
      </table>
    `;
  } catch (err) {
    console.error(err);
  }
}

// ==========================================
// 12. ADMINISTRACIÓN: PEDIDOS, CALENDARIO Y QR
// ==========================================
window.alternarCalendarioPedidosAdmin = function () {
  calendarioVisible = !calendarioVisible;
  const box = document.getElementById('admin-pedidos-calendar-box');
  if (box) box.style.display = calendarioVisible ? 'block' : 'none';
};

window.cambiarMesCalendarioPedidos = function (deltaMonths) {
  calendarioMesActual = new Date(
    calendarioMesActual.getFullYear(),
    calendarioMesActual.getMonth() + deltaMonths,
    1
  );
  renderCalendarioPedidosAdmin(adminPedidosCache);
};

window.limpiarSeleccionCalendarioPedidos = function () {
  calendarioFechaSeleccionada = '';
  const dateFilter = document.getElementById('filtro-fecha-pedido');
  if (dateFilter && dateFilter.value === 'fecha_especifica') {
    dateFilter.value = 'todas';
  }
  renderCalendarioPedidosAdmin(adminPedidosCache);
  renderTablaPedidosAdmin(adminPedidosCache);
};

function renderCalendarioPedidosAdmin(pedidos) {
  const grid = document.getElementById('admin-pedidos-calendar');
  const label = document.getElementById('calendar-month-label');
  if (!grid || !label) return;

  const year = calendarioMesActual.getFullYear();
  const month = calendarioMesActual.getMonth();
  label.textContent = calendarioMesActual.toLocaleDateString('es-MX', {
    month: 'long',
    year: 'numeric'
  });

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const horarioById = new Map(allHorarios.map((h) => [String(h.id), h]));
  const countsByDate = new Map();

  for (const p of pedidos || []) {
    if (getOrderStatus(p) === 'cancelado') continue;
    const hObj = p.horario_entrega_id ? horarioById.get(String(p.horario_entrega_id)) : null;
    const d = String(hObj?.fecha_entrega || p.creado_en || '').slice(0, 10);
    if (!d) continue;
    countsByDate.set(d, (countsByDate.get(d) || 0) + 1);
  }

  const cells = [];
  for (let i = 0; i < firstDay; i++) {
    cells.push(`<div class="calendar-day empty"></div>`);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const count = countsByDate.get(iso) || 0;
    const isSelected = calendarioFechaSeleccionada === iso;

    cells.push(`
      <div
        class="calendar-day ${count > 0 ? 'has-orders' : ''} ${isSelected ? 'selected' : ''}"
        onclick="seleccionarFechaCalendarioPedidos('${iso}')"
      >
        <span>${day}</span>
        ${count > 0 ? `<span class="calendar-day-badge">${count}</span>` : ''}
      </div>
    `);
  }

  grid.innerHTML = cells.join('');
}

window.seleccionarFechaCalendarioPedidos = function (isoDate) {
  calendarioFechaSeleccionada = calendarioFechaSeleccionada === isoDate ? '' : isoDate;
  const dateFilter = document.getElementById('filtro-fecha-pedido');
  if (dateFilter) {
    dateFilter.value = calendarioFechaSeleccionada ? 'fecha_especifica' : 'todas';
  }
  renderCalendarioPedidosAdmin(adminPedidosCache);
  renderTablaPedidosAdmin(adminPedidosCache);
};

function renderTablaPedidosAdmin(pedidos) {
  const container = document.getElementById('admin-pedidos-container');
  if (!container) return;

  const dateMode = document.getElementById('filtro-fecha-pedido')?.value || 'todas';
  const statusMode = document.getElementById('filtro-estado-pedido')?.value || 'todos';
  const today = getTodayIsoDate();
  const in3Days = addDaysToIsoDate(3);
  const in7Days = addDaysToIsoDate(7);

  const horarioById = new Map(allHorarios.map((h) => [String(h.id), h]));

  const filtered = (pedidos || []).filter((p) => {
    const st = getOrderStatus(p);
    if (statusMode !== 'todos' && st !== statusMode) return false;

    const hObj = p.horario_entrega_id ? horarioById.get(String(p.horario_entrega_id)) : null;
    const pDate = String(hObj?.fecha_entrega || p.creado_en || '').slice(0, 10);

    if (dateMode === 'hoy') return pDate === today;
    if (dateMode === 'proximos_3') return pDate >= today && pDate <= in3Days;
    if (dateMode === 'proximos_7') return pDate >= today && pDate <= in7Days;
    if (dateMode === 'fecha_especifica') {
      return calendarioFechaSeleccionada ? pDate === calendarioFechaSeleccionada : true;
    }
    return true;
  });

  if (!filtered.length) {
    container.innerHTML = `<p style="color: #aaa;">No hay pedidos que coincidan con el filtro.</p>`;
    return;
  }

  const statuses = ['aceptado', 'confirmacion de pago', 'pagado', 'entregado', 'cancelado'];

  container.innerHTML = `
    <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
      <thead>
        <tr style="text-align: left; border-bottom: 1px solid #333; color: #aaa;">
          <th style="padding: 8px;">QR</th>
          <th style="padding: 8px;">Concepto</th>
          <th style="padding: 8px;">Entrega</th>
          <th style="padding: 8px;">Total / Pago</th>
          <th style="padding: 8px;">Estado</th>
        </tr>
      </thead>
      <tbody>
        ${filtered
          .map((p) => {
            const st = getOrderStatus(p);
            const hObj = p.horario_entrega_id ? horarioById.get(String(p.horario_entrega_id)) : null;
            return `
              <tr style="border-bottom: 1px solid #2b2b2b;">
                <td style="padding: 8px;"><code>${escapeHtml(p.codigo_qr || '-')}</code></td>
                <td style="padding: 8px;">${escapeHtml(p.concepto || '-')}</td>
                <td style="padding: 8px;">
                  ${escapeHtml(hObj?.punto_entrega || '')}<br>
                  <small style="color: #aaa;">${escapeHtml(String(hObj?.fecha_entrega || p.creado_en || '').slice(0, 10))} ${escapeHtml(hObj?.bloque_horario || '')}</small>
                </td>
                <td style="padding: 8px;">
                  <strong>${formatMXN(getOrderTotal(p))}</strong><br>
                  <small style="color: #aaa;">${escapeHtml(p.metodo_pago || '')}</small>
                </td>
                <td style="padding: 8px;">
                  <select onchange="actualizarEstadoPedidoAdmin('${escapeHtml(p.id)}', this.value)" style="margin: 0; padding: 5px 8px; font-size: 12px;">
                    ${statuses
                      .map(
                        (opt) => `<option value="${opt}" ${st === opt ? 'selected' : ''}>${opt}</option>`
                      )
                      .join('')}
                  </select>
                </td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

window.cargarPedidosAdmin = async function () {
  try {
    await cargarHorariosCache();
    const { data, error } = await supabase
      .from('pedidos')
      .select('*')
      .order('creado_en', { ascending: false });

    if (error) throw error;
    adminPedidosCache = data || [];
    renderCalendarioPedidosAdmin(adminPedidosCache);
    renderTablaPedidosAdmin(adminPedidosCache);
  } catch (err) {
    console.error(err);
  }
};

window.actualizarEstadoPedidoAdmin = async function (pedidoId, nuevoEstado) {
  try {
    const { data: prev } = await supabase
      .from('pedidos')
      .select('id, estado_pedido, horario_entrega_id')
      .eq('id', pedidoId)
      .maybeSingle();

    const { error } = await supabase
      .from('pedidos')
      .update({ estado_pedido: nuevoEstado })
      .eq('id', pedidoId);

    if (error) throw error;

    if (prev && prev.estado_pedido !== 'cancelado' && nuevoEstado === 'cancelado' && prev.horario_entrega_id) {
      await ajustarCupoHorarioPorPedido(prev.horario_entrega_id, -1);
    }

    await Promise.all([cargarPedidosAdmin(), cargarFinanzasAdmin(), cargarHorariosCache()]);
  } catch (err) {
    alert(`Error al actualizar estado: ${err.message || err}`);
  }
};

window.abrirEscanerQrAdmin = async function (target = 'pedidos') {
  qrScannerTarget = target;
  qrScannerHandled = false;

  const modal = document.getElementById('qr-scanner-modal');
  const statusEl = document.getElementById('qr-scanner-status');
  const videoEl = document.getElementById('qr-scanner-video');
  const manualInput = document.getElementById('qr-manual-input');
  if (manualInput) manualInput.value = '';
  if (modal) modal.style.display = 'flex';

  if (!navigator.mediaDevices?.getUserMedia || !videoEl) {
    if (statusEl) statusEl.textContent = 'Cámara no disponible. Puedes escribir o pegar el código QR manualmente.';
    return;
  }

  try {
    qrScannerStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' }
    });
    videoEl.srcObject = qrScannerStream;
    await videoEl.play();
    if (statusEl) statusEl.textContent = 'Apunta la cámara al código QR del comprobante...';

    const scanFrame = () => {
      if (qrScannerHandled) return;
      if (videoEl.readyState === videoEl.HAVE_ENOUGH_DATA) {
        const canvas = document.createElement('canvas');
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height);
          if (code?.data) {
            qrScannerHandled = true;
            if (manualInput) manualInput.value = code.data.trim();
            window.confirmarEntregaPorCodigoQr();
            return;
          }
        }
      }
      qrScannerRafId = requestAnimationFrame(scanFrame);
    };
    qrScannerRafId = requestAnimationFrame(scanFrame);
  } catch {
    if (statusEl) {
      statusEl.textContent = 'No se pudo activar la cámara. Ingresa el código QR manualmente.';
    }
  }
};

window.cerrarEscanerQrAdmin = function () {
  qrScannerHandled = true;
  if (qrScannerRafId) {
    cancelAnimationFrame(qrScannerRafId);
    qrScannerRafId = null;
  }
  if (qrScannerStream) {
    qrScannerStream.getTracks().forEach((t) => t.stop());
    qrScannerStream = null;
  }
  const videoEl = document.getElementById('qr-scanner-video');
  if (videoEl) videoEl.srcObject = null;

  const modal = document.getElementById('qr-scanner-modal');
  if (modal) modal.style.display = 'none';
};

window.confirmarEntregaPorCodigoQr = async function () {
  const code = (document.getElementById('qr-manual-input')?.value || '').trim();
  if (!code) {
    alert('Ingresa o escanea un código QR.');
    return;
  }

  try {
    const { data: order, error } = await supabase
      .from('pedidos')
      .select('*')
      .ilike('codigo_qr', code)
      .maybeSingle();

    if (error) throw error;
    if (!order) {
      alert(`No se encontró ningún pedido con el código ${code}.`);
      return;
    }

    const { error: updErr } = await supabase
      .from('pedidos')
      .update({ estado_pedido: 'entregado' })
      .eq('id', order.id);

    if (updErr) throw updErr;

    alert(`Pedido ${order.codigo_qr} marcado como ENTREGADO.`);
    window.cerrarEscanerQrAdmin();
    await Promise.all([cargarPedidosAdmin(), cargarFinanzasAdmin()]);
  } catch (err) {
    console.error(err);
    alert(`Error al confirmar entrega: ${err.message || err}`);
  }
};

// ==========================================
// 13. ADMINISTRACIÓN: FINANZAS Y GRÁFICAS
// ==========================================
async function cargarFinanzasAdmin() {
  const panel = document.getElementById('admin-finanzas-panel');
  if (!panel) return;

  try {
    const { data: orders, error } = await supabase.from('pedidos').select('*');
    if (error) throw error;

    const validOrders = (orders || []).filter((o) => getOrderStatus(o) !== 'cancelado');
    let totalGeneral = 0;
    let totalMes = 0;
    const byMethod = {
      efectivo: 0,
      tarjeta: 0,
      transferencia: 0
    };

    for (const o of validOrders) {
      const amt = getOrderTotal(o);
      totalGeneral += amt;
      if (isSameMonthAsCurrent(o.creado_en)) {
        totalMes += amt;
      }
      const m = String(o.metodo_pago || 'efectivo').toLowerCase();
      if (m.includes('tarj') || m.includes('mercado')) {
        byMethod.tarjeta += amt;
      } else if (m.includes('transf')) {
        byMethod.transferencia += amt;
      } else {
        byMethod.efectivo += amt;
      }
    }

    const maxMethod = Math.max(1, byMethod.efectivo, byMethod.tarjeta, byMethod.transferencia);
    const pctEfectivo = Math.round((byMethod.efectivo / maxMethod) * 100);
    const pctTarjeta = Math.round((byMethod.tarjeta / maxMethod) * 100);
    const pctTransferencia = Math.round((byMethod.transferencia / maxMethod) * 100);

    panel.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 18px;">
        <div style="background: #181818; border: 1px solid #333; padding: 14px;">
          <small style="color: #aaa;">Ventas acumuladas</small>
          <div style="font-size: 18px; font-weight: bold; color: #fff; margin-top: 4px;">${formatMXN(totalGeneral)}</div>
        </div>
        <div style="background: #181818; border: 1px solid #333; padding: 14px;">
          <small style="color: #aaa;">Ventas este mes</small>
          <div style="font-size: 18px; font-weight: bold; color: #66d982; margin-top: 4px;">${formatMXN(totalMes)}</div>
        </div>
        <div style="background: #181818; border: 1px solid #333; padding: 14px;">
          <small style="color: #aaa;">Pedidos activos</small>
          <div style="font-size: 18px; font-weight: bold; color: #8ec5ff; margin-top: 4px;">${validOrders.length}</div>
        </div>
      </div>

      <div style="background: #181818; border: 1px solid #333; padding: 16px;">
        <h4 style="margin: 0 0 12px 0;">Ingresos por Método de Pago</h4>
        ${[
          { label: 'Efectivo', val: byMethod.efectivo, pct: pctEfectivo, color: '#28a745' },
          { label: 'Tarjeta (MP)', val: byMethod.tarjeta, pct: pctTarjeta, color: '#007bff' },
          { label: 'Transferencia', val: byMethod.transferencia, pct: pctTransferencia, color: '#ff9800' }
        ]
          .map(
            (row) => `
              <div style="margin-bottom: 12px;">
                <div style="display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px;">
                  <strong>${row.label}</strong>
                  <span>${formatMXN(row.val)}</span>
                </div>
                <div style="height: 12px; background: #262626; border: 1px solid #444;">
                  <div style="width: ${row.pct}%; height: 100%; background: ${row.color};"></div>
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    `;
  } catch (err) {
    console.error(err);
    panel.innerHTML = `<p style="color: #ff6b81;">Error al cargar finanzas: ${escapeHtml(err.message || err)}</p>`;
  }
}

// ==========================================
// 14. TIEMPO REAL Y ARRANQUE DE LA APP
// ==========================================
function initRealtimeSubscriptions() {
  supabase
    .channel('don_silverio_pedidos_rt')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'pedidos' },
      async (payload) => {
        const nuevo = payload.new || {};
        showToast(
          'Nueva compra en Abarrotes Don Silverio',
          `${formatMXN(getOrderTotal(nuevo))} · ${escapeHtml(nuevo.codigo_qr || 'Pedido')}`
        );
        if (isAdmin && !isAdminViewingClient) {
          await Promise.all([cargarPedidosAdmin(), cargarFinanzasAdmin(), cargarTopCompradorasAdmin()]);
        }
      }
    )
    .subscribe();
}

async function initApp() {
  cart = loadCartFromStorage();
  updateCartCountUI();
  initRealtimeSubscriptions();

  try {
    const adminRaw = localStorage.getItem(STORAGE_KEYS.ADMIN_SESSION);
    if (adminRaw) {
      const parsedAdmin = JSON.parse(adminRaw);
      const { data: sessionData } = await supabase.auth.getSession();
      if (parsedAdmin?.loggedIn && sessionData?.session?.user) {
        isAdmin = true;
        await abrirPanelAdmin();
        return;
      }
    }
  } catch {
    // continuar con sesión de cliente
  }

  try {
    const clientRaw = localStorage.getItem(STORAGE_KEYS.CLIENT_SESSION);
    if (clientRaw) {
      const parsedClient = JSON.parse(clientRaw);
      if (parsedClient?.isGuest) {
        await enterClientApp(null, true);
        return;
      }
      if (parsedClient?.client?.id || parsedClient?.client?.dni_cliente) {
        let freshClient = parsedClient.client;
        if (isUuid(freshClient.id)) {
          const { data } = await supabase.from('clientes').select('*').eq('id', freshClient.id).maybeSingle();
          if (data) freshClient = data;
        }
        await enterClientApp(freshClient, false);
        return;
      }
    }
  } catch {
    // mostrar pantalla de bienvenida
  }

  showScreen('welcome');
}

initApp();
