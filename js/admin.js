// Import statici (niente "await" al primo livello: così funziona anche su tablet/browser meno recenti)
import { app, db, formatPrice, TAGS, fetchSeed, WEEK, hasDays, daysLabel } from "./firebase.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { collection, doc, onSnapshot, setDoc, addDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, arrayUnion } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { UPDATES } from "./updates.js";
import { loadEN } from "./i18n.js";

window.__adminLoaded = true;

const $ = (s) => document.querySelector(s);
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const toast = (msg) => { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove("show"), 2600); };

const auth = getAuth(app);   // il login resta salvato sul dispositivo
const enP = loadEN();

// ---------- COMPATIBILITÀ ----------
// <dialog> non supportato (browser vecchi): finestra semplice
document.querySelectorAll("dialog").forEach((d) => {
  if (typeof d.showModal !== "function") {
    d.showModal = () => { d.setAttribute("open", ""); d.classList.add("shim"); document.body.classList.add("dlg-open"); };
    d.close = () => { d.removeAttribute("open"); document.body.classList.remove("dlg-open"); };
  }
});
// evidenzia le spunte selezionate anche senza il selettore CSS :has
document.addEventListener("change", (e) => {
  const l = e.target.closest(".chipset label");
  if (l) l.classList.toggle("on", e.target.checked);
});
const clone = (x) => JSON.parse(JSON.stringify(x));

let categories = [], products = [], unsubs = [], settings = null;
const seedP = fetchSeed();

// ---------- AUTH ----------
onAuthStateChanged(auth, (user) => {
  $("#boot").hidden = true;
  $("#login").hidden = !!user;
  $("#app").hidden = !user;
  unsubs.forEach((u) => u()); unsubs = [];
  if (user) startListeners();
});

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#loginErr").textContent = "";
  try {
    await signInWithEmailAndPassword(auth, $("#email").value.trim(), $("#password").value);
  } catch (err) {
    const c = err.code || "";
    $("#loginErr").textContent =
      c.includes("network") ? "Nessuna connessione a internet. Riprova." :
      c.includes("too-many") ? "Troppi tentativi: aspetta qualche minuto e riprova." :
      "Email o password non corrette.";
    console.error(err);
  }
});
$("#logout").addEventListener("click", () => signOut(auth));

// ---------- DATA ----------
function startListeners() {
  unsubs.push(onSnapshot(collection(db, "categories"), (s) => {
    categories = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    renderAll();
  }, (e) => toast("Errore lettura categorie: " + e.code)));
  unsubs.push(onSnapshot(collection(db, "products"), (s) => {
    products = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    renderAll();
    applyUpdates();
  }));
  unsubs.push(onSnapshot(doc(db, "settings", "general"), (s) => {
    settings = s.data() || {};
    if (document.activeElement !== $("#notesText")) $("#notesText").value = (settings.notes || []).join("\n");
    renderInfo();
    $("#v2Banner").hidden = !categories.length || !!settings.v2;
    applyUpdates();
  }));
}

function renderAll() {
  $("#seedBanner").hidden = categories.length > 0;
  $("#v2Banner").hidden = !categories.length || !settings || !!settings.v2;
  // filtro + select categoria
  const cur = $("#pFilter").value;
  const opts = categories.map((c) => `<option value="${esc(c.id)}">${esc(c.emoji || "")} ${esc(c.name)}</option>`).join("");
  $("#pFilter").innerHTML = `<option value="">Tutte le categorie</option>${opts}`;
  $("#pFilter").value = cur;
  $("#pCat").innerHTML = opts;
  renderProducts();
  renderCategories();
}

function renderProducts() {
  const q = $("#pSearch").value.trim().toLowerCase();
  const f = $("#pFilter").value;
  let html = "";
  for (const c of categories) {
    if (f && c.id !== f) continue;
    const items = products.filter((p) => p.categoryId === c.id && (!q || p.name.toLowerCase().includes(q)));
    if (!items.length && q) continue;
    html += `<div class="group-title">${esc(c.emoji || "")} ${esc(c.name)} <small>${items.length} prodotti</small></div>`;
    html += items.map((p) => `
      <div class="row-item" data-pid="${esc(p.id)}">
        ${p.image ? `<img class="thumb" src="${esc(p.image)}" alt="" loading="lazy">` : `<div class="thumb">🐺</div>`}
        <div class="info">
          <div class="name">${esc(p.name)}${p.available === false ? '<span class="pill">Esaurito</span>' : ""}${p.visible === false ? '<span class="pill grey">Nascosto</span>' : ""}${hasDays(p) ? `<span class="pill gold">📅 ${esc(daysLabel(p.days))}</span>` : ""}</div>
          <div class="meta">${esc((p.description || "").slice(0, 70))}</div>
        </div>
        <div class="pr">${formatPrice(p.price)}</div>
      </div>`).join("");
  }
  const orphans = products.filter((p) => !categories.some((c) => c.id === p.categoryId));
  if (orphans.length && !f) {
    html += `<div class="group-title">⚠️ Senza categoria</div>` + orphans.map((p) =>
      `<div class="row-item" data-pid="${esc(p.id)}"><div class="thumb">?</div><div class="info"><div class="name">${esc(p.name)}</div></div><div class="pr">${formatPrice(p.price)}</div></div>`).join("");
  }
  $("#productList").innerHTML = html || `<p class="hint">Nessun prodotto.</p>`;
}

function renderCategories() {
  $("#categoryList").innerHTML = categories.map((c) => `
    <div class="row-item" data-cid="${esc(c.id)}">
      <div class="thumb">${esc(c.emoji || "🐺")}</div>
      <div class="info">
        <div class="name">${esc(c.name)}${c.visible === false ? '<span class="pill grey">Nascosta</span>' : ""}</div>
        <div class="meta">Ordine ${c.order ?? 0} · ${products.filter((p) => p.categoryId === c.id).length} prodotti</div>
      </div>
    </div>`).join("") || `<p class="hint">Nessuna categoria.</p>`;
}

$("#pSearch").addEventListener("input", renderProducts);
$("#pFilter").addEventListener("change", renderProducts);

// ---------- TABS ----------
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
  ["products", "categories", "notes", "info", "guide"].forEach((n) => ($("#tab-" + n).hidden = n !== t.dataset.tab));
}));
document.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

// ---------- IMMAGINI ----------
// Compressione lato client in WebP e salvataggio come data-URL nel documento Firestore
// (niente Firebase Storage → nessun piano a pagamento richiesto).
function loadBitmap(file) {
  if (window.createImageBitmap) return createImageBitmap(file);
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img); img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}
async function compressImage(file, maxSide = 900) {
  const bmp = await loadBitmap(file);
  let side = maxSide, quality = 0.8, out;
  for (let i = 0; i < 6; i++) {
    const scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    out = c.toDataURL("image/webp", quality);
    if (!out.startsWith("data:image/webp")) out = c.toDataURL("image/jpeg", quality);
    if (out.length < 350000) break;
    quality -= 0.1; side = Math.round(side * 0.85);
  }
  return out;
}

// ---------- GIORNI DI DISPONIBILITÀ ----------
const DAY_FULL = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];
const dayOpts = `<option value="">—</option>` + WEEK.map((d) => `<option value="${d}">${DAY_FULL[d]}</option>`).join("");
$("#pDayFrom").innerHTML = $("#pDayTo").innerHTML = dayOpts;
function setDays(list) {
  document.querySelectorAll("#pDays input").forEach((i) => {
    i.checked = list.includes(Number(i.value));
    i.closest("label").classList.toggle("on", i.checked);
  });
}
// "dal … al …": spunta tutti i giorni dell'intervallo (anche a cavallo della domenica, es. sab → lun)
function applyRange() {
  const f = $("#pDayFrom").value, t = $("#pDayTo").value;
  if (f === "" || t === "") return;
  const a = WEEK.indexOf(Number(f)), b = WEEK.indexOf(Number(t));
  const list = [];
  for (let i = a; ; i = (i + 1) % 7) { list.push(WEEK[i]); if (i === b) break; }
  setDays(list);
}
$("#pDayFrom").addEventListener("change", applyRange);
$("#pDayTo").addEventListener("change", applyRange);
document.querySelectorAll("[data-days]").forEach((b) => b.addEventListener("click", () => {
  setDays(b.dataset.days.split(",").map(Number));
  $("#pDayFrom").value = $("#pDayTo").value = "";
}));

// ---------- PRODOTTO ----------
let editingP = null, pImage = "";
function setPreview(src) {
  pImage = src || "";
  $("#photoPrev").innerHTML = pImage ? `<img src="${esc(pImage)}" alt="">` : "<span>Nessuna foto</span>";
}
function openProduct(p) {
  editingP = p || null;
  $("#pTitle").textContent = p ? "Modifica prodotto" : "Nuovo prodotto";
  $("#pName").value = p?.name || "";
  $("#pDesc").value = p?.description || "";
  $("#pNameEn").value = p?.name_en || "";
  $("#pDescEn").value = p?.description_en || "";
  enP.then((en) => {   // suggerimento: traduzione già presente
    const t = p && en.products?.[p.id];
    $("#pNameEn").placeholder = t?.name || "Se vuoto resta in italiano";
    $("#pDescEn").placeholder = t?.description || "";
  });
  $("#pPrice").value = p?.price ?? "";
  $("#pCat").value = p?.categoryId || $("#pFilter").value || categories[0]?.id || "";
  const sameCat = products.filter((x) => x.categoryId === $("#pCat").value);
  $("#pOrder").value = p?.order ?? (sameCat.length ? Math.max(...sameCat.map((x) => x.order ?? 0)) + 1 : 0);
  $("#pAvail").checked = p?.available !== false;
  $("#pVisible").checked = p?.visible !== false;
  $("#pDelete").hidden = !p;
  const chk = (name, val, on, txt) => `<label class="${on ? "on" : ""}"><input type="checkbox" name="${name}" value="${val}" ${on ? "checked" : ""}>${txt}</label>`;
  $("#pTags").innerHTML = Object.entries(TAGS).map(([k, t]) => chk("tag", k, p?.tags?.includes(k), `${t.icon} ${t.label}`)).join("");
  seedP.then((seed) => {
    $("#pAllergens").innerHTML = seed.allergens.map((a) => chk("alg", a.id, p?.allergens?.includes(a.id), `${a.icon} ${a.name}`)).join("");
  });
  // giorni di disponibilità (nessuno salvato = tutti i giorni)
  const days = hasDays(p || {}) ? p.days : WEEK;
  $("#pDays").innerHTML = WEEK.map((d) => chk("day", d, days.includes(d), DAY_FULL[d])).join("");
  $("#pDayFrom").value = $("#pDayTo").value = "";
  setPreview(p?.image);
  $("#photoInput").value = "";
  $("#pDialog").showModal();
}
$("#addProduct").addEventListener("click", () => {
  if (!categories.length) return toast("Crea prima una categoria");
  openProduct(null);
});
$("#productList").addEventListener("click", (e) => {
  const r = e.target.closest("[data-pid]");
  if (r) openProduct(products.find((p) => p.id === r.dataset.pid));
});
$("#photoInput").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $("#photoPrev").innerHTML = "<span>Elaboro…</span>";
  try { setPreview(await compressImage(f)); } catch (err) { console.error(err); toast("Immagine non valida"); setPreview(pImage); }
});
$("#photoRemove").addEventListener("click", () => setPreview(""));

// giorni spuntati; tutti o nessuno = sempre disponibile (lista vuota)
function pickedDays() {
  const d = [...document.querySelectorAll("#pDays input:checked")].map((i) => Number(i.value));
  return d.length === 7 || d.length === 0 ? [] : d.sort((a, b) => WEEK.indexOf(a) - WEEK.indexOf(b));
}
$("#pForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = {
    name: $("#pName").value.trim(),
    description: $("#pDesc").value.trim(),
    name_en: $("#pNameEn").value.trim(),
    description_en: $("#pDescEn").value.trim(),
    price: Math.round(parseFloat(String($("#pPrice").value).replace(",", ".")) * 100) / 100 || 0,
    categoryId: $("#pCat").value,
    order: parseInt($("#pOrder").value, 10) || 0,
    available: $("#pAvail").checked,
    visible: $("#pVisible").checked,
    image: pImage,
    tags: [...document.querySelectorAll("#pTags input:checked")].map((i) => i.value),
    allergens: [...document.querySelectorAll("#pAllergens input:checked")].map((i) => i.value),
    days: pickedDays(),
    updatedAt: serverTimestamp()
  };
  $("#pSave").disabled = true;
  try {
    if (editingP) await updateDoc(doc(db, "products", editingP.id), data);
    else await addDoc(collection(db, "products"), data);
    $("#pDialog").close();
    toast("Prodotto salvato ✔");
  } catch (err) { console.error(err); toast("Errore salvataggio: " + err.code); }
  $("#pSave").disabled = false;
});
$("#pDelete").addEventListener("click", async () => {
  if (!editingP || !confirm(`Eliminare "${editingP.name}"?`)) return;
  await deleteDoc(doc(db, "products", editingP.id));
  $("#pDialog").close();
  toast("Prodotto eliminato");
});

// ---------- CATEGORIA ----------
let editingC = null;
function openCategory(c) {
  editingC = c || null;
  $("#cTitle").textContent = c ? "Modifica categoria" : "Nuova categoria";
  $("#cName").value = c?.name || "";
  $("#cEmoji").value = c?.emoji || "";
  $("#cDesc").value = c?.description || "";
  $("#cOrder").value = c?.order ?? (categories.length ? Math.max(...categories.map((x) => x.order ?? 0)) + 1 : 0);
  $("#cVisible").checked = c?.visible !== false;
  $("#cDelete").hidden = !c;
  $("#cDialog").showModal();
}
$("#addCategory").addEventListener("click", () => openCategory(null));
$("#categoryList").addEventListener("click", (e) => {
  const r = e.target.closest("[data-cid]");
  if (r) openCategory(categories.find((c) => c.id === r.dataset.cid));
});
$("#cForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = {
    name: $("#cName").value.trim(),
    emoji: $("#cEmoji").value.trim(),
    description: $("#cDesc").value.trim(),
    order: parseInt($("#cOrder").value, 10) || 0,
    visible: $("#cVisible").checked
  };
  try {
    if (editingC) await updateDoc(doc(db, "categories", editingC.id), data);
    else await addDoc(collection(db, "categories"), data);
    $("#cDialog").close();
    toast("Categoria salvata ✔");
  } catch (err) { console.error(err); toast("Errore: " + err.code); }
});
$("#cDelete").addEventListener("click", async () => {
  if (!editingC) return;
  const n = products.filter((p) => p.categoryId === editingC.id).length;
  if (n) return toast(`La categoria contiene ${n} prodotti: spostali o eliminali prima.`);
  if (!confirm(`Eliminare la categoria "${editingC.name}"?`)) return;
  await deleteDoc(doc(db, "categories", editingC.id));
  $("#cDialog").close();
  toast("Categoria eliminata");
});

// ---------- NOTE ----------
$("#saveNotes").addEventListener("click", async () => {
  const notes = $("#notesText").value.split("\n").map((s) => s.trim()).filter(Boolean);
  try { await setDoc(doc(db, "settings", "general"), { notes }, { merge: true }); toast("Note salvate ✔"); }
  catch (err) { toast("Errore: " + err.code); }
});

// ---------- IMPORT INIZIALE ----------
$("#seedBtn").addEventListener("click", async () => {
  if (!confirm("Importare il menu iniziale nel database?")) return;
  $("#seedBtn").disabled = true;
  try {
    const seed = await fetch("/seed.json").then((r) => r.json());
    const batch = writeBatch(db);
    seed.categories.forEach(({ id, ...c }) => batch.set(doc(db, "categories", id), { ...c, visible: true }));
    seed.products.forEach(({ id, ...p }) => batch.set(doc(db, "products", id), { ...p, visible: true }));
    batch.set(doc(db, "settings", "general"), { notes: seed.notes, info: seed.info, reviews: seed.reviews, v2: true });
    await batch.commit();
    toast(`Importati ${seed.products.length} prodotti ✔`);
  } catch (err) { console.error(err); toast("Errore import: " + (err.code || err.message)); }
  $("#seedBtn").disabled = false;
});

// ---------- INFO & RECENSIONI ----------
let revs = [], infoLoaded = false;
async function renderInfo() {
  if (infoLoaded || !settings) return;   // non sovrascrivere mentre si modifica
  infoLoaded = true;
  const seed = await seedP;
  const info = { ...seed.info, ...(settings.info || {}) };
  $("#iAddr").value = info.address || "";
  $("#iMaps").value = info.mapsQuery || "";
  $("#iPhone").value = info.phone || "";
  $("#iRating").value = info.googleRating ?? "";
  $("#iCount").value = info.googleCount ?? "";
  $("#iGUrl").value = info.googleUrl || "";
  revs = clone(settings.reviews || seed.reviews || []);
  drawRevs();
}
function drawRevs() {
  $("#revList").innerHTML = revs.map((r, i) => `
    <div class="rev" data-i="${i}">
      <div class="row">
        <label>Nome<input data-k="author" value="${esc(r.author)}"></label>
        <label class="rate">Stelle<select data-k="rating">${[5, 4, 3, 2, 1].map((n) => `<option ${n == r.rating ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <button type="button" class="btn danger sm del">✕</button>
      </div>
      <label>Testo<textarea data-k="text" rows="3">${esc(r.text)}</textarea></label>
    </div>`).join("") || `<p class="hint">Nessuna recensione.</p>`;
}
$("#revList").addEventListener("input", (e) => {
  const k = e.target.dataset.k, i = e.target.closest(".rev")?.dataset.i;
  if (k && i != null) revs[i][k] = k === "rating" ? Number(e.target.value) : e.target.value;
});
$("#revList").addEventListener("click", (e) => {
  if (!e.target.classList.contains("del")) return;
  revs.splice(Number(e.target.closest(".rev").dataset.i), 1);
  drawRevs();
});
$("#addRev").addEventListener("click", () => { revs.unshift({ author: "", rating: 5, text: "" }); drawRevs(); });
$("#saveInfo").addEventListener("click", async () => {
  const info = {
    address: $("#iAddr").value.trim(), mapsQuery: $("#iMaps").value.trim(), phone: $("#iPhone").value.trim(),
    googleRating: parseFloat($("#iRating").value) || 0, googleCount: parseInt($("#iCount").value, 10) || 0,
    googleUrl: $("#iGUrl").value.trim()
  };
  const reviews = revs.filter((r) => r.text?.trim()).map((r) => ({ author: r.author.trim(), rating: r.rating || 5, text: r.text.trim() }));
  try { await setDoc(doc(db, "settings", "general"), { info, reviews }, { merge: true }); toast("Info salvate ✔"); }
  catch (err) { toast("Errore: " + err.code); }
});

// ---------- IMPORT NOVITÀ (caratteristiche, info, recensioni) su database già popolato ----------
$("#v2Btn").addEventListener("click", async () => {
  $("#v2Btn").disabled = true;
  try {
    const seed = await seedP;
    const batch = writeBatch(db);
    const ids = new Set(products.map((p) => p.id));
    seed.products.forEach((p) => {
      if (ids.has(p.id) && p.tags.length) batch.update(doc(db, "products", p.id), { tags: p.tags });
    });
    batch.set(doc(db, "settings", "general"), {
      info: settings?.info || seed.info, reviews: settings?.reviews || seed.reviews, v2: true
    }, { merge: true });
    await batch.commit();
    infoLoaded = false;
    toast("Importazione completata ✔");
  } catch (err) { console.error(err); toast("Errore: " + (err.code || err.message)); }
  $("#v2Btn").disabled = false;
});

// ---------- PDF ----------
// Generato al momento dai dati attuali: ogni modifica al menu è subito inclusa nel PDF.
document.querySelectorAll("[data-pdf]").forEach((btn) => btn.addEventListener("click", async () => {
  const label = btn.textContent;
  btn.disabled = true;
  try {
    const { generateMenuPdf } = await import("./pdf.js");
    const name = await generateMenuPdf({
      categories, products, settings: settings || {}, seed: await seedP, lang: btn.dataset.pdf,
      onProgress: (m) => (btn.textContent = m.length > 18 ? m.slice(0, 18) + "…" : m)
    });
    toast("PDF scaricato ✔ " + name);
  } catch (err) { console.error(err); toast("Errore PDF: " + err.message); }
  btn.textContent = label;
  btn.disabled = false;
}));

// ---------- AGGIORNAMENTI PREPARATI DA IVAN ----------
// Le modifiche in js/updates.js vengono applicate una sola volta, da sole, al primo accesso.
let applying = false;
async function applyUpdates() {
  if (applying || !settings || !products.length) return;
  const done = new Set(settings.appliedUpdates || []);
  const todo = UPDATES.filter((u) => !done.has(u.id));
  if (!todo.length) return;
  applying = true;
  try {
    const batch = writeBatch(db);
    const names = new Set(products.map((p) => (p.name || "").trim().toLowerCase()));
    const ids = new Set(products.map((p) => p.id));
    const added = [];
    for (const u of todo) {
      for (const p of u.add || []) {
        // salta se il prodotto esiste già (stesso id o stesso nome)
        if (ids.has(p.id) || names.has(p.data.name.trim().toLowerCase())) continue;
        batch.set(doc(db, "products", p.id), { ...p.data, updatedAt: serverTimestamp() });
        added.push(p.data.name);
      }
      for (const s of u.set || []) {
        const p = products.find((x) => x.id === s.id);
        if (!p) continue;   // prodotto eliminato nel frattempo: niente da fare
        batch.update(doc(db, "products", s.id), { ...s.data, updatedAt: serverTimestamp() });
        added.push(p.name + (s.data.days ? ` (📅 ${daysLabel(s.data.days)})` : ""));
      }
    }
    batch.set(doc(db, "settings", "general"), { appliedUpdates: arrayUnion(...todo.map((u) => u.id)) }, { merge: true });
    await batch.commit();
    if (added.length) toast("Menu aggiornato: " + added.join(" • "));
  } catch (err) { console.error(err); toast("Errore aggiornamento: " + (err.code || err.message)); applying = false; return; }
  applying = false;
}
