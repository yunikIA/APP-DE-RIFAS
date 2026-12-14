// ============================================
// FIREBASE
// ============================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getFirestore, doc, getDoc, setDoc, onSnapshot, deleteField, updateDoc, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyClUxXr6CO9LM5YJwaN15T6sX7kYPGwAho",
  authDomain: "rifa-solidaria-a5dd4.firebaseapp.com",
  projectId: "rifa-solidaria-a5dd4",
  storageBucket: "rifa-solidaria-a5dd4.firebasestorage.app",
  messagingSenderId: "786464097629",
  appId: "1:786464097629:web:071222b948750620f6d4b4"
};

const app = initializeApp(firebaseConfig);
const db  = getFirestore(app);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

const CONFIG_REF       = doc(db, "rifa", "config");
const PARTICIPANTS_REF = doc(db, "rifa", "participants");
const SELLER_SALES_REF = doc(db, "rifa", "sellerSales"); // { número: códigoColaborador }

// ============================================
// CREDENCIALES ADMIN
// ============================================
// Correos de Google que pueden administrar la rifa.
// ⚠️ Cambia esto por tu correo. La seguridad real está en las reglas de
// Firestore (firestore.rules); esto solo controla qué botones se muestran.
const ADMIN_EMAILS = ["yunik.arg@gmail.com"];
let isAdmin = false;

// ============================================
// ESTADO
// ============================================
let config = {
  title: "Rifa Solidaria", emoji: "🎁",
  prizeTitle: "Nombre del Premio", prizeDesc: "",
  currency: "$", priceValue: 1000, price: "$1000", priceNum: 1000,
  perPerson: 2,
  sellers: [], paymentAlias: "",
  whatsapp: "593963117118", date: "",
};
// Formatea un monto con la moneda configurada (ej: $1.500 · US$2 · $2,50)
function formatMoney(n) {
  const v = Number(n) || 0;
  const hasDec = Math.round(v * 100) % 100 !== 0;
  return config.currency + v.toLocaleString("es-AR", {
    minimumFractionDigits: hasDec ? 2 : 0, maximumFractionDigits: 2
  });
}

function plural(n, one, many) { return n === 1 ? one : many; }

let participants = {};
let sellerSales = {};

// Link de colaborador:  ?v=codigo  (compradores)   ?v=codigo&k=clave  (panel del colaborador)
const urlParams  = new URLSearchParams(location.search);
const sellerCode = (urlParams.get("v") || "").trim().toLowerCase();
const sellerKey  = (urlParams.get("k") || "").trim();
function getSeller(code) { return (config.sellers || []).find(x => x.code === code); }
function currentSeller() { return sellerCode ? getSeller(sellerCode) : null; }
let selected = [];

// ============================================
// INIT
// ============================================
async function init() {
  const cfgSnap = await getDoc(CONFIG_REF);
  if (cfgSnap.exists()) applyConfigData(cfgSnap.data());
  // Si no existe, el admin la crea al guardar la configuración por primera vez.

  onSnapshot(PARTICIPANTS_REF, (snap) => {
    participants = snap.exists() ? snap.data() : {};
    buildGrid(); renderParticipants(); updateProgress(); renderSellerPanel();
  });

  onSnapshot(SELLER_SALES_REF, (snap) => {
    sellerSales = snap.exists() ? snap.data() : {};
    renderParticipants(); renderSellerPanel();
  });

  onSnapshot(CONFIG_REF, (snap) => {
    if (snap.exists()) applyConfigData(snap.data());
  });

  document.getElementById("loading-overlay").classList.add("hidden");
}

// ============================================
// LOGIN ADMIN
// ============================================
window.showLoginModal = function() {
  document.getElementById("login-modal").classList.add("visible");
  document.getElementById("login-error").textContent = "";
};

window.closeLoginModal = function() {
  document.getElementById("login-modal").classList.remove("visible");
};

window.doLogin = async function() {
  const errEl = document.getElementById("login-error");
  errEl.textContent = "";
  try {
    await signInWithPopup(auth, googleProvider);
    // onAuthStateChanged se encarga del resto
  } catch (err) {
    if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") return;
    if (err.code === "auth/popup-blocked") errEl.textContent = "El navegador bloqueó la ventana. Permite popups e intenta de nuevo.";
    else if (err.code === "auth/unauthorized-domain") errEl.textContent = "Este dominio no está autorizado en Firebase (Authentication → Settings → Authorized domains).";
    else errEl.textContent = "No se pudo iniciar sesión con Google.";
    console.error(err);
  }
};

window.doLogout = async function() {
  await signOut(auth);
  showToast("Sesión cerrada", "#667");
};

function setAdminUI(on) {
  isAdmin = on;
  document.getElementById("admin-badge").classList.toggle("visible", on);
  document.getElementById("flyer-export-wrap").style.display = on ? "block" : "none";
  if (!on) {
    document.getElementById("editPanel").removeAttribute("open");
    document.getElementById("participantsPanel").classList.remove("visible");
  }
  renderParticipants();
}

// Mantiene la sesión aunque recargues la página
onAuthStateChanged(auth, async (user) => {
  if (!user) { setAdminUI(false); return; }
  if (user.emailVerified && ADMIN_EMAILS.includes(user.email)) {
    const wasAdmin = isAdmin;
    setAdminUI(true);
    closeLoginModal();
    if (!wasAdmin) {
      document.getElementById("editPanel").setAttribute("open", "");
      showToast("✅ Sesión iniciada: " + user.email);
    }
  } else {
    await signOut(auth);
    document.getElementById("login-error").textContent = user.email + " no tiene permiso de administrador.";
    document.getElementById("login-modal").classList.add("visible");
  }
});

// Interceptar clic en el summary del panel de config
window.handleEditPanelClick = function(e) {
  if (!isAdmin) {
    e.preventDefault();
    showLoginModal();
  }
};

// ============================================
// CONFIG
// ============================================
function applyConfigData(data) {
  config = { ...config, ...data, paymentAlias: typeof data.paymentAlias === "string" ? data.paymentAlias.trim() : "" };
  // Compatibilidad con la config vieja (price era texto, ej "$2.00")
  if (typeof data.priceValue !== "number") {
    const old = String(data.price ?? "");
    const parsed = parseFloat(old.replace(/[^0-9.]/g, ""));
    if (!isNaN(parsed)) config.priceValue = parsed;
    const sym = old.match(/^[^\d\s.,-]+/);
    if (sym) config.currency = sym[0];
  }
  config.priceNum  = Number(config.priceValue) || 0;
  config.perPerson = Math.max(1, parseInt(config.perPerson) || 2);
  config.price     = formatMoney(config.priceNum);
  config.sellers   = Array.isArray(config.sellers) ? config.sellers : [];

  document.getElementById("main-title").innerHTML =
    esc(config.emoji) + " <span>" + esc(config.title.split(" ")[0]) + "</span> " +
    esc(config.title.split(" ").slice(1).join(" "));
  document.getElementById("prize-emoji").textContent   = config.emoji;
  document.getElementById("prize-title").textContent   = config.prizeTitle;
  document.getElementById("prize-desc").textContent    = config.prizeDesc;
  document.getElementById("price-display").textContent = config.price;
  document.title = config.title;

  document.getElementById("inp-title").value       = config.title;
  document.getElementById("inp-emoji").value       = config.emoji;
  document.getElementById("inp-prize-title").value = config.prizeTitle;
  document.getElementById("inp-prize-desc").value  = config.prizeDesc;
  const curSel = document.getElementById("inp-currency");
  if (![...curSel.options].some(o => o.value === config.currency)) curSel.add(new Option(config.currency, config.currency));
  curSel.value = config.currency;
  document.getElementById("inp-price").value       = config.priceNum;
  document.getElementById("inp-per").value         = config.perPerson;
  document.getElementById("pick-rule").textContent =
    `🎟️ Cada participación incluye ${config.perPerson} ${plural(config.perPerson, "número", "números")}. Podés elegir varias participaciones.`;
  if (selected.length > 100) { selected = selected.slice(0, 100); buildGrid(); }
  document.getElementById("inp-wa").value          = config.whatsapp;
  document.getElementById("inp-date").value        = config.date;
  document.getElementById("inp-payment-alias").value = config.paymentAlias;
  document.getElementById("payment-alias").hidden = !config.paymentAlias;
  document.getElementById("payment-alias-value").textContent = config.paymentAlias;

  updateActionPanel();
  renderSellers(); updateSellerUI(); renderParticipants();
}

async function saveConfigToFirebase() {
  await setDoc(CONFIG_REF, config);
}

window.applyConfig = async function() {
  if (!isAdmin) { showLoginModal(); return; }
  config.title      = document.getElementById("inp-title").value      || "Rifa Solidaria";
  config.emoji      = document.getElementById("inp-emoji").value      || "🎁";
  config.prizeTitle = document.getElementById("inp-prize-title").value || "Premio";
  config.prizeDesc  = document.getElementById("inp-prize-desc").value;
  const pv = parseFloat(String(document.getElementById("inp-price").value).replace(",", "."));
  if (isNaN(pv) || pv < 0) { showToast("⚠️ Escribe un precio válido", "#e69c2f"); return; }
  config.currency   = document.getElementById("inp-currency").value || "$";
  config.priceValue = pv;
  config.perPerson  = Math.min(100, Math.max(1, parseInt(document.getElementById("inp-per").value) || 2));
  config.whatsapp   = document.getElementById("inp-wa").value.replace(/\D/g, "");
  config.date       = document.getElementById("inp-date").value;
  config.paymentAlias = document.getElementById("inp-payment-alias").value.trim();
  config.priceNum   = pv;
  config.price      = formatMoney(pv);
  await saveConfigToFirebase();
  document.getElementById("editPanel").removeAttribute("open");
  showToast("✅ Configuración guardada para todos");
};

// ============================================
// GRILLA
// ============================================
function buildGrid() {
  const grid = document.getElementById("grid");
  grid.innerHTML = "";
  for (let i = 1; i <= 100; i++) {
    const btn = document.createElement("button");
    btn.className = "num-btn";
    btn.textContent = i < 10 ? "0" + i : i;
    btn.dataset.num = i;
    if (participants[i]) {
      btn.classList.add("taken");
      btn.title = "Reservado por: " + participants[i];
    } else if (selected.includes(i)) {
      btn.classList.add("selected");
    }
    btn.addEventListener("click", () => toggleNumber(i, btn));
    grid.appendChild(btn);
  }
}

function toggleNumber(num, btn) {
  if (participants[num]) return;
  if (selected.includes(num)) {
    selected = selected.filter(n => n !== num);
    btn.classList.remove("selected");
  } else {
    if (selected.length >= 100) {
      showToast("⚠️ No podés elegir más de 100 números", "#e69c2f");
      return;
    }
    selected.push(num);
    btn.classList.add("selected");
  }
  updateActionPanel();
}

// ============================================
// PANEL DE ACCIÓN
// ============================================
function updateActionPanel() {
  const panel = document.getElementById("actionPanel");
  const chips = document.getElementById("selectedChips");
  const total = document.getElementById("total-display");
  if (selected.length === 0) { panel.classList.remove("visible"); return; }
  panel.classList.add("visible");
  chips.innerHTML = selected.sort((a, b) => a - b).map(n =>
    `<span class="selected-chip">#${n < 10 ? "0" + n : n}</span>`
  ).join("");
  total.textContent = formatMoney((selected.length / config.perPerson) * config.priceNum);
  const valid = selected.length >= config.perPerson && selected.length % config.perPerson === 0;
  const faltan = selected.length < config.perPerson
    ? config.perPerson - selected.length
    : (config.perPerson - (selected.length % config.perPerson)) % config.perPerson;
  document.getElementById("pick-counter").textContent = valid
    ? `✅ ${selected.length} números · ${selected.length / config.perPerson} ${plural(selected.length / config.perPerson, "participación", "participaciones")}`
    : `Elegiste ${selected.length} · agregá ${faltan} ${plural(faltan, "número", "números")} para completar una participación`;
  document.getElementById("btn-wa").classList.toggle("disabled", !valid);
}

// ============================================
// WHATSAPP
// ============================================
document.getElementById("copy-payment-alias").addEventListener("click", () => { if (config.paymentAlias) copyText(config.paymentAlias); });

window.sendWhatsApp = async function(e) {
  e.preventDefault();
  if (selected.length < config.perPerson || selected.length % config.perPerson !== 0) {
    showToast(`⚠️ Elegí números en grupos de ${config.perPerson} (2, 4, 6...)`, "#e69c2f");
    return;
  }
  const name = document.getElementById("buyer-name").value.trim();
  if (name.split(/\s+/).filter(Boolean).length < 2) {
    showToast("⚠️ Escribe tu nombre primero", "#e69c2f");
    document.getElementById("buyer-name").focus();
    return;
  }
  const phoneInput = document.getElementById("buyer-phone");
  const phone = phoneInput.value.trim();
  const digits = phone.replace(/\D/g, "");
  if (!/^\+?[0-9 ().-]+$/.test(phone) || digits.length < 10 || digits.length > 15) { showToast("⚠️ Escribí un teléfono válido", "#e69c2f"); phoneInput.focus(); return; }
  if (selected.length === 0) return;

  const ocupados = selected.filter(n => participants[n]);
  if (ocupados.length > 0) {
    showToast("⚠️ Algunos números ya fueron tomados", "#e69c2f");
    selected = selected.filter(n => !participants[n]);
    buildGrid(); updateActionPanel(); return;
  }

  const seller   = currentSeller();
  const waNumber = String(config.whatsapp || "").replace(/\D/g, "");
  if (!/^[1-9]\d{9,14}$/.test(waNumber)) { showToast("⚠️ Configurá tu WhatsApp en el panel", "#e69c2f"); return; }
  const nums  = selected.sort((a, b) => a - b).map(n => (n < 10 ? "0" + n : n)).join(", ");
  const total = formatMoney((selected.length / config.perPerson) * config.priceNum);
  const msg   =
    `¡Hola! 👋 Quiero reservar mi(s) número(s) para la *${config.title}*.\n\n` +
    `🎟 Número(s): *${nums}*\n👤 Nombre: *${name}*\nTeléfono de contacto: *${phone}*\n💰 Total: *${total}*\n` +
    `🎁 Premio: *${config.prizeTitle}*\n` +
    (config.paymentAlias ? `Alias para transferir: *${config.paymentAlias}*\n` : "") +
    (seller ? `🤝 Vengo de parte de: *${seller.name}*\n` : "") +
    (config.date ? `📅 Sorteo: *${config.date}*\n` : "") +
    `\n¡Espero ganar! 🤞`;

  // Abrimos la pestaña ya (dentro del clic) para que el navegador no la bloquee
  const waWin = window.open("", "_blank");

  // Transacción: si alguien tomó un número un segundo antes, no se pisa
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(PARTICIPANTS_REF);
      const current = snap.exists() ? snap.data() : {};
      const tomados = selected.filter(n => current[n]);
      if (tomados.length) throw new Error("TAKEN");
      const updates = {};
      selected.forEach(n => { updates[n] = name; });
      tx.set(PARTICIPANTS_REF, updates, { merge: true });
      if (seller) {
        const sales = {};
        selected.forEach(n => { sales[n] = seller.code; });
        tx.set(SELLER_SALES_REF, sales, { merge: true });
      }
    });
  } catch (err) {
    if (waWin) waWin.close();
    if (err.message === "TAKEN") {
      showToast("⚠️ Alguien tomó uno de esos números. Elige otros.", "#e69c2f");
      selected = selected.filter(n => !participants[n]);
      buildGrid(); updateActionPanel();
    } else {
      console.error(err);
      showToast("❌ No se pudo reservar. Intenta de nuevo.", "#d33");
    }
    return;
  }

  const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(msg)}`;
  if (waWin) waWin.location.href = waUrl; else window.location.href = waUrl;
  showToast("✅ ¡Reserva enviada! Revisa WhatsApp");
  selected = [];
  document.getElementById("buyer-name").value = "";
  phoneInput.value = "";
  updateActionPanel();
};

// ============================================
// PROGRESO
// ============================================
function updateProgress() {
  const sold = Object.keys(participants).length;
  document.getElementById("progress-text").textContent = `${sold} / 100`;
  document.getElementById("progress-fill").style.width = sold + "%";
}

window.clearSelection = function() {
  selected = []; buildGrid(); updateActionPanel();
};

function esc(str) {
  return String(str).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}

// ============================================
// ADMIN - PARTICIPANTES
// ============================================
window.toggleAdmin = function() {
  if (!isAdmin) { showLoginModal(); return; }
  document.getElementById("participantsPanel").classList.toggle("visible");
};

function renderParticipants() {
  const list = document.getElementById("participantsList");
  const keys = Object.keys(participants);

  // Resumen por colaborador (solo admin)
  const summary = document.getElementById("sellerSummary");
  if (isAdmin) {
    const counts = { "": 0 };
    (config.sellers || []).forEach(x => { counts[x.code] = 0; });
    keys.forEach(n => { const c = sellerSales[n] || ""; counts[c] = (counts[c] || 0) + 1; });
    summary.innerHTML = Object.keys(counts).map(c => {
      const label = c === "" ? "Directo (tú)" : "🤝 " + ((getSeller(c) || {}).name || c);
      return `<div class="seller-sum-row"><span>${esc(label)}</span><span>${counts[c]} ${plural(counts[c], "número", "números")} · ${formatMoney((counts[c] / config.perPerson) * config.priceNum)}</span></div>`;
    }).join("");
  } else {
    summary.innerHTML = "";
  }

  if (keys.length === 0) {
    list.innerHTML = `<div class="empty-msg">Aún no hay participantes registrados.</div>`;
    return;
  }
  list.innerHTML = keys.sort((a, b) => +a - +b).map(n => `
    <div class="participant-item">
      <span class="p-num">#${+n < 10 ? "0" + n : n}</span>
      <span class="p-name">${esc(participants[n])}</span>
      ${isAdmin ? `<span class="p-seller">${sellerSales[n] ? "🤝 " + esc((getSeller(sellerSales[n]) || {}).name || sellerSales[n]) : "Directo"}</span>` : ""}
      ${isAdmin ? `<button class="p-del" onclick="removeParticipant(${n})" title="Liberar número">✕</button>` : ""}
    </div>
  `).join("");
}

window.removeParticipant = async function(n) {
  if (!isAdmin) { showLoginModal(); return; }
  if (!confirm(`¿Liberar el número ${n} (${participants[n]})?`)) return;
  await updateDoc(PARTICIPANTS_REF, { [n]: deleteField() });
  await setDoc(SELLER_SALES_REF, { [n]: deleteField() }, { merge: true });
  showToast("Número #" + n + " liberado");
};

window.resetAll = async function() {
  if (!isAdmin) { showLoginModal(); return; }
  if (!confirm("⚠️ ¿Reiniciar toda la rifa? Se borrarán todos los participantes.")) return;
  await setDoc(PARTICIPANTS_REF, {});
  await setDoc(SELLER_SALES_REF, {});
  selected = []; updateActionPanel();
  showToast("🔄 Rifa reiniciada", "#e69c2f");
};

// ============================================
// TOAST
// ============================================
function showToast(msg, color = "#25D366") {
  const t = document.getElementById("toast");
  t.textContent = msg; t.style.background = color;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 3000);
}

// ============================================
// COLABORADORES
// ============================================
function slugify(t) {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
          .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function sellerLink(x, withKey) {
  const u = new URL(location.origin + location.pathname);
  u.searchParams.set("v", x.code);
  if (withKey) u.searchParams.set("k", x.key);
  return u.toString();
}

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); showToast("🔗 Link copiado"); }
  catch { prompt("Copia este link:", t); }
}

window.copySellerLink = function(code, withKey) {
  const x = getSeller(code);
  if (x) copyText(sellerLink(x, withKey));
};

window.addSeller = async function() {
  if (!isAdmin) { showLoginModal(); return; }
  const name = document.getElementById("inp-seller-name").value.trim();
  if (name.split(/\s+/).filter(Boolean).length < 2) { showToast("⚠️ Escribe el nombre del colaborador", "#e69c2f"); return; }
  const base = slugify(name) || "colaborador";
  let code = base, i = 2;
  while ((config.sellers || []).some(x => x.code === code)) code = base + "-" + i++;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join("");
  config.sellers = [...(config.sellers || []), { code, name, key }];
  await setDoc(CONFIG_REF, { sellers: config.sellers }, { merge: true });
  document.getElementById("inp-seller-name").value = "";
  showToast("✅ Colaborador agregado: " + name);
};

window.removeSeller = async function(code) {
  if (!isAdmin) { showLoginModal(); return; }
  const x = getSeller(code);
  if (!x || !confirm(`¿Quitar a ${x.name}? Sus ventas ya hechas se mantienen, pero su link dejará de funcionar.`)) return;
  config.sellers = config.sellers.filter(v => v.code !== code);
  await setDoc(CONFIG_REF, { sellers: config.sellers }, { merge: true });
  showToast("Colaborador quitado", "#667");
};

function renderSellers() {
  const box = document.getElementById("sellers-list");
  const list = config.sellers || [];
  if (list.length === 0) { box.innerHTML = `<div class="empty-msg">Aún no agregaste colaboradores.</div>`; return; }
  box.innerHTML = list.map(x => `
    <div class="seller-item">
      <div class="seller-name">${esc(x.name)}</div>
      <div class="seller-actions">
        <button type="button" onclick="copySellerLink('${x.code}', false)">🔗 Enlace para compartir</button>
        <button type="button" onclick="copySellerLink('${x.code}', true)">📊 Enlace de seguimiento</button>
        <button type="button" class="danger" onclick="removeSeller('${x.code}')" title="Quitar">✕</button>
      </div>
    </div>`).join("");
}

function updateSellerUI() {
  const banner = document.getElementById("seller-banner");
  const x = currentSeller();
  if (x) { banner.textContent = "🤝 Estás comprando con " + x.name; banner.style.display = "block"; }
  else   { banner.style.display = "none"; }
  renderSellerPanel();
}

// Panel "Mis reservas": solo se muestra con el link que incluye la clave (?v=...&k=...)
function renderSellerPanel() {
  const panel = document.getElementById("seller-panel");
  const x = currentSeller();
  if (!x || !sellerKey || sellerKey !== x.key) { panel.style.display = "none"; return; }
  panel.style.display = "block";
  const mine = Object.keys(sellerSales).filter(n => sellerSales[n] === x.code && participants[n]).sort((a, b) => +a - +b);
  document.getElementById("seller-stats").textContent =
    `${mine.length} ${plural(mine.length, "número reservado", "números reservados")} · Total: ${formatMoney((mine.length / config.perPerson) * config.priceNum)}`;
  document.getElementById("seller-sales-list").innerHTML = mine.length === 0
    ? `<div class="empty-msg">Aún no has vendido números.</div>`
    : mine.map(n => `
      <div class="participant-item">
        <span class="p-num">#${+n < 10 ? "0" + n : n}</span>
        <span class="p-name">${esc(participants[n])}</span>
      </div>`).join("");
}

init();

// ============================================
// FLYER GENERATOR
// ============================================

let flyerPhotoDataUrl = null;
let flyerPhotoPos     = "top-right";
let flyerCropX        = 0;
let flyerCropY        = 0;
let flyerCropSize     = 0;
let _cropImg          = null;
let _dragging         = false;
let _dragStartX       = 0, _dragStartY = 0;
let _cropStartX       = 0, _cropStartY = 0;
const CROP_CANVAS_SIZE = 260;

window.setFlyerPos = function(btn) {
  document.querySelectorAll(".flyer-pos-btn").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  flyerPhotoPos = btn.dataset.pos;
};

window.openFlyerModal = function() {
  if (!isAdmin) { showLoginModal(); return; }
  document.getElementById("flyer-modal").classList.add("visible");
};

window.closeFlyerModal = function() {
  document.getElementById("flyer-modal").classList.remove("visible");
};

window.flyerPhotoChange = function(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    flyerPhotoDataUrl = e.target.result;
    const img = new Image();
    img.onload = () => {
      _cropImg = img;
      const sq = Math.min(img.width, img.height);
      flyerCropSize = sq;
      flyerCropX = (img.width  - sq) / 2;
      flyerCropY = (img.height - sq) / 2;
      renderCropPreview();
      document.getElementById("flyer-no-photo").style.display   = "flex";
      document.getElementById("flyer-no-photo").style.display   = "none";
      document.getElementById("flyer-crop-canvas").style.display = "block";
      document.getElementById("flyer-crop-hint").style.display   = "block";
      document.getElementById("flyer-photo-btns").style.display  = "flex";
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
};

function renderCropPreview() {
  const canvas = document.getElementById("flyer-crop-canvas");
  const size   = CROP_CANVAS_SIZE;
  canvas.width = size; canvas.height = size;
  const ctx2   = canvas.getContext("2d");
  ctx2.clearRect(0,0,size,size);
  ctx2.drawImage(_cropImg, flyerCropX, flyerCropY, flyerCropSize, flyerCropSize, 0, 0, size, size);
  // overlay fuera del círculo
  ctx2.save();
  ctx2.beginPath(); ctx2.rect(0,0,size,size);
  ctx2.arc(size/2,size/2,size/2,0,Math.PI*2,true);
  ctx2.fillStyle="rgba(0,0,0,0.55)"; ctx2.fill(); ctx2.restore();
  // borde dorado
  ctx2.beginPath(); ctx2.arc(size/2,size/2,size/2-2,0,Math.PI*2);
  ctx2.strokeStyle="#D4AF37"; ctx2.lineWidth=3; ctx2.stroke();
}

function initCropDrag() {
  const canvas = document.getElementById("flyer-crop-canvas");
  function startDrag(cx,cy){ if(!_cropImg)return; _dragging=true; _dragStartX=cx; _dragStartY=cy; _cropStartX=flyerCropX; _cropStartY=flyerCropY; canvas.style.cursor="grabbing"; }
  function moveDrag(cx,cy){ if(!_dragging)return; const sc=flyerCropSize/CROP_CANVAS_SIZE; flyerCropX=Math.max(0,Math.min(_cropImg.width-flyerCropSize,_cropStartX-(cx-_dragStartX)*sc)); flyerCropY=Math.max(0,Math.min(_cropImg.height-flyerCropSize,_cropStartY-(cy-_dragStartY)*sc)); renderCropPreview(); }
  function endDrag(){ _dragging=false; canvas.style.cursor="grab"; }
  canvas.addEventListener("mousedown",  e=>{e.preventDefault();startDrag(e.clientX,e.clientY);});
  window.addEventListener("mousemove",  e=>moveDrag(e.clientX,e.clientY));
  window.addEventListener("mouseup",    endDrag);
  canvas.addEventListener("touchstart", e=>{e.preventDefault();startDrag(e.touches[0].clientX,e.touches[0].clientY);},{passive:false});
  canvas.addEventListener("touchmove",  e=>{e.preventDefault();moveDrag(e.touches[0].clientX,e.touches[0].clientY);},{passive:false});
  canvas.addEventListener("touchend",   endDrag);
}
initCropDrag();

window.clearFlyerPhoto = function() {
  flyerPhotoDataUrl=null; _cropImg=null;
  document.getElementById("flyer-no-photo").style.display    = "flex";
  document.getElementById("flyer-crop-canvas").style.display  = "none";
  document.getElementById("flyer-crop-hint").style.display    = "none";
  document.getElementById("flyer-photo-btns").style.display   = "none";
  document.getElementById("flyer-photo-input").value = "";
};

window.generateFlyer = async function() {
  const btn = document.getElementById("btn-generate-flyer");
  btn.textContent = "⏳ Generando...";
  btn.disabled = true;

  // ════════════════════════════════════════════
  // LAYOUT — 1080×1920
  //
  // y=55   BADGE                    h=36  → fin=91
  // y=110  TÍTULO                   h=90  → fin=200
  // y=220  divider
  // y=240  PRIZE BOX                h=220 → fin=460
  //   y=262  "PREMIO"
  //   y=298  prizeTitle
  //   y=338  prizeDesc
  //   y=364  línea
  //   y=390  precio                 h=68
  //   y=450  "por número"
  // y=478  divider
  // y=498  "100 números disponibles"
  // y=522  GRILLA 10×10 cel=96×56 gap=5
  //        ancho = 10*101-5 = 1005 → pad=(1080-1005)/2=37.5
  //        alto  = 10*61-5  = 605  → fin = 522+605 = 1127
  // y=1148 contador
  // y=1174 divider
  // y=1196 "¿CÓMO PARTICIPAR?"
  // y=1228 paso 1
  // y=1264 paso 2
  // y=1300 paso 3                   fin≈1328
  // y=1354 divider
  // y=1376 SORTEO BOX               h=96  → fin=1472
  // y=1494 divider
  // y=1518 WA BUTTON                h=60  → fin=1578
  // y=1616 ornamento
  // y=1642 bottom text
  // y=1680 FOTO  cy=1780 (espacio libre hasta borde 1890)
  // ════════════════════════════════════════════

  const W=1080, H=1920;
  const canvas=document.createElement("canvas");
  canvas.width=W; canvas.height=H;
  const ctx=canvas.getContext("2d");

  const GOLD="#D4AF37",GOLD_L="#EED282",GOLD_D="#6E520E",GOLD_M="#AA8228";
  const WHITE="#FFF",CREAM="#F2E6C8",MUTED="#948870",DKBOX="#0E0E20",GREEN="#19A94B";

  // FONDO
  const bg=ctx.createLinearGradient(0,0,0,H);
  bg.addColorStop(0,"#08080F"); bg.addColorStop(1,"#141426");
  ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);

  // GLOW SUPERIOR
  const g1=ctx.createRadialGradient(W/2,-60,0,W/2,-60,600);
  g1.addColorStop(0,"rgba(210,160,50,0.5)"); g1.addColorStop(1,"rgba(0,0,0,0)");
  ctx.fillStyle=g1; ctx.fillRect(0,0,W,H);

  // ESTRELLAS
  const stars=[[110,65],[330,42],[710,80],[890,38],[195,150],[800,115],[460,22],[1015,155],[52,185],[1042,62]];
  ctx.fillStyle="rgba(255,248,210,0.4)";
  for(const[sx,sy]of stars){ctx.beginPath();ctx.arc(sx,sy,1.5,0,Math.PI*2);ctx.fill();}

  // BORDES
  ctx.strokeStyle=GOLD_M; ctx.lineWidth=1; ctx.strokeRect(22,22,W-44,H-44);
  ctx.strokeStyle=GOLD_D; ctx.lineWidth=1; ctx.strokeRect(30,30,W-60,H-60);
  ctx.strokeStyle=GOLD;   ctx.lineWidth=2;
  for(const[x,y,dx,dy]of[[40,40,1,1],[W-40,40,-1,1],[40,H-40,1,-1],[W-40,H-40,-1,-1]]){
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+dx*22,y);ctx.stroke();
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x,y+dy*22);ctx.stroke();
  }

  // HELPERS
  function ctext(text,y,font,color,shadow=true){
    ctx.font=font; ctx.textAlign="center";
    if(shadow){ctx.fillStyle="rgba(0,0,0,0.8)";ctx.fillText(text,W/2+2,y+3);}
    ctx.fillStyle=color; ctx.fillText(text,W/2,y);
  }
  function divline(y,span=500){
    ctx.strokeStyle=GOLD_D; ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(W/2-span/2,y);ctx.lineTo(W/2+span/2,y);ctx.stroke();
    ctx.fillStyle=GOLD_M;
    ctx.beginPath();ctx.moveTo(W/2,y-5);ctx.lineTo(W/2+5,y);ctx.lineTo(W/2,y+5);ctx.lineTo(W/2-5,y);ctx.closePath();ctx.fill();
  }
  function rrect(x,y,w,h,r,fill,stroke,lw=1){
    ctx.beginPath();
    ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.arcTo(x+w,y,x+w,y+r,r);
    ctx.lineTo(x+w,y+h-r);ctx.arcTo(x+w,y+h,x+w-r,y+h,r);
    ctx.lineTo(x+r,y+h);ctx.arcTo(x,y+h,x,y+h-r,r);
    ctx.lineTo(x,y+r);ctx.arcTo(x,y,x+r,y,r);ctx.closePath();
    if(fill){ctx.fillStyle=fill;ctx.fill();}
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw;ctx.stroke();}
  }

  // ── 1. BADGE  y=55
  const badge="✦   RIFA SOLIDARIA   ✦";
  ctx.font="bold 22px sans-serif"; ctx.textAlign="center";
  const bw=ctx.measureText(badge).width+52;
  rrect((W-bw)/2,55,bw,36,18,"#8A661A",GOLD_L,1);
  ctx.fillStyle="#0C0800"; ctx.fillText(badge,W/2,79);

  // ── 2. TÍTULO  y=110→200
  ctext(config.title, 196, "bold 80px Georgia,serif", GOLD_L);

  // ── 3. DIVIDER  y=220
  divline(220,540);

  // ── 4. PRIZE BOX  y=240→460
  rrect(56,240,W-112,220,20,DKBOX,"#A87C2A",1);
  const pg=ctx.createRadialGradient(W/2,240,0,W/2,240,200);
  pg.addColorStop(0,"rgba(200,148,50,0.1)");pg.addColorStop(1,"rgba(0,0,0,0)");
  ctx.fillStyle=pg; ctx.fillRect(56,240,W-112,220);
  ctext("P  R  E  M  I  O",             264, "bold 22px sans-serif", GOLD,  false);
  ctext(config.prizeTitle,               306, "bold 36px sans-serif", WHITE);
  ctext(config.prizeDesc||"",            346, "27px sans-serif",      MUTED);
  ctx.strokeStyle=GOLD_D; ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(W/2-80,368);ctx.lineTo(W/2+80,368);ctx.stroke();
  ctext(config.price,                    436, "bold 66px Georgia,serif", GOLD_L);
  ctext("por número",                    456, "26px sans-serif",      MUTED);

  // ── 5. DIVIDER  y=478
  divline(478,540);

  // ── 6. "100 NÚMEROS"  y=498
  ctext("— 100 números disponibles —", 498, "26px sans-serif", MUTED, false);

  // ── 7. GRILLA  y=522  10 cols × 10 filas  cel=96×56 gap=5
  // ancho = 10*96 + 9*5 = 960+45 = 1005  padX=(1080-1005)/2=37
  // alto  = 10*56 + 9*5 = 560+45 = 605   fin=522+605=1127
  const GCW=96, GCH=56, GGAP=5, GCOLS=10;
  const GX0=Math.round((W-(GCOLS*GCW+(GCOLS-1)*GGAP))/2);
  const sold=Object.keys(participants);
  for(let idx=0;idx<100;idx++){
    const num=String(idx+1).padStart(2,"0");
    const row=Math.floor(idx/GCOLS), col=idx%GCOLS;
    const nx=GX0+col*(GCW+GGAP), ny=522+row*(GCH+GGAP);
    const taken=!!participants[idx+1];
    rrect(nx,ny,GCW,GCH,8,
      taken?"#2a1a4a":(idx%2===0?"#14142C":"#0F0F22"),
      taken?"#6040A0":"#41300C",1);
    ctx.fillStyle=taken?"#9060E0":"#967C44";
    ctx.font="bold 30px sans-serif"; ctx.textAlign="center";
    ctx.fillText(num, nx+GCW/2, ny+GCH-14);
  }
  // fin real: ny_last=522+9*(56+5)=522+549=1071, +56=1127 ✓

  // ── 8. CONTADOR  y=1148
  ctext(`${sold.length} reservados  ·  ${100-sold.length} disponibles`, 1148, "26px sans-serif", MUTED, false);

  // ── 9. DIVIDER  y=1174
  divline(1174,500);

  // ── 10. "¿CÓMO PARTICIPAR?"  y=1196
  ctext("¿ C Ó M O   P A R T I C I P A R ?", 1196, "bold 22px sans-serif", GOLD, false);

  // ── 11. PASOS  y=1228/1264/1300
  const steps=[
    ["① ",`Elegí números en grupos de ${config.perPerson} en esta página`],
    ["② ","Escribe tu nombre y toca WhatsApp"],
    ["③ ","Realiza el pago y queda reservado"],
  ];
  let sy=1228;
  for(const[n,t]of steps){
    ctx.font="28px sans-serif"; ctx.textAlign="center";
    const nw=ctx.measureText(n).width, tw=ctx.measureText(n+t).width;
    const sx2=(W-tw)/2;
    ctx.fillStyle=GOLD;  ctx.textAlign="left"; ctx.fillText(n,sx2,sy);
    ctx.fillStyle=CREAM; ctx.fillText(t,sx2+nw,sy);
    sy+=36;
  }
  // fin pasos ≈ 1300+30=1330

  // ── 12. DIVIDER  y=1354
  divline(1354,500);

  // ── 13. SORTEO BOX  y=1376→1472  h=96
  rrect(120,1376,W-240,96,16,DKBOX,GOLD_D,1);
  ctext("S O R T E O",                     1402, "bold 22px sans-serif", GOLD,  false);
  ctext(config.date||"Fecha por confirmar", 1448, "36px sans-serif",     CREAM);

  // ── 14. DIVIDER  y=1494
  divline(1494,500);

  // ── 15. WA BUTTON  y=1518→1578  h=60
  const waText="Reservar  →  wa.me/"+config.whatsapp;
  ctx.font="28px sans-serif";
  const waW=ctx.measureText(waText).width+64, waX=(W-waW)/2;
  rrect(waX,1518,waW,60,30,GREEN,"#0F783A",2);
  ctx.fillStyle="rgba(0,40,10,0.5)"; ctx.textAlign="left"; ctx.fillText(waText,waX+33,1557);
  ctx.fillStyle=WHITE; ctx.fillText(waText,waX+32,1556);

  // ── 16. ORNAMENTO  y=1616
  ctx.strokeStyle=GOLD_D; ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(80,1616);ctx.lineTo(W-80,1616);ctx.stroke();
  ctx.fillStyle=GOLD_M;
  for(const ox of[W/2-100,W/2,W/2+100]){
    ctx.beginPath();ctx.moveTo(ox,1611);ctx.lineTo(ox+4,1616);ctx.lineTo(ox,1621);ctx.lineTo(ox-4,1616);ctx.closePath();ctx.fill();
  }

  // ── 17. BOTTOM TEXT  y=1642
  ctext("Todos los números son únicos  ·  Hecho con ❤️", 1642, "26px sans-serif", MUTED, false);

  // ── 18. FOTO CIRCULAR  posiciones en zona libre y=1660→1890
  if(flyerPhotoDataUrl){
    await new Promise(resolve=>{
      const img2=new Image();
      img2.onload=()=>{
        const cs=200;
        const pos={
          "top-right":   {cpx:W-cs/2-55, cpy:1775},
          "top-left":    {cpx:cs/2+55,   cpy:1775},
          "bottom-right":{cpx:W-cs/2-55, cpy:1775},
          "bottom-left": {cpx:cs/2+55,   cpy:1775},
        };
        const{cpx,cpy}=pos[flyerPhotoPos]||pos["top-right"];

        const pg2=ctx.createRadialGradient(cpx,cpy,0,cpx,cpy,cs*0.8);
        pg2.addColorStop(0,"rgba(212,175,55,0.3)");pg2.addColorStop(1,"rgba(0,0,0,0)");
        ctx.fillStyle=pg2;ctx.beginPath();ctx.arc(cpx,cpy,cs*0.8,0,Math.PI*2);ctx.fill();
        ctx.beginPath();ctx.arc(cpx,cpy,cs/2+10,0,Math.PI*2);ctx.strokeStyle=GOLD_D;ctx.lineWidth=1;ctx.stroke();
        ctx.beginPath();ctx.arc(cpx,cpy,cs/2+5, 0,Math.PI*2);ctx.strokeStyle=GOLD;  ctx.lineWidth=3;ctx.stroke();
        ctx.save();
        ctx.beginPath();ctx.arc(cpx,cpy,cs/2,0,Math.PI*2);ctx.clip();
        ctx.drawImage(img2,flyerCropX,flyerCropY,flyerCropSize,flyerCropSize,cpx-cs/2,cpy-cs/2,cs,cs);
        ctx.restore();
        ctx.beginPath();ctx.arc(cpx,cpy,cs/2,0,Math.PI*2);
        ctx.strokeStyle="rgba(238,210,130,0.5)";ctx.lineWidth=2;ctx.stroke();
        resolve();
      };
      img2.src=flyerPhotoDataUrl;
    });
  }

  // DESCARGAR
  const link=document.createElement("a");
  link.download="flyer-rifa.png";
  link.href=canvas.toDataURL("image/png");
  link.click();
  btn.textContent="⬇️ Descargar Flyer PNG";
  btn.disabled=false;
  showToast("✅ Flyer descargado");
};
