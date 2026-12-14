// Firebase (SDK modulare via CDN). La apiKey web di Firebase è pubblica per design:
// la sicurezza è garantita dalle regole in firestore.rules.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyD4fOUXW04FQHFti1ObPAD9A52aaQEyvE0",
  authDomain: "menudigitale-3ba26.firebaseapp.com",
  projectId: "menudigitale-3ba26",
  storageBucket: "menudigitale-3ba26.firebasestorage.app",
  messagingSenderId: "44574953668",
  appId: "1:44574953668:web:e0965177ef2f978a5e3991"
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const SDK = "https://www.gstatic.com/firebasejs/11.10.0";

export const formatPrice = (n) =>
  "€ " + Number(n || 0).toFixed(2).replace(".", ",");

// Caratteristiche prodotto (importate da leggimenu + gestibili da admin)
export const TAGS = {
  // surgelato: niente icona in evidenza, solo un asterisco accanto al nome (nota "* Prodotto surgelato")
  "surgelato": { icon: "*", label: "Prodotto surgelato", asterisk: true },
  "abbattuto": { icon: "🧊", label: "Contiene prodotti abbattuti" },
  "piccante": { icon: "🌶️", label: "Piccante" },
  "senza-glutine": { icon: "🌾", label: "Senza glutine" },
  "senza-lattosio": { icon: "🥛", label: "Senza lattosio" },
  "vegetariano": { icon: "🥦", label: "Vegetariano" }
};

// Caratteristiche da mostrare come icona/etichetta (escluse quelle ad asterisco)
export const visibleTags = (p) => (p.tags || []).filter((k) => TAGS[k] && !TAGS[k].asterisk);
export const isFrozen = (p) => (p.tags || []).includes("surgelato");
// Nome con asterisco se surgelato (senza duplicarlo se è già nel nome)
export const displayName = (p) => (isFrozen(p) && !/\*\s*$/.test(p.name || "") ? `${p.name} *` : p.name || "");

// Giorni di disponibilità: p.days = numeri dei giorni (0 = domenica … 6 = sabato, come Date.getDay()).
// Vuoto o assente = disponibile tutti i giorni.
export const WEEK = [1, 2, 3, 4, 5, 6, 0];   // ordine lunedì → domenica
export const DAY_NAMES = {
  it: ["dom", "lun", "mar", "mer", "gio", "ven", "sab"],
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
};
export const hasDays = (p) => Array.isArray(p.days) && p.days.length > 0 && p.days.length < 7;
// "lun–gio", "ven–dom", "lun, mer" …
export function daysLabel(days, lang = "it") {
  const names = DAY_NAMES[lang] || DAY_NAMES.it;
  const on = WEEK.map((d) => days.includes(d));
  const runs = [];
  for (let i = 0; i < 7; i++) {
    if (!on[i]) continue;
    let j = i;
    while (j + 1 < 7 && on[j + 1]) j++;
    runs.push(j - i >= 2 ? `${names[WEEK[i]]}–${names[WEEK[j]]}` : WEEK.slice(i, j + 1).map((d) => names[d]).join(", "));
    i = j;
  }
  return runs.join(", ");
}
// Il locale chiude alle 2: fino alle 5 di notte conta ancora come il giorno prima
export const serviceDay = () => new Date(Date.now() - 5 * 3600e3).getDay();
export const availableToday = (p) => !hasDays(p) || p.days.includes(serviceDay());

// Prodotti preparati in js/updates.js ma non ancora salvati nel database (vengono salvati al primo login admin):
// li mostriamo già nel menu, senza duplicare quelli esistenti.
function withPending(products, applied, { UPDATES = [] } = {}) {
  const pending = UPDATES.filter((u) => !applied.includes(u.id));
  // modifiche a prodotti esistenti (es. giorni di disponibilità) non ancora salvate
  const sets = new Map();
  pending.flatMap((u) => u.set || []).forEach((s) => sets.set(s.id, { ...(sets.get(s.id) || {}), ...s.data }));
  if (sets.size) products = products.map((p) => (sets.has(p.id) ? { ...p, ...sets.get(p.id) } : p));
  const ids = new Set(products.map((p) => p.id));
  const names = new Set(products.map((p) => (p.name || "").trim().toLowerCase()));
  const extra = pending.flatMap((u) => u.add || [])
    .filter((p) => !ids.has(p.id) && !names.has(p.data.name.trim().toLowerCase()))
    .map((p) => ({ id: p.id, ...p.data }));
  return products.concat(extra);
}

export const fetchSeed = () => fetch("/seed.json").then((r) => r.json());

// Carica il menu: prima Firestore, se vuoto/irraggiungibile usa seed.json.
// settings/general contiene: notes, info (indirizzo, rating Google…), reviews.
export async function loadMenu() {
  const { collection, getDocs, doc, getDoc } = await import(`${SDK}/firebase-firestore.js`);
  const seedP = fetchSeed();
  try {
    const [cs, ps, st] = await Promise.all([
      getDocs(collection(db, "categories")),
      getDocs(collection(db, "products")),
      getDoc(doc(db, "settings", "general"))
    ]);
    if (!cs.empty) {
      const seed = await seedP;
      const s = st.exists() ? st.data() : {};
      return {
        source: "firestore",
        categories: cs.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        products: withPending(ps.docs.map((d) => ({ id: d.id, ...d.data() })), s.appliedUpdates || [], await import("./updates.js"))
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        notes: s.notes || [],
        info: { ...seed.info, ...(s.info || {}) },
        reviews: s.reviews || seed.reviews,
        allergens: seed.allergens
      };
    }
  } catch (e) {
    console.warn("Firestore non disponibile, uso seed.json", e);
  }
  return { source: "seed", ...(await seedP) };
}
