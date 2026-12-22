// app.js - Lógica principal de RompeHielos
import { firebaseConfig } from "./firebase-config.js?v=20261222183032";
import { DEFAULT_CATEGORIES } from "./questions-data.js?v=20261222183032";
import { classifyGroupQuestion, isChoiceQuestion, questionText, questionId, EXPERIENCE_OPTIONS, FORMAT_LABELS } from "./question-types.js?v=20261222183032";
import { NIVELES_TRABAJO, TEMAS_TRABAJO } from "./questions-trabajo.js?v=20261222183032";
import { NIVELES_18, TEMAS_18, INOCENTES, CARRETE, armarNoche, esDelicada } from "./questions-18.js?v=20261222183032";
import { IS_CHILE, tr, localize, localizeStaticDom, setRegion } from "./locale.js?v=20261222183032";
import { PERSONA_VARIANTS, CARTELES, PROFESIONES } from "./persona-data.js?v=20261222183032";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  disableNetwork,
  enableNetwork,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);
const auth = getAuth(firebaseApp);

// ==========================================
// 1. BANCO DE PREGUNTAS (oficial + cambios del admin en la nube)
// ==========================================
// El banco oficial vive en questions-data.js. Lo que el admin cambia desde la web se guarda en
// Firestore (configuracion/banco) como una lista de cambios: borradas, editadas y agregadas.
// Así, cuando se suman preguntas oficiales nuevas al código, igual aparecen para todos.
const ADMIN_EMAIL = "kurorox2@gmail.com";
const BANK_DOC = doc(db, "configuracion", "banco");
const EMPTY_PATCH = () => ({ deleted: [], edits: {}, added: {} });

let bankPatch = EMPTY_PATCH();
let categories = buildCategories(bankPatch);

["rompehielos_custom_categories_v2", "rompehielos_categories_v3"].forEach((oldKey) => {
  try { localStorage.removeItem(oldKey); } catch {}
});

function buildCategories(patch) {
  const deleted = new Set(patch.deleted || []);
  return DEFAULT_CATEGORIES.map((cat) => {
    const base = cat.preguntas
      .filter((q) => !deleted.has(questionId(cat.id, q)))
      .map((q) => patch.edits?.[questionId(cat.id, q)] || q);
    const added = (patch.added?.[cat.id] || []).filter((q) => !deleted.has(q.id));
    return {
      ...cat,
      titulo: localize(cat.titulo),
      descripcion: localize(cat.descripcion),
      badge: localize(cat.badge),
      preguntas: [...base, ...added],
    };
  });
}

function subscribeToBank() {
  onSnapshot(
    BANK_DOC,
    (snap) => {
      bankPatch = snap.exists() ? { ...EMPTY_PATCH(), ...snap.data() } : EMPTY_PATCH();
      categories = buildCategories(bankPatch);
      renderSoloCategories();
      if (isAdminUser()) renderAdminQuestionsList();
      if (activeViewId() === "view-setup") renderHostStep();
    },
    (err) => console.warn("No se pudo leer el banco de preguntas en la nube:", err)
  );
}

function getCategory(id) {
  return categories.find((c) => c.id === id) || DEFAULT_CATEGORIES.find((c) => c.id === id);
}

// ==========================================
// 2. UTILIDADES
// ==========================================
const $ = (id) => document.getElementById(id);
let toastTimer = null;

function showToast(msg, icon = "✨") {
  $("toast-msg").textContent = msg;
  $("toast-icon").textContent = icon;
  $("toast-notice").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast-notice").classList.remove("show"), 3000);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

function escapeAttr(str) {
  return String(str ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;");
}

function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Avatar inicial al azar, para que no todos partan iguales. Queda guardado por si recarga.
function randomAvatar() {
  const all = [...document.querySelectorAll(".avatar-opt")].map((o) => o.dataset.avatar);
  const avatar = all[Math.floor(Math.random() * all.length)] || "🦊";
  store("local", "rh_player_avatar", avatar);
  return avatar;
}

function randomId(len = 10) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function store(kind, key, value) {
  try { (kind === "local" ? localStorage : sessionStorage).setItem(key, value); } catch {}
}
function load(kind, key) {
  try { return (kind === "local" ? localStorage : sessionStorage).getItem(key); } catch { return null; }
}
function unstore(kind, key) {
  try { (kind === "local" ? localStorage : sessionStorage).removeItem(key); } catch {}
}

// Pinta solo si el contenido cambió. Firestore avisa por cada latido de cada celular, y volver a
// escribir lo mismo reiniciaba la animación de las barras y podía comerse un toque en pleno voto.
// Si los resultados ya se mostraron y llega un voto tardío, se actualizan sin animarse de nuevo.
const painted = new WeakMap();
function paint(el, html) {
  if (!el || painted.get(el) === html) return;
  if (painted.get(el)) el.classList.add("settled");
  painted.set(el, html);
  el.innerHTML = html;
}

function switchView(viewId) {
  document.querySelectorAll(".view-screen").forEach((el) => el.classList.toggle("active", el.id === viewId));
  document.body.classList.toggle("in-game", viewId === "view-game"); // sin enlaces del pie durante la partida
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Pregunta de confirmación propia: el confirm() del navegador no aparece en algunas apps
// (por ejemplo, al abrir el enlace dentro de Instagram) y ahí el botón parecía no hacer nada.
function askConfirm(text, yesLabel = "Sí") {
  return new Promise((resolve) => {
    const modal = $("modal-confirm");
    const finish = (answer) => {
      modal.classList.remove("active");
      $("btn-confirm-yes").onclick = $("btn-confirm-no").onclick = modal.onclick = modal.onkeydown = null;
      resolve(answer);
    };
    $("lbl-confirm-text").textContent = text;
    $("btn-confirm-yes").textContent = yesLabel;
    $("btn-confirm-yes").onclick = () => finish(true);
    $("btn-confirm-no").onclick = () => finish(false);
    modal.onclick = (e) => { if (e.target === modal) finish(false); };
    modal.onkeydown = (e) => { if (e.key === "Escape") finish(false); };
    modal.classList.add("active");
    $("btn-confirm-no").focus();
  });
}

function activeViewId() {
  return document.querySelector(".view-screen.active")?.id;
}

// ==========================================
// 3. MODO 1 CELULAR (2 personas en la mesa)
// ==========================================
const SOLO_CATEGORIES = ["citas_nivel1", "citas_nivel2", "citas_nivel3", "dilemas_absurdos"];

const solo = {
  categoryId: "citas_nivel1",
  subcategory: "all",
  deck: [],
  index: 0,
  tableMode: true,
};

function filterBySubcategory(questions, sub) {
  if (sub === "all") return questions;
  const filtered = questions.filter((q) => isChoiceQuestion(q) === (sub === "choice"));
  return filtered.length > 0 ? filtered : questions;
}

function setChipGroup(containerId, sub) {
  document.querySelectorAll(`#${containerId} .filter-chip`).forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.subcat === sub);
  });
}

function renderSoloCategories() {
  const grid = $("solo-categories-grid");
  grid.innerHTML = SOLO_CATEGORIES.map(getCategory)
    .filter(Boolean)
    .map((cat) => {
      const choiceCount = cat.preguntas.filter(isChoiceQuestion).length;
      return `
        <div class="category-card" data-catid="${cat.id}" data-deck="${cat.id}" role="button" tabindex="0">
          <div class="category-top">
            <span class="cat-emoji" aria-hidden="true">${cat.icono || "🧊"}</span>
            <span class="cat-badge">${escapeHtml(cat.badge || "Pack")}</span>
          </div>
          <h3>${escapeHtml(cat.titulo)}</h3>
          <p>${escapeHtml(cat.descripcion)}</p>
          <div class="cat-counts">
            <span class="count-chip choice">${choiceCount} A o B</span>
            <span class="count-chip open">${cat.preguntas.length - choiceCount} abiertas</span>
          </div>
          <div class="cat-meta">
            <span>${cat.preguntas.length} preguntas</span>
            <strong>Jugar →</strong>
          </div>
        </div>`;
    })
    .join("");
  grid.insertAdjacentHTML("afterbegin", `
        <div class="category-card" data-catid="pareja" data-deck="secretos_intimos" role="button" tabindex="0">
          <div class="category-top">
            <span class="cat-emoji" aria-hidden="true">💞</span>
            <span class="cat-badge">+18</span>
          </div>
          <h3>Secretos en pareja</h3>
          <p>Cada uno responde en secreto, se pasan el celular y se revela si coinciden.</p>
          <div class="cat-meta">
            <span>Niveles 1 a 5</span>
            <strong>Jugar →</strong>
          </div>
        </div>`);
  setChipGroup("solo-subcat-chips", solo.subcategory);
}

$("solo-categories-grid").addEventListener("click", (e) => {
  const card = e.target.closest(".category-card");
  if (!card) return;
  if (card.dataset.catid === "pareja") openPareja();
  else startSoloMode(card.dataset.catid);
});

$("solo-subcat-chips").addEventListener("click", (e) => {
  const chip = e.target.closest(".filter-chip");
  if (!chip) return;
  solo.subcategory = chip.dataset.subcat;
  setChipGroup("solo-subcat-chips", solo.subcategory);
});

// Nombres de quienes juegan en el mismo celular (quedan guardados para la próxima)
function soloNames() {
  return [$("input-solo-p1").value.trim() || "Jugador 1", $("input-solo-p2").value.trim() || "Jugador 2"];
}

try {
  const saved = JSON.parse(load("local", "rh_solo_names") || "[]");
  $("input-solo-p1").value = saved[0] || "";
  $("input-solo-p2").value = saved[1] || "";
} catch {}
["input-solo-p1", "input-solo-p2"].forEach((id) =>
  $(id).addEventListener("input", () => store("local", "rh_solo_names", JSON.stringify([$("input-solo-p1").value.trim(), $("input-solo-p2").value.trim()])))
);

function reshuffleSoloDeck() {
  const cat = getCategory(solo.categoryId);
  solo.deck = shuffleArray(filterBySubcategory(cat.preguntas, solo.subcategory));
  solo.index = 0;
  updateSoloCard();
}

function startSoloMode(categoryId) {
  solo.categoryId = categoryId;
  reshuffleSoloDeck();
  switchView("view-solo");
}

// El turno se deduce de la posición: pregunta par = Jugador 1, impar = Jugador 2
function updateSoloCard() {
  const cat = getCategory(solo.categoryId);
  const total = solo.deck.length;
  if (total === 0) {
    $("solo-question-text").textContent = "No hay preguntas en esta temática.";
    return;
  }
  solo.index = ((solo.index % total) + total) % total;
  const question = solo.deck[solo.index];
  const isP1 = solo.index % 2 === 0;

  const typeBadge = $("solo-subcat-badge");
  const choice = isChoiceQuestion(question);
  typeBadge.textContent = choice ? "A o B" : "Conversen";
  typeBadge.classList.toggle("is-choice", choice);

  const card = $("solo-question-card");
  card.dataset.deck = cat.id;
  card.classList.remove("shake");
  void card.offsetWidth;
  card.classList.add("shake");

  $("solo-rotating-arena").classList.toggle("rotate-180", solo.tableMode && !isP1);
  $("top-player-bar").classList.toggle("active-player", !isP1);
  $("bottom-player-bar").classList.toggle("active-player", isP1);
  const [p1, p2] = soloNames();
  $("lbl-p1-name").textContent = p1;
  $("lbl-p2-name").textContent = p2;
  $("lbl-top-player-instruction").textContent = isP1 ? `Escucha a ${p1}` : "Te toca preguntar";
  $("lbl-bottom-player-instruction").textContent = isP1 ? "Te toca preguntar" : `Escucha a ${p2}`;

  $("solo-cat-badge").textContent = `${cat.icono || ""} ${cat.titulo}`;
  $("solo-counter").textContent = `${solo.index + 1} / ${total}`;
  $("solo-question-text").textContent = questionText(question);
  $("lbl-table-mode-text").textContent = solo.tableMode ? "Girar carta: sí" : "Girar carta: no";
}

function soloStep(delta) {
  solo.index += delta;
  updateSoloCard();
}

$("solo-question-card").addEventListener("click", () => soloStep(1));
$("btn-solo-next").addEventListener("click", () => soloStep(1));
$("btn-solo-prev").addEventListener("click", () => soloStep(-1));
$("btn-solo-shuffle").addEventListener("click", () => {
  reshuffleSoloDeck();
  showToast("Preguntas barajadas", "🔀");
});
$("btn-toggle-table-mode").addEventListener("click", () => {
  solo.tableMode = !solo.tableMode;
  updateSoloCard();
  showToast(solo.tableMode ? "La tarjeta gira hacia quien pregunta" : "La tarjeta queda fija", "🔄");
});

// ---------- Secretos en pareja en un solo celular ----------
// Turnos: responde uno en secreto -> pantalla para pasar el celular -> responde el otro -> se revelan juntas.
// Quién parte se alterna en cada pregunta. Nada sale del celular.
const pareja = { levels: new Set([1, 2]), deck: [], index: 0, first: 0, stage: "answer", answers: [null, null] };

function parejaPool() {
  return (getCategory("secretos_intimos")?.preguntas || []).filter((q) => q.fmt !== "quien" && pareja.levels.has(q.lvl));
}

function renderParejaSetup() {
  const all = (getCategory("secretos_intimos")?.preguntas || []).filter((q) => q.fmt !== "quien");
  $("pareja-levels").innerHTML = NIVELES_18.filter((n) => !n.group).map((n) =>
    toggleRowHtml({ attr: "plvl", value: n.lvl, on: pareja.levels.has(n.lvl), icon: n.icon, title: n.title, desc: n.desc, count: all.filter((q) => q.lvl === n.lvl).length })
  ).join("");
  const count = parejaPool().length;
  $("btn-pareja-start").disabled = count === 0;
  $("btn-pareja-start").textContent = count ? `Empezar · ${count} preguntas` : "Marca al menos un nivel";
}

function openPareja() {
  $("pareja-setup").hidden = false;
  $("pareja-play").hidden = true;
  renderParejaSetup();
  switchView("view-pareja");
}

function parejaOptions(info) {
  if (info.type === "experience") return EXPERIENCE_OPTIONS.map((label, i) => ({ label, cls: `option exp-${i}` }));
  if (info.type === "yesno") return info.labels.map((label, i) => ({ label, cls: `big ${i === 0 ? "yes" : "no"}` }));
  if (info.type === "choice") return info.options.map((label, i) => ({ label, cls: info.options.length > 2 ? "option compact" : "option", letter: optionLetter(i) }));
  return [];
}

function renderPareja() {
  const names = soloNames();
  const q = pareja.deck[pareja.index];
  const info = classifyGroupQuestion(q, "secretos_intimos");
  const nivel = NIVELES_18.find((n) => n.lvl === q.lvl);
  const order = [pareja.first, 1 - pareja.first];
  $("pareja-status").textContent = `Pregunta ${pareja.index + 1}`;
  $("pareja-card").innerHTML = `
    <div class="question-hero ${nivel ? (nivel.cls ?? `lvl-${nivel.lvl}`) : ""}" data-deck="secretos_intimos">
      ${nivel ? `<span class="level-badge">${nivel.icon} ${nivel.title}</span>` : ""}
      <p class="question-hero-text">${escapeHtml(questionText(q))}</p>
    </div>`;

  const stage = $("pareja-stage");
  if (pareja.stage === "answer") {
    const who = pareja.answers[order[0]] === null ? order[0] : order[1];
    stage.innerHTML = `
      <p class="guess-prompt">${escapeHtml(names[who])}, responde en secreto 🤫</p>
      <div class="voting-options-grid">${parejaOptions(info)
        .map((o) => `<button type="button" class="vote-btn ${o.cls}" data-pans="${escapeAttr(o.label)}">${o.letter ? `<span class="opt-letter">${o.letter}</span> ` : ""}${escapeHtml(o.label)}</button>`)
        .join("")}</div>
      <div class="host-bar"><button type="button" class="btn btn-secondary btn-skip" data-pact="skip">Saltar pregunta</button></div>`;
  } else if (pareja.stage === "pass") {
    const next = order[1];
    stage.innerHTML = `
      <div class="pass-screen">
        <div class="waiting-icon">🙈</div>
        <p>${escapeHtml(names[order[0]])} ya respondió.</p>
        <p class="pass-who">Pásale el celular a <strong>${escapeHtml(names[next])}</strong></p>
        <button type="button" class="btn btn-primary btn-block" data-pact="ready">Soy ${escapeHtml(names[next])}, ver opciones</button>
      </div>`;
  } else {
    const same = pareja.answers[0] === pareja.answers[1];
    stage.innerHTML = `
      <div class="results-box">
        <div class="reveal-headline">${same ? "💯 ¡Coinciden!" : "🔀 Respondieron distinto"}</div>
        <div class="pair-answers">
          ${[0, 1].map((i) => `<div class="answer-card"><span class="eyebrow">${escapeHtml(names[i])}</span><p>${escapeHtml(pareja.answers[i])}</p></div>`).join("")}
        </div>
      </div>
      <div class="host-bar"><button type="button" class="btn btn-primary" data-pact="next">Siguiente pregunta</button></div>`;
  }
}

function parejaNext() {
  pareja.index = (pareja.index + 1) % pareja.deck.length;
  pareja.first = 1 - pareja.first;
  pareja.stage = "answer";
  pareja.answers = [null, null];
  renderPareja();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$("pareja-levels").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-plvl]");
  if (!btn) return;
  toggleInSet(pareja.levels, Number(btn.dataset.plvl));
  renderParejaSetup();
});

$("btn-pareja-start").addEventListener("click", () => {
  pareja.deck = shuffleArray(parejaPool());
  if (!pareja.deck.length) return;
  pareja.index = 0;
  pareja.first = 0;
  pareja.stage = "answer";
  pareja.answers = [null, null];
  $("pareja-setup").hidden = true;
  $("pareja-play").hidden = false;
  renderPareja();
});

$("pareja-stage").addEventListener("click", (e) => {
  const ans = e.target.closest("[data-pans]");
  if (ans) {
    const order = [pareja.first, 1 - pareja.first];
    const who = pareja.answers[order[0]] === null ? order[0] : order[1];
    pareja.answers[who] = ans.dataset.pans;
    pareja.stage = who === order[0] ? "pass" : "reveal";
    renderPareja();
    return;
  }
  const act = e.target.closest("[data-pact]")?.dataset.pact;
  if (act === "ready") { pareja.stage = "answer"; renderPareja(); }
  else if (act === "next" || act === "skip") parejaNext();
});

$("btn-back-pareja").addEventListener("click", () => {
  if ($("pareja-play").hidden || confirm("¿Salir del juego?")) openSoloCategories();
});

function openSoloCategories() {
  renderSoloCategories();
  switchView("view-solo-categories");
}

$("btn-back-solo").addEventListener("click", openSoloCategories);
$("btn-back-solo-categories").addEventListener("click", () => switchView("view-home"));

// ==========================================
// 4. SALAS MULTICELULAR
// ==========================================
// Estructura en Firestore:
//   salas/{code}                       estado compartido (dinámica, fase, ronda, pregunta actual)
//   salas/{code}/players/{playerId}    quién está conectado
//   salas/{code}/v_{gameId}_{round}    votos anónimos (el id del doc es un token aleatorio)
//   salas/{code}/s_{gameId}            confesiones o "2 mentiras y 1 verdad" escritas
//   salas/{code}/d_{gameId}_{round}    respuestas de "Respuestas en sincronía"
//   salas/{code}/muro                  mensajes del muro anónimo
// Solo el anfitrión avanza fases y rondas; todos los celulares reaccionan al snapshot.

const HEARTBEAT_MS = 20000;
const STALE_MS = 90000;
const AWAY_MS = 15 * 60 * 1000; // hasta aquí se muestra como ausente; después desaparece de la lista

const ROOM_DYNAMICS = [
  { key: "noche18", mode: "preguntas", category: "secretos_intimos", noche: true, icon: "💣", title: "Noche +18", desc: "Parte inocente y, sin aviso, cae una bomba. Voto secreto, cero filtro.", gender: true },
  { key: "quien_es_mas_probable", mode: "preguntas", category: "quien_es_mas_probable", icon: "👉", title: "¿Quién es más probable?", desc: "Cada uno vota por alguien del grupo y se revela el ranking." },
  { key: "secretos_intimos", mode: "preguntas", category: "secretos_intimos", icon: "🔥", title: "Secretos íntimos (+18)", desc: "Por niveles y temas: lo has hecho, te gustaría o no. Todo en secreto.", gender: true },
  { key: "dilemas_absurdos", retired: true, mode: "preguntas", category: "dilemas_absurdos", icon: "🤯", title: "Dilemas absurdos", desc: "Votan A o B, Sí o No, o a alguien le toca responder.", gender: true },
  { key: "amigos_fiesta", retired: true, mode: "preguntas", category: "amigos_fiesta", icon: "🍻", title: "Amigos y carrete", desc: "Anécdotas, votaciones y confesiones para el grupo.", gender: true },
  { key: "empresas_trabajo", retired: true, mode: "preguntas", category: "empresas_trabajo", icon: "💼", title: "Trabajo en equipo", desc: "Por niveles: quién es el favorito del jefe, quién alarga las reuniones y más.", gender: true },
  { key: "reunion_hombres", retired: true, mode: "preguntas", category: "reunion_hombres", icon: "🍺", title: "Junta de hombres", desc: "Solo para hombres: qué miran primero, quién es el más mandado y más.", audience: "hombre" },
  { key: "reunion_mujeres", retired: true, mode: "preguntas", category: "reunion_mujeres", icon: "🥂", title: "Junta de mujeres", desc: "Solo para mujeres: qué miran primero, quién stalkea mejor y más.", audience: "mujer" },
  { key: "persona", mode: "persona", icon: "🎁", title: "Para cada persona", desc: "Carteles, profesiones, regalos y agradecimientos para cada uno, en anónimo." },
  { key: "confesiones", mode: "confesiones", icon: "🕵️", title: "Confesiones anónimas", desc: "Cada uno escribe una confesión y el grupo adivina de quién es.", author: true },
  { key: "tres", mode: "tres", icon: "🎭", title: "2 mentiras y 1 verdad", desc: "Cada uno escribe 3 afirmaciones y el resto adivina la real." },
  { key: "secretos_pareja", mode: "duo", category: "secretos_intimos", icon: "💞", title: "Secretos en pareja (+18)", desc: "Para 2 personas: responden en secreto y se revela a la vez qué eligió cada uno.", pair: true },
  { key: "duo", retired: true, mode: "duo", icon: "⚡", title: "Respuestas en sincronía", desc: "Todos responden la misma pregunta en secreto y se revelan juntas." },
  { key: "muro", mode: "muro", icon: "🧱", title: "Muro anónimo", desc: "Mensajes sin nombre que aparecen en vivo en todos los celulares." },
];

// "retired": el grupo los encontró aburridos. No se ofrecen, pero siguen aquí por si vuelven.

// Títulos y descripciones de los juegos en el idioma de la región
ROOM_DYNAMICS.forEach((d) => {
  d.title = localize(d.title);
  d.desc = localize(d.desc);
});

function getDynamic(key) {
  return ROOM_DYNAMICS.find((d) => d.key === key) || ROOM_DYNAMICS[0];
}

// El id del jugador es por dispositivo: si abre el enlace en otra pestaña sigue siendo la misma persona.
// (Si la pestaña ya tenía un id propio se respeta, para no duplicarse al actualizar la web.)
const profile = {
  playerId: load("session", "rh_player_id") || load("local", "rh_player_id") || "p_" + randomId(10),
  name: load("local", "rh_player_name") || "",
  avatar: load("local", "rh_player_avatar") || randomAvatar(),
  gender: load("local", "rh_player_gender") || "hombre",
};
store("session", "rh_player_id", profile.playerId);
if (!load("local", "rh_player_id")) store("local", "rh_player_id", profile.playerId);

let roomWatcher = null;       // sala en la que juega este celular
let heartbeatTimer = null;
let selectedDynamicKey = "noche18";
let lastPanelKey = null;

// Un jugador está conectado si su última señal es reciente comparada con la más reciente de la sala.
// Todas las señales usan la hora del servidor, así no importa si el reloj de algún celular está desfasado.
function activePlayers(players) {
  const newest = Math.max(0, ...players.map((p) => p.lastSeen || 0));
  return players.filter((p) => p.id === profile.playerId || !p.lastSeen || newest - p.lastSeen < STALE_MS);
}

// Con la pantalla bloqueada o en otra app: no se lo espera para votar, pero se sigue viendo en la lista
function awayPlayers(players) {
  const newest = Math.max(0, ...players.map((p) => p.lastSeen || 0));
  const active = new Set(activePlayers(players).map((p) => p.id));
  return players.filter((p) => !active.has(p.id) && newest - p.lastSeen < AWAY_MS);
}

function awayChipsHtml(players, canKick = isHost()) {
  return awayPlayers(players)
    .map((p) => {
      const kick = canKick ? `data-kick="${escapeAttr(p.id)}" data-kick-name="${escapeAttr(p.name)}" role="button"` : "";
      return `<span class="status-chip is-away ${kick ? "kickable" : ""}" ${kick}>💤 ${escapeHtml(p.name)} (ausente)</span>`;
    })
    .join("");
}

function toMillis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  return typeof value.toMillis === "function" ? value.toMillis() : 0;
}

function isHost() {
  return !!roomWatcher?.room && roomWatcher.room.hostId === profile.playerId;
}

function roomRef(code) {
  return doc(db, "salas", code);
}

function friendlyError(err) {
  if (err?.code === "permission-denied") return "Firebase rechazó el acceso a la sala";
  if (err?.code === "unavailable") return "Sin conexión a internet";
  return err?.message || "Error desconocido";
}

// ---------- Observador de una sala (lo usan los jugadores y el Modo TV) ----------
function createRoomWatcher(code, onUpdate, onMissing) {
  const w = {
    code, room: null, players: [], votes: [], subs: [], answers: [], muro: [], gifts: [],
    roundKey: null, gameKey: null, unsubs: [], roundUnsubs: [], gameUnsubs: [],
  };

  const listen = (colName, field, target) => {
    const unsub = onSnapshot(
      collection(db, "salas", code, colName),
      (snap) => {
        w[field] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        onUpdate(w);
      },
      (err) => console.warn(`Error escuchando ${colName}:`, err)
    );
    target.push(unsub);
  };

  const syncGameSubs = () => {
    const r = w.room;
    const playing = r.state === "playing";
    const gameKey = playing ? `${r.mode}|${r.gameId}` : null;
    const roundKey = playing ? `${gameKey}|${r.round}` : null;

    if (gameKey !== w.gameKey) {
      w.gameUnsubs.forEach((u) => u());
      w.gameUnsubs = [];
      w.subs = [];
      w.muro = [];
      w.gifts = [];
      w.gameKey = gameKey;
      if (playing && (r.mode === "confesiones" || r.mode === "tres")) listen(`s_${r.gameId}`, "subs", w.gameUnsubs);
      if (playing && r.mode === "persona") listen(`a_${r.gameId}`, "gifts", w.gameUnsubs);
      if (playing && r.mode === "muro") {
        w.gameUnsubs.push(
          onSnapshot(query(collection(db, "salas", code, "muro"), orderBy("createdAt", "desc"), limit(80)), (snap) => {
            w.muro = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            onUpdate(w);
          })
        );
      }
    }

    if (roundKey !== w.roundKey) {
      w.roundUnsubs.forEach((u) => u());
      w.roundUnsubs = [];
      w.votes = [];
      w.answers = [];
      w.roundKey = roundKey;
      if (playing && ["preguntas", "confesiones", "tres"].includes(r.mode)) listen(`v_${r.gameId}_${r.round}`, "votes", w.roundUnsubs);
      if (playing && r.mode === "duo") listen(`d_${r.gameId}_${r.round}`, "answers", w.roundUnsubs);
    }
  };

  w.unsubs.push(
    onSnapshot(
      roomRef(code),
      (snap) => {
        if (!snap.exists()) {
          onMissing?.(w);
          return;
        }
        w.room = snap.data();
        syncGameSubs();
        onUpdate(w);
      },
      (err) => showToast(friendlyError(err), "⚠️")
    )
  );
  w.unsubs.push(
    onSnapshot(collection(db, "salas", code, "players"), (snap) => {
      w.players = snap.docs
        .map((d) => {
          const data = d.data({ serverTimestamps: "previous" });
          return { id: d.id, ...data, lastSeen: toMillis(data.lastSeen), joinedAt: toMillis(data.joinedAt) };
        })
        .sort((a, b) => (a.joinedAt || Infinity) - (b.joinedAt || Infinity) || 0);
      onUpdate(w);
    }, (err) => console.warn("Error escuchando jugadores:", err))
  );

  w.stop = () => [...w.unsubs, ...w.roundUnsubs, ...w.gameUnsubs].forEach((u) => u());
  return w;
}

// ---------- Perfil: avatar y género ----------
function setupProfilePickers() {
  $("input-player-name").value = profile.name;

  // La selección se marca con clase (visual) y aria-pressed (lectores de pantalla)
  const markPicked = (list, picked) => list.forEach((o) => {
    o.classList.toggle("selected", o === picked);
    o.setAttribute("aria-pressed", String(o === picked));
  });

  const avatars = document.querySelectorAll(".avatar-opt");
  avatars.forEach((opt) => {
    if (opt.dataset.avatar === profile.avatar) markPicked(avatars, opt);
    opt.addEventListener("click", () => {
      markPicked(avatars, opt);
      profile.avatar = opt.dataset.avatar;
      store("local", "rh_player_avatar", profile.avatar);
    });
  });

  const genders = document.querySelectorAll("#gender-picker .segmented-opt");
  genders.forEach((opt) => {
    if (opt.dataset.gender === profile.gender) markPicked(genders, opt);
    opt.addEventListener("click", () => {
      markPicked(genders, opt);
      profile.gender = opt.dataset.gender;
      store("local", "rh_player_gender", profile.gender);
    });
  });
}

function readPlayerName() {
  const input = $("input-player-name");
  const name = input.value.trim();
  if (!name) {
    showToast("Escribe tu nombre primero", "✍️");
    input.focus();
    return null;
  }
  profile.name = name;
  store("local", "rh_player_name", name);
  return name;
}

function generateRoomCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += letters.charAt(Math.floor(Math.random() * letters.length));
  return code;
}

// merge: al recargar la página se conservan "listo" y "ya votó", y el orden de llegada
async function writePlayerDoc(code) {
  const ref = doc(db, "salas", code, "players", profile.playerId);
  const existing = await getDoc(ref);
  await setDoc(
    ref,
    {
      name: profile.name,
      avatar: profile.avatar,
      gender: profile.gender,
      lastSeen: serverTimestamp(),
      ...(existing.exists() ? {} : { joinedAt: serverTimestamp() }),
    },
    { merge: true }
  );
  await removeGhostsWithMyName(code);
}

// Si esta misma persona quedó registrada antes con otro id (otro navegador o pestaña), se borra ese "fantasma"
async function removeGhostsWithMyName(code) {
  try {
    const snap = await getDocs(collection(db, "salas", code, "players"));
    const players = snap.docs.map((d) => {
      const data = d.data({ serverTimestamps: "previous" });
      return { id: d.id, name: data.name, lastSeen: toMillis(data.lastSeen) };
    });
    const activeIds = new Set(activePlayers(players).map((p) => p.id));
    const myName = profile.name.trim().toLowerCase();
    await Promise.all(
      players
        .filter((p) => p.id !== profile.playerId && (p.name || "").trim().toLowerCase() === myName && !activeIds.has(p.id))
        .map((p) => deleteDoc(doc(db, "salas", code, "players", p.id)))
    );
  } catch (err) {
    console.warn("No se pudieron limpiar jugadores duplicados:", err);
  }
}

// ---------- Limpieza: no guardar nada más de lo necesario ----------
// Votos y respuestas se borran apenas se pasa a la siguiente pregunta; confesiones, afirmaciones,
// regalos y el muro, al terminar o reiniciar la dinámica. Al cerrarse la sala se borra todo.
async function deleteCollection(code, name) {
  const snap = await getDocs(collection(db, "salas", code, name));
  await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
}

function roundCollections(gameId, round) {
  return [`v_${gameId}_${round}`, `d_${gameId}_${round}`];
}

async function deleteGameData(code, { gameId, round = 0, mode }) {
  if (!gameId) return;
  const names = [`s_${gameId}`, `a_${gameId}`];
  for (let r = 0; r <= round; r++) names.push(...roundCollections(gameId, r));
  if (mode === "muro") names.push("muro");
  await Promise.all(names.map((n) => deleteCollection(code, n).catch((err) => console.warn("Limpieza:", n, err))));
}

// La sala queda como un cascarón vacío: las reglas no permiten borrar el documento, pero sí vaciarlo
async function closeRoom(code, room) {
  await deleteGameData(code, { gameId: room.gameId, round: room.round || 0, mode: room.mode });
  await deleteCollection(code, "muro").catch(() => {});
  await deleteCollection(code, "players");
  await setDoc(roomRef(code), { code, state: "expired", closedAt: serverTimestamp() });
}

// El anfitrión limpia lo que ya no se necesita cuando la partida avanza o termina
function cleanupAfterTransition(w) {
  const r = w.room;
  const prev = w.lastGame;
  const playing = r.state === "playing";
  w.lastGame = playing ? { gameId: r.gameId, round: r.round || 0, mode: r.mode } : null;
  if (!prev || !isHost()) return;
  if (!playing || r.gameId !== prev.gameId) {
    deleteGameData(w.code, prev);
  } else if ((r.round || 0) > prev.round) {
    for (let round = prev.round; round < r.round; round++) {
      roundCollections(prev.gameId, round).forEach((n) => deleteCollection(w.code, n).catch(() => {}));
    }
  }
}

// ---------- Salas inactivas ----------
// Una sala muere tras 24 horas sin nadie conectado. La última actividad es el latido más reciente
// de sus jugadores (o la creación, si ya no queda nadie). Las reglas no permiten borrar salas,
// así que se vacían (jugadores, votos, textos) y quedan marcadas como "expired".
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;

async function roomLastActivity(code, room) {
  const snap = await getDocs(collection(db, "salas", code, "players"));
  const seen = snap.docs.map((d) => toMillis(d.data({ serverTimestamps: "estimate" }).lastSeen));
  return { last: Math.max(0, toMillis(room.createdAt), ...seen) };
}

async function checkRoomAlive(code, room) {
  if (room.state === "expired") return false;
  const { last } = await roomLastActivity(code, room);
  if (Date.now() - last <= ROOM_TTL_MS) return true;
  try {
    await closeRoom(code, room);
  } catch (err) {
    console.warn("No se pudo cerrar la sala inactiva:", err);
  }
  return false;
}

// ---------- Crear, unirse, salir ----------
$("btn-create-room").addEventListener("click", async () => {
  if (!readPlayerName()) return;
  const btn = $("btn-create-room");
  btn.disabled = true;
  try {
    let code = generateRoomCode();
    for (let i = 0; i < 3 && (await getDoc(roomRef(code))).exists(); i++) code = generateRoomCode();
    await setDoc(roomRef(code), {
      code,
      hostId: profile.playerId,
      ownerId: profile.playerId,
      state: "lobby",
      lobbyId: randomId(6),
      createdAt: serverTimestamp(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    await writePlayerDoc(code);
    enterRoom(code);
    showToast(`Sala ${code} creada`, "🎉");
  } catch (err) {
    console.error(err);
    showToast("No se pudo crear la sala: " + friendlyError(err), "❌");
  } finally {
    btn.disabled = false;
  }
});

$("btn-toggle-join-mode").addEventListener("click", () => {
  const container = $("join-code-container");
  container.hidden = !container.hidden;
  if (!container.hidden) $("input-room-code").focus();
});

// ¿Alguien conectado (que no soy yo) ya usa este nombre en la sala?
async function nameTakenInRoom(code, name) {
  const clean = (name || "").trim().toLowerCase();
  if (!clean) return false;
  const snap = await getDocs(collection(db, "salas", code, "players"));
  const players = snap.docs.map((d) => {
    const data = d.data({ serverTimestamps: "previous" });
    return { id: d.id, name: data.name || "", lastSeen: toMillis(data.lastSeen) };
  });
  return activePlayers(players).some((p) => p.id !== profile.playerId && p.name.trim().toLowerCase() === clean);
}

async function joinRoom(rawCode, { silent = false } = {}) {
  const code = (rawCode || "").trim().toUpperCase();
  if (code.length < 4) {
    if (!silent) showToast("Ese código no es válido", "⚠️");
    return false;
  }
  try {
    const snap = await getDoc(roomRef(code));
    if (!snap.exists()) {
      if (!silent) showToast(`La sala ${code} no existe o ya se cerró`, "❌");
      return false;
    }
    if (!(await checkRoomAlive(code, snap.data()))) {
      showToast(`La sala ${code} se cerró por estar más de 24 horas sin actividad`, "⌛");
      return false;
    }
    if (wasBanned(snap.data())) {
      showToast(`El anfitrión te baneó de la sala ${code}: no puedes volver a entrar`, "⛔");
      return false;
    }
    if (!silent && (await nameTakenInRoom(code, profile.name))) {
      showToast(`Ya hay alguien llamado "${profile.name}" en la sala. Usa otro nombre o agrega una inicial.`, "✋");
      $("input-player-name").focus();
      return false;
    }
    await writePlayerDoc(code);
    enterRoom(code, { silent });
    if (!silent) showToast(`Entraste a la sala ${code}`, "🚀");
    return true;
  } catch (err) {
    console.error(err);
    if (!silent) showToast("No se pudo entrar: " + friendlyError(err), "❌");
    return false;
  }
}

$("btn-submit-join").addEventListener("click", async () => {
  if (!readPlayerName()) return;
  const btn = $("btn-submit-join");
  btn.disabled = true;
  await joinRoom($("input-room-code").value);
  btn.disabled = false;
});

$("input-room-code").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("btn-submit-join").click();
});

// silent = volver solo a la sala guardada al abrir la web; si la persona ya se fue a otra
// pantalla (por ejemplo, a jugar en 1 celular), no se la saca de ahí.
function enterRoom(code, { silent = false } = {}) {
  roomWatcher?.stop();
  lastPanelKey = null;
  store("local", "rh_room", code);
  history.replaceState(null, "", window.location.pathname);

  $("lobby-join-create-box").hidden = true;
  $("lobby-active-room-box").hidden = false;
  $("invited-room-banner").hidden = true;
  $("lbl-room-code").textContent = code;
  $("lbl-game-room-code").textContent = code;

  roomWatcher = createRoomWatcher(code, onRoomUpdate, () => {
    showToast("La sala se cerró", "👋");
    resetRoomUi();
  });

  clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
  setTimeout(maybeClaimHost, 3000);
  const busyElsewhere = silent && !["view-home", "view-lobby"].includes(activeViewId());
  if (busyElsewhere) showToast(`Sigues en la sala ${code}. Vuelve cuando quieras desde "Jugar en grupo"`, "👥");
  else if (activeViewId() !== "view-tv") switchView("view-lobby");
}

function heartbeat() {
  if (!roomWatcher) return;
  updateDoc(doc(db, "salas", roomWatcher.code, "players", profile.playerId), { lastSeen: serverTimestamp() }).catch(() => {});
  maybeClaimHost();
}

// iPhone corta la conexión al bloquear la pantalla y a veces no se entera al volver: se veía una
// lista vieja de jugadores. Si estuvo oculto un rato, se fuerza una conexión nueva.
const RECONNECT_AFTER_MS = 10000;
let hiddenSince = 0;
let reconnecting = false;

async function comeBack() {
  const away = hiddenSince ? Date.now() - hiddenSince : 0;
  hiddenSince = 0;
  if (!roomWatcher) return;
  if (away > RECONNECT_AFTER_MS && !reconnecting) {
    reconnecting = true;
    try {
      await disableNetwork(db);
    } catch {}
    try {
      await enableNetwork(db);
    } catch {}
    reconnecting = false;
  }
  heartbeat();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") comeBack();
  else hiddenSince = Date.now();
});
window.addEventListener("pageshow", (e) => { if (e.persisted) { hiddenSince = hiddenSince || 1; comeBack(); } });
window.addEventListener("online", heartbeat);
window.addEventListener("focus", heartbeat);

// El dueño de la sala (quien la creó) recupera el anfitrión apenas vuelve.
// Si el anfitrión se desconectó, el jugador más antiguo que siga conectado toma el control mientras tanto.
// Se revisa en cada cambio de la sala; hostClaimPending evita mandar la misma orden varias veces.
let hostClaimPending = false;

function maybeClaimHost() {
  const w = roomWatcher;
  if (!w?.room || hostClaimPending) return;
  const room = w.room;
  const active = activePlayers(w.players);
  const meActive = active.some((p) => p.id === profile.playerId);
  if (!meActive) return;

  let fields = null;
  let message = "";
  if (isHost()) {
    // Salas creadas antes de existir el dueño: el anfitrión actual pasa a serlo
    if (!room.ownerId) fields = { ownerId: profile.playerId };
  } else if (room.ownerId === profile.playerId) {
    fields = { hostId: profile.playerId };
    message = "Volviste a ser el anfitrión";
  } else {
    const hostActive = active.some((p) => p.id === room.hostId);
    if (!hostActive && active[0]?.id === profile.playerId) {
      fields = { hostId: profile.playerId };
      message = "El anfitrión se desconectó: ahora tú diriges la sala hasta que vuelva";
    }
  }
  if (!fields) return;

  hostClaimPending = true;
  updateDoc(roomRef(w.code), fields)
    .then(() => message && showToast(message, "👑"))
    .catch(() => {})
    .finally(() => { hostClaimPending = false; });
}

// ---------- Expulsar o banear (solo el anfitrión) ----------
// Expulsar: se borra al jugador de la sala; puede volver a entrar con el código o el enlace.
// Banear: además queda en la lista de baneados y no puede volver a entrar a esta sala.
let playerActionTarget = null;

function openPlayerActions(playerId, name) {
  if (!isHost() || playerId === profile.playerId) return;
  playerActionTarget = { playerId, name };
  $("lbl-player-action-name").textContent = name;
  $("modal-player-actions").classList.add("active");
}

function closePlayerActions() {
  playerActionTarget = null;
  $("modal-player-actions").classList.remove("active");
}

async function removePlayer({ ban }) {
  const w = roomWatcher;
  const target = playerActionTarget;
  closePlayerActions();
  kickMode = false;
  if (!w || !target || !isHost()) return;
  try {
    const fields = {};
    if (ban) fields.banned = [...new Set([...(w.room.banned || []), target.playerId])];
    if (w.room.ownerId === target.playerId) fields.ownerId = profile.playerId;
    if (Object.keys(fields).length) await updateDoc(roomRef(w.code), fields);
    await deleteDoc(doc(db, "salas", w.code, "players", target.playerId));
    showToast(ban ? `${target.name} fue baneado/a de la sala` : `${target.name} fue expulsado/a (puede volver a entrar)`, ban ? "⛔" : "🚪");
  } catch (err) {
    showToast("No se pudo sacar al jugador: " + friendlyError(err), "❌");
  }
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-kick-mode]")) {
    kickMode = !kickMode;
    if (roomWatcher) renderGame(roomWatcher);
    return;
  }
  const chip = e.target.closest("[data-kick]");
  if (chip) openPlayerActions(chip.dataset.kick, chip.dataset.kickName);
});
$("btn-kick-player").addEventListener("click", () => removePlayer({ ban: false }));
$("btn-ban-player").addEventListener("click", () => removePlayer({ ban: true }));
$("btn-cancel-player-action").addEventListener("click", closePlayerActions);

// "kicked" era la lista de la versión anterior, donde expulsar era permanente
function wasBanned(room) {
  return [...(room?.banned || []), ...(room?.kicked || [])].includes(profile.playerId);
}

let leavingRoom = false;

async function leaveRoom() {
  const w = roomWatcher;
  if (!w) return;
  leavingRoom = true;
  const code = w.code;
  const others = activePlayers(w.players).filter((p) => p.id !== profile.playerId);
  try {
    await leaveRoomByCode(code, others);
  } catch (err) {
    console.warn("Error al salir de la sala:", err);
  }
  resetRoomUi();
  leavingRoom = false;
  showToast("Saliste de la sala", "👋");
}

// Sale de una sala: si este celular era anfitrión o dueño, se la deja al siguiente jugador conectado
async function leaveRoomByCode(code, others = null) {
  const roomSnap = await getDoc(roomRef(code));
  if (roomSnap.exists()) {
    const room = roomSnap.data();
    if (!others) {
      const snap = await getDocs(collection(db, "salas", code, "players"));
      const players = snap.docs.map((d) => {
        const data = d.data({ serverTimestamps: "previous" });
        return { id: d.id, lastSeen: toMillis(data.lastSeen), joinedAt: toMillis(data.joinedAt) };
      }).sort((a, b) => a.joinedAt - b.joinedAt);
      others = activePlayers(players).filter((p) => p.id !== profile.playerId);
    }
    // Si no queda nadie más en la sala (ni siquiera con el celular bloqueado), se cierra y se borra todo
    const remaining = await getDocs(collection(db, "salas", code, "players"));
    if (remaining.docs.every((d) => d.id === profile.playerId)) {
      await closeRoom(code, room);
      if (load("local", "rh_room") === code) unstore("local", "rh_room");
      return;
    }
    const next = others[0]?.id;
    const fields = {};
    if (room.hostId === profile.playerId && next) fields.hostId = next;
    if (room.ownerId === profile.playerId && next) fields.ownerId = next;
    if (Object.keys(fields).length) await updateDoc(roomRef(code), fields);
  }
  await deleteDoc(doc(db, "salas", code, "players", profile.playerId));
  if (load("local", "rh_room") === code) unstore("local", "rh_room");
  // Si otra persona salió al mismo tiempo, puede que nadie haya visto la sala vacía: se revisa de nuevo
  const after = await getDocs(collection(db, "salas", code, "players")).catch(() => null);
  if (after && after.empty) {
    const fresh = await getDoc(roomRef(code)).catch(() => null);
    if (fresh?.exists() && fresh.data().state !== "expired") await closeRoom(code, fresh.data()).catch(() => {});
  }
}

function resetRoomUi() {
  roomWatcher?.stop();
  roomWatcher = null;
  clearInterval(heartbeatTimer);
  unstore("local", "rh_room");
  $("lobby-main-actions").hidden = false;
  $("lobby-join-create-box").hidden = false;
  $("lobby-active-room-box").hidden = true;
  if (activeViewId() === "view-game") switchView("view-lobby");
}

$("btn-leave-room").addEventListener("click", () => {
  askConfirm("¿Salir de la sala?", "Salir").then((yes) => yes && leaveRoom());
});

// ---------- Compartir ----------
function roomShareUrl(code) {
  return `${window.location.origin}${window.location.pathname}?room=${code}`;
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMsg, "📋");
  } catch {
    showToast(text, "🔗");
  }
}

$("btn-copy-room-code").addEventListener("click", () => {
  if (roomWatcher) copyText(roomShareUrl(roomWatcher.code), "Enlace de la sala copiado");
});

// Durante el juego el código sigue a la vista, para sumar a quien llegue después.
// En el celular abre el menú de compartir; si no existe, copia el enlace.
$("btn-game-invite").addEventListener("click", async () => {
  if (!roomWatcher) return;
  const url = roomShareUrl(roomWatcher.code);
  if (navigator.share) {
    try {
      await navigator.share({ title: "RompeHielos", text: `Únete a mi sala de RompeHielos. Código ${roomWatcher.code}`, url });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  copyText(url, `Enlace de la sala ${roomWatcher.code} copiado`);
});

$("btn-share-whatsapp").addEventListener("click", () => {
  if (!roomWatcher) return;
  const text = `🧊 ¡Únete a mi sala de RompeHielos! Código ${roomWatcher.code}: ${roomShareUrl(roomWatcher.code)}`;
  window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, "_blank");
});

$("btn-lobby-tv-shortcut").addEventListener("click", () => {
  if (roomWatcher) openTv(roomWatcher.code);
});

// ---------- Sala de espera ----------
// Cada vuelta a la sala de espera tiene un id nuevo; un jugador está listo si marcó ese id.
// "Listo" es solo un aviso para el anfitrión: puede empezar apenas haya 2 personas.
// El anfitrión también marca listo: sin eso no puede empezar. A los demás puede no esperarlos.
function lobbyKey(room) {
  return room?.lobbyId || "inicio";
}

function isReady(player, room) {
  return player.readyFor === lobbyKey(room);
}

function playerChipsHtml(players, hostId, room = null) {
  const canKick = isHost();
  return players
    .map((p) => {
      const readyMark = room ? (isReady(p, room) ? " ✅" : " ⏳") : "";
      const kickable = canKick && p.id !== profile.playerId;
      return `<div class="player-chip ${p.id === hostId ? "is-host" : ""} ${kickable ? "kickable" : ""}" ${kickable ? `data-kick="${escapeAttr(p.id)}" data-kick-name="${escapeAttr(p.name)}" role="button" title="Tocar para expulsar"` : ""}>
        <span>${p.avatar || "👤"}</span><span>${escapeHtml(p.name)}</span>${p.id === hostId ? " 👑" : ""}${readyMark}
      </div>`;
    })
    .join("");
}

function lobbyReadiness(w) {
  const active = activePlayers(w.players);
  const readyCount = active.filter((p) => isReady(p, w.room)).length;
  const hostReady = active.some((p) => p.id === w.room.hostId && isReady(p, w.room));
  return { active, readyCount, hostReady, canStart: active.length >= 2, allReady: active.length >= 2 && readyCount === active.length };
}

function genderCounts(players) {
  const counts = { hombre: 0, mujer: 0, otro: 0 };
  players.forEach((p) => { counts[p.gender in counts ? p.gender : "otro"]++; });
  return counts;
}

// Géneros cuyo desglose se puede mostrar sin delatar a nadie (3 o más personas)
const MIN_GENDER_GROUP = 3;
const GENDER_GROUPS = [
  { key: "hombre", singular: "hombre", plural: "hombres", label: "👨 Hombres", color: "var(--cyan)" },
  { key: "mujer", singular: "mujer", plural: "mujeres", label: "👩 Mujeres", color: "var(--pink)" },
  { key: "otro", singular: "otro", plural: "otros", label: "🌈 Otros", color: "var(--purple)" },
];

function genderPreviewText(players) {
  const counts = genderCounts(players);
  const shown = GENDER_GROUPS.filter((g) => counts[g.key] >= MIN_GENDER_GROUP).map((g) => g.plural);
  const summary = GENDER_GROUPS.filter((g) => counts[g.key] > 0).map((g) => `${counts[g.key]} ${counts[g.key] === 1 ? g.singular : g.plural}`).join(", ");
  if (shown.length === 0) return `Hay ${summary || "0 jugadores"}: ningún género llega a 3 personas, así que solo se verá el total.`;
  return `Hay ${summary}: se mostrará el desglose de ${shown.join(" y ")}. Los grupos con menos de 3 se ocultan para no delatar a nadie.`;
}

// Tipos de pregunta que el anfitrión puede activar o desactivar en el paso 2
const QUESTION_TYPES = [
  { type: "choice", icon: "🅰️", title: "Elegir una opción", desc: "¿Preferirías A o B? y preguntas con alternativas" },
  { type: "yesno", icon: "🙋", title: "Sí o No", desc: "Cada uno vota en secreto" },
  { type: "suspect", icon: "👉", title: "Votar por alguien", desc: "¿Quién del grupo...?" },
  { type: "open", icon: "🎤", title: "Responder en voz alta", desc: "Una ruleta elige quién responde y el resto vota su respuesta", duoTitle: "Respuesta escrita", duoDesc: "Cada uno escribe lo que quiera" },
];

// Lo que más engancha es votar en secreto: las preguntas de responder en voz alta quedan
// apagadas por defecto (en "Respuestas en sincronía" son respuestas escritas y se mantienen).
// Si un juego se quedara sin preguntas votables, se activan solas.
function defaultQuestionTypes(dyn) {
  const all = QUESTION_TYPES.map((t) => t.type);
  if (dyn?.mode === "duo") return new Set(all);
  const voting = new Set(all.filter((t) => t !== "open"));
  const pool = dyn ? dynamicPool(dyn) : null;
  if (pool && !pool.questions.some((q) => voting.has(classifyGroupQuestion(q, pool.category).type))) return new Set(all);
  return voting;
}

let hostStep = 1;
const setup = {
  types: defaultQuestionTypes(),
  levels: new Set([1, 2]),
  temas: new Set(TEMAS_18.map((t) => t.tema)),
  variant: PERSONA_VARIANTS[0].key,
  revealGender: true,
  revealAuthor: false,
  cuidado: false, // "Hay parejas o colegas": saca las preguntas delicadas del +18
};

// Mazos que se juegan por niveles y temas (en vez de por tipo de pregunta)
const LEVELED_DECKS = {
  secretos_intimos: { niveles: NIVELES_18, temas: TEMAS_18, defaultLevels: [1, 2], colorByLevel: true },
  empresas_trabajo: { niveles: NIVELES_TRABAJO, temas: TEMAS_TRABAJO, defaultLevels: [1, 2, 3], colorByLevel: false },
};

function leveledDeck(categoryId) {
  return LEVELED_DECKS[categoryId] || null;
}

function isSpicy(dyn) {
  return !!leveledDeck(dyn.category);
}

function temasFor(dyn) {
  return leveledDeck(dyn.category)?.temas || [];
}

// Niveles que se pueden elegir: en pareja no tiene sentido "¿quién de la sala?" (nivel 6)
function levelsFor(dyn) {
  return (leveledDeck(dyn.category)?.niveles || []).filter((n) => !(dyn.pair && n.group));
}

// Nivel de una pregunta según su mazo; el color de la carta por nivel es solo del +18
function questionLevel(question, categoryId) {
  const deck = leveledDeck(categoryId);
  if (!deck || typeof question !== "object" || !question.lvl) return null;
  const nivel = deck.niveles.find((n) => n.lvl === question.lvl);
  return nivel ? { ...nivel, cls: deck.colorByLevel ? `lvl-${nivel.lvl}` : "" } : null;
}

// Al elegir un mazo por niveles se parte con sus niveles por defecto y todos sus temas
function resetLeveledSetup(dyn) {
  const deck = leveledDeck(dyn.category);
  if (!deck) return;
  setup.levels = new Set(deck.defaultLevels);
  setup.temas = new Set(deck.temas.map((t) => t.tema));
}

// Juegos +18 de grupo: pueden quitar las preguntas delicadas si hay parejas o colegas
function puedeCuidar(dyn) {
  return dyn.category === "secretos_intimos" && !dyn.pair;
}

// Preguntas disponibles para una dinámica (null si la dinámica no usa el banco de preguntas)
function dynamicPool(dyn) {
  if (puedeCuidar(dyn) && setup.cuidado) {
    return { questions: getCategory(dyn.category).preguntas.filter((q) => !esDelicada(q)), category: dyn.category };
  }
  if (dyn.mode === "preguntas") return { questions: getCategory(dyn.category).preguntas, category: dyn.category };
  if (dyn.mode === "duo" && dyn.category) return { questions: getCategory(dyn.category).preguntas, category: dyn.category };
  if (dyn.mode === "duo") return { questions: [...getCategory("citas_nivel1").preguntas, ...getCategory("dilemas_absurdos").preguntas], category: "" };
  return null;
}

function setupQuestions(dyn) {
  const pool = dynamicPool(dyn);
  if (!pool) return [];
  if (dyn.noche) return [...pool.questions, ...INOCENTES, ...CARRETE];
  if (isSpicy(dyn)) {
    const allowed = new Set(levelsFor(dyn).map((n) => n.lvl));
    return pool.questions.filter((q) => allowed.has(q.lvl) && setup.levels.has(q.lvl) && setup.temas.has(q.tema));
  }
  return pool.questions.filter((q) => setup.types.has(classifyGroupQuestion(q, pool.category).type));
}

function toggleRowHtml({ attr, value, on, icon, title, desc, count }) {
  return `<button type="button" class="type-toggle ${on ? "selected" : ""}" data-${attr}="${escapeAttr(value)}" aria-pressed="${on}">
    <span class="type-check">${on ? "✓" : ""}</span>
    <span class="type-icon">${icon}</span>
    <span class="type-text"><strong>${title}</strong>${desc ? `<small>${desc}</small>` : ""}</span>
    ${count !== undefined ? `<span class="type-count">${count}</span>` : ""}
  </button>`;
}

function step2Section(title, rows) {
  return rows ? `<span class="field-label">${title}</span><div class="type-toggle-list">${rows}</div>` : "";
}

// Los juegos que mejor funcionan van arriba; el resto queda a un toque en "Más juegos"
const FEATURED_DYNAMICS = ["noche18", "secretos_intimos", "quien_es_mas_probable", "confesiones"];

function dynamicCardHtml(d) {
  const on = d.key === selectedDynamicKey;
  return `
      <button type="button" class="dynamic-card-radio ${on ? "selected" : ""}" data-key="${d.key}" aria-pressed="${on}">
        <span class="dyn-icon" aria-hidden="true">${d.icon}</span>
        <strong>${d.title}</strong>
        <small>${d.desc}</small>
      </button>`;
}

function renderDynamicsGrid() {
  const featured = FEATURED_DYNAMICS.map(getDynamic);
  const others = ROOM_DYNAMICS.filter((d) => !d.retired && !FEATURED_DYNAMICS.includes(d.key));
  const openMore = others.some((d) => d.key === selectedDynamicKey) && hostStep === 1 && selectedDynamicKey !== FEATURED_DYNAMICS[0];
  $("dynamics-grid").innerHTML = `
    <div class="dynamics-featured">${featured.map(dynamicCardHtml).join("")}</div>
    <details class="more-games" ${openMore ? "open" : ""}>
      <summary>Más juegos (${others.length})</summary>
      <div class="dynamics-more">${others.map(dynamicCardHtml).join("")}</div>
    </details>`;
}

function renderHostStep() {
  const dyn = getDynamic(selectedDynamicKey);
  $("host-step-1").hidden = hostStep !== 1;
  $("host-step-2").hidden = hostStep !== 2;
  if (hostStep !== 2) return;

  $("selected-dynamic-summary").innerHTML = `<span class="dyn-icon">${dyn.icon}</span><div><strong>${dyn.title}</strong><small>${dyn.desc}</small></div>`;
  const pool = dynamicPool(dyn);
  const players = roomWatcher ? activePlayers(roomWatcher.players) : [];
  let html = "";

  if (dyn.mode === "persona") {
    html += step2Section("¿Qué van a dedicarle a cada persona?", PERSONA_VARIANTS.map((v) =>
      toggleRowHtml({ attr: "variant", value: v.key, on: setup.variant === v.key, icon: v.icon, title: v.title, desc: v.desc })
    ).join(""));
  } else if (dyn.noche) {
    html += `<div class="notice notice-safe">Son 60 preguntas mezcladas al azar. Nadie sabe cuándo viene la fuerte, y el anfitrión puede saltar cualquiera.</div>`;
  } else if (pool && isSpicy(dyn)) {
    const byLevel = (lvl) => pool.questions.filter((q) => q.lvl === lvl && setup.temas.has(q.tema)).length;
    const byTema = (tema) => pool.questions.filter((q) => q.tema === tema && setup.levels.has(q.lvl)).length;
    html += step2Section("Intensidad (marca los niveles que quieran)", levelsFor(dyn).map((n) =>
      toggleRowHtml({ attr: "lvl", value: n.lvl, on: setup.levels.has(n.lvl), icon: n.icon, title: localize(n.title), desc: localize(n.desc), count: byLevel(n.lvl) })
    ).join(""));
    const temas = temasFor(dyn);
    const temasOn = temas.filter((t) => setup.temas.has(t.tema)).length;
    html += `<details class="step2-fold" ${temasOpen ? "open" : ""}>
      <summary>Temas: ${temasOn === temas.length ? "todos" : `${temasOn} de ${temas.length}`}</summary>
      <div class="type-toggle-list">${temas.map((t) =>
        toggleRowHtml({ attr: "tema", value: t.tema, on: setup.temas.has(t.tema), icon: t.icon, title: localize(t.title), count: byTema(t.tema) })
      ).join("")}</div>
    </details>`;
  } else if (pool) {
    const counts = {};
    pool.questions.forEach((q) => {
      const t = classifyGroupQuestion(q, pool.category).type;
      counts[t] = (counts[t] || 0) + 1;
    });
    html += step2Section("Tipos de pregunta (marca los que quieran)", QUESTION_TYPES.filter((t) => counts[t.type] > 0).map((t) =>
      toggleRowHtml({
        attr: "type", value: t.type, on: setup.types.has(t.type), icon: t.icon, count: counts[t.type],
        title: dyn.mode === "duo" && t.duoTitle ? t.duoTitle : t.title,
        desc: dyn.mode === "duo" && t.duoDesc ? t.duoDesc : t.desc,
      })
    ).join(""));
  }

  // Opciones extra, con el mismo estilo de casilla
  const options = [];
  if (puedeCuidar(dyn)) {
    options.push(toggleRowHtml({ attr: "opt", value: "cuidado", on: setup.cuidado, icon: "🤝", title: "Hay parejas o colegas en la sala", desc: "Quita infidelidades, ex, celos, tríos, trabajo y los votos sexuales sobre los presentes." }));
  }
  if (dyn.gender) {
    options.push(toggleRowHtml({ attr: "opt", value: "revealGender", on: setup.revealGender, icon: "🚻", title: "Resultados por género", desc: setup.revealGender ? genderPreviewText(players) : "Solo se verá el total del grupo." }));
  }
  if (dyn.author) {
    options.push(toggleRowHtml({ attr: "opt", value: "revealAuthor", on: setup.revealAuthor, icon: "👀", title: "Revelar quién escribió cada confesión", desc: "Si lo desactivas, las confesiones son 100% anónimas." }));
  }
  html += step2Section("Opciones", options.join(""));
  $("step2-content").innerHTML = html;
  updateDynamicOptions();
}

function updateDynamicOptions() {
  const dyn = getDynamic(selectedDynamicKey);
  const usesQuestions = !!dynamicPool(dyn);
  const players = roomWatcher ? activePlayers(roomWatcher.players) : [];

  let warning = "";
  if (dyn.audience) {
    const outsiders = players.filter((p) => p.gender !== dyn.audience).length;
    if (outsiders > 0) {
      const audienceLabel = dyn.audience === "hombre" ? "hombres" : "mujeres";
      warning = localize(`Este juego está pensado para una junta solo de ${audienceLabel}, y en la sala hay ${outsiders} ${outsiders === 1 ? "persona" : "personas"} de otro género.`);
    }
  }
  if (dyn.noche) {
    warning = setup.cuidado
      ? "Sigue teniendo preguntas muy explícitas, pero ninguna apunta a alguien de la sala. Juéguenlo solo si todos están de acuerdo."
      : "Incluye preguntas muy explícitas sobre la gente de esta sala. Juéguenlo solo si todos están de acuerdo.";
  } else if (dyn.category === "secretos_intimos" && (setup.levels.has(4) || setup.levels.has(5))) {
    warning = "Los niveles 4 y 5 son muy explícitos: no se recomiendan en contextos de trabajo.";
  }
  if (dyn.category === "secretos_intimos" && !dyn.noche && !dyn.pair && !setup.cuidado && setup.levels.has(6)) {
    warning = (warning ? warning + " " : "") + "El nivel 6 pregunta por la gente de esta sala: ojo si hay parejas o ex en el grupo.";
  }
  if (dyn.pair && players.length !== 2) {
    warning = `Este juego es para 2 personas y en la sala hay ${players.length}.`;
  }
  $("single-gender-warning-box").hidden = !warning;
  $("lbl-single-gender-desc").textContent = warning;

  // Se puede empezar con 2 personas y el anfitrión listo; el "listo" del resto solo avisa quién está atento
  const ready = roomWatcher?.room ? lobbyReadiness(roomWatcher) : { canStart: false, allReady: false, hostReady: false, readyCount: 0, active: [] };
  const questionCount = usesQuestions ? setupQuestions(dyn).length : 1;
  const pairOk = !dyn.pair || ready.active.length === 2;
  const canStart = ready.canStart && questionCount > 0 && pairOk;
  const pending = ready.active.length - ready.readyCount;
  $("btn-start-dynamic").hidden = !canStart;
  // Mientras el anfitrión no esté listo, este mismo botón sirve para marcarlo
  $("btn-start-dynamic").textContent = !ready.hostReady ? "✋ Estoy listo"
    : (ready.allReady ? "Empezar" : `Empezar igual (${ready.readyCount} de ${ready.active.length} listos)`) +
      (usesQuestions && !dyn.noche ? ` · ${questionCount} preguntas` : "");
  $("start-wait-msg").hidden = canStart && pending === 0;
  $("start-wait-msg").textContent =
    questionCount === 0 ? (isSpicy(dyn) ? "☝️ Marca al menos un nivel y un tema." : "☝️ Marca al menos un tipo de pregunta.")
    : ready.active.length < 2 ? "👥 Invita al menos a 1 persona más para empezar."
    : !pairOk ? "💞 Secretos en pareja se juega con exactamente 2 personas en la sala."
    : !ready.hostReady ? `${ready.readyCount} de ${ready.active.length} listos. Marca que tú también lo estás para poder empezar.`
    : pending > 0 ? `⏳ ${pending === 1 ? "Falta 1 persona" : `Faltan ${pending} personas`} por marcar listo. Puedes esperar o empezar igual.`
    : "";
}

// Tocar un juego lleva directo a sus ajustes, y los invitados ven qué juego viene
$("dynamics-grid").addEventListener("click", (e) => {
  const card = e.target.closest(".dynamic-card-radio");
  if (!card) return;
  selectedDynamicKey = card.dataset.key;
  setup.types = defaultQuestionTypes(getDynamic(selectedDynamicKey));
  resetLeveledSetup(getDynamic(selectedDynamicKey));
  hostStep = 2;
  renderDynamicsGrid();
  renderHostStep();
  window.scrollTo({ top: 0, behavior: "smooth" });
  hostUpdate({ nextGame: selectedDynamicKey });
});

$("btn-host-prev-step").addEventListener("click", () => {
  hostStep = 1;
  renderDynamicsGrid();
  renderHostStep();
});

function toggleInSet(set, value) {
  if (set.has(value)) set.delete(value);
  else set.add(value);
}

let temasOpen = false;
$("step2-content").addEventListener("toggle", (e) => {
  if (e.target.classList?.contains("step2-fold")) temasOpen = e.target.open;
}, true);

$("step2-content").addEventListener("click", (e) => {
  const btn = e.target.closest(".type-toggle");
  if (!btn) return;
  const d = btn.dataset;
  if (d.type) toggleInSet(setup.types, d.type);
  else if (d.lvl) toggleInSet(setup.levels, Number(d.lvl));
  else if (d.tema) toggleInSet(setup.temas, d.tema);
  else if (d.variant) setup.variant = d.variant;
  else if (d.opt) setup[d.opt] = !setup[d.opt];
  renderHostStep();
});

function renderLobby(w) {
  const { active, readyCount } = lobbyReadiness(w);
  const host = isHost();
  $("lbl-player-count").textContent = active.length;
  paint($("room-players-list"), playerChipsHtml(active, w.room.hostId, w.room) + awayChipsHtml(w.players));
  paint($("setup-players-list"), playerChipsHtml(active, w.room.hostId, w.room) + awayChipsHtml(w.players));
  const hostPlayer = w.players.find((p) => p.id === w.room.hostId);
  $("lbl-host-indicator").textContent = host ? "👑 Eres el anfitrión" : `Anfitrión: ${hostPlayer?.name || "..."}`;
  $("host-lobby-actions").hidden = !host;
  $("non-host-wait-msg").hidden = host;
  const canPlay = active.length >= 2;
  $("lbl-host-lobby-hint").textContent = !canPlay
    ? "Invita al menos a 1 persona más para empezar."
    : readyCount === active.length ? "¡Todos listos!" : "Marca que estás listo y elige el juego.";
  $("setup-room-pill").textContent = `Sala ${w.code} · ${active.length} ${active.length === 1 ? "persona" : "personas"}`;

  $("lbl-ready-status").textContent =
    (!canPlay ? "👥 Se necesitan al menos 2 personas" : `${readyCount} de ${active.length} listos`) +
    (host && active.length > 1 ? " · Toca a alguien para expulsarlo" : "");

  // Los invitados ven qué juego está preparando el anfitrión
  const next = w.room.nextGame ? getDynamic(w.room.nextGame) : null;
  $("lbl-guest-wait").textContent = next ? "El anfitrión está preparando:" : "El anfitrión está eligiendo el juego.";
  $("guest-next-game").hidden = !next;
  if (next) $("guest-next-game").innerHTML = `<span class="dyn-icon" aria-hidden="true">${next.icon}</span><div><strong>${next.title}</strong><small>${next.desc}</small></div>`;

  const me = w.players.find((p) => p.id === profile.playerId);
  const imReady = me ? isReady(me, w.room) : false;
  const readyBtn = $("btn-toggle-ready");
  readyBtn.innerHTML = imReady
    ? `<span class="ready-main">✅ ¡Estás listo!</span><span class="ready-sub">Toca para cancelar</span>`
    : `<span class="ready-main">✋ Toca aquí cuando estés listo</span>`;
  readyBtn.classList.toggle("is-ready", imReady);

  if (host) updateDynamicOptions();
}

$("btn-toggle-ready").addEventListener("click", () => toggleReady());

async function toggleReady() {
  const w = roomWatcher;
  if (!w?.room) return;
  const me = w.players.find((p) => p.id === profile.playerId);
  const imReady = me ? isReady(me, w.room) : false;
  try {
    await updateDoc(doc(db, "salas", w.code, "players", profile.playerId), { readyFor: imReady ? null : lobbyKey(w.room) });
  } catch (err) {
    showToast("No se pudo actualizar: " + friendlyError(err), "❌");
  }
}

function onRoomUpdate(w) {
  if (!w.room) return;
  if (w.room.state === "expired" && !leavingRoom) {
    const code = w.code;
    resetRoomUi();
    switchView("view-lobby");
    showToast(`La sala ${code} se cerró`, "👋");
    return;
  }
  const meInRoom = w.players.some((p) => p.id === profile.playerId);
  if (meInRoom) w.sawMe = true;
  if (!leavingRoom && (wasBanned(w.room) || (w.sawMe && !meInRoom))) {
    const banned = wasBanned(w.room);
    const code = w.code;
    resetRoomUi();
    switchView("view-lobby");
    showToast(banned ? "El anfitrión te baneó de la sala" : `El anfitrión te sacó de la sala. Puedes volver a entrar con el código ${code}`, banned ? "⛔" : "🚪");
    return;
  }
  maybeClaimHost();
  cleanupAfterTransition(w);
  renderLobby(w);
  const view = activeViewId();
  if (w.room.state === "playing") {
    if (view === "view-lobby" || view === "view-setup") switchView("view-game");
    renderGame(w);
  } else if (view === "view-game" && isHost()) {
    // Al terminar un juego, el anfitrión cae directo en "¿A qué jugamos?"
    lastPanelKey = null;
    hostStep = 1;
    renderDynamicsGrid();
    renderHostStep();
    switchView("view-setup");
  } else if (view === "view-game" || (view === "view-setup" && !isHost())) {
    lastPanelKey = null;
    switchView("view-lobby");
  }
}

$("btn-open-setup").addEventListener("click", () => {
  switchView("view-setup");
  renderHostStep();
});

$("btn-setup-back").addEventListener("click", () => switchView("view-lobby"));

// ---------- Iniciar dinámica (anfitrión) ----------
function gameResetFields() {
  return {
    phase: null, round: 0, pos: 0, deck: [], order: [], current: null, highlights: [], revealed: 0,
    speaker: null, currentAuthor: null, realIdx: null, category: null,
    variant: null, participants: [], hands: {}, shown: 0, hidden: [],
  };
}

// Preguntas que este celular ya jugó como anfitrión, para que un grupo que repite no vea las mismas.
// Solo guarda el id de la pregunta (nunca votos ni nombres) y queda en el celular.
const PLAYED_KEY = "rh_jugadas";
const PLAYED_MAX = 500;

function playedIds() {
  try { return JSON.parse(load("local", PLAYED_KEY) || "[]"); } catch { return []; }
}

function markPlayed(room) {
  const q = room.mode === "preguntas" ? room.deck?.[room.pos] : null;
  if (!q) return;
  const id = questionId(room.category || "", q);
  store("local", PLAYED_KEY, JSON.stringify([...playedIds().filter((x) => x !== id), id].slice(-PLAYED_MAX)));
}

// Primero las que no han salido; las ya jugadas quedan al final
function filteredDeck(dyn) {
  const played = new Set(playedIds());
  const yaSalio = (q) => played.has(questionId(dyn.category || "", q));
  if (dyn.noche) return armarNoche(dynamicPool(dyn).questions, {
    shuffle: shuffleArray,
    yaSalio,
    inocentes: getCategory("quien_es_mas_probable").preguntas.map((q) => ({ t: questionText(q), fmt: "quien", lvl: 0, tema: "inocente" }))
      .filter((q) => !setup.cuidado || !esDelicada(q)),
  });
  const deck = shuffleArray(setupQuestions(dyn));
  return [...deck.filter((q) => !yaSalio(q)), ...deck.filter(yaSalio)];
}

// Reparte a cada jugador N-1 carteles distintos. Si alcanzan, ningún cartel se repite en toda la ronda.
function dealCartelHands(participants) {
  const perHand = participants.length - 1;
  let pool = shuffleArray(CARTELES);
  const hands = {};
  participants.forEach((p) => {
    if (pool.length < perHand) pool = shuffleArray(CARTELES);
    hands[p.id] = pool.splice(0, perHand);
  });
  return hands;
}

function pickSpeaker(players, exceptId) {
  const pool = activePlayers(players).filter((p) => p.id !== exceptId);
  const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  return pick ? { id: pick.id, name: pick.name, avatar: pick.avatar || "👤" } : null;
}

// El botón pasa de "Estoy listo" a "Empezar": un doble toque no debe hacer las dos cosas
let readyTapAt = -Infinity;
$("btn-start-dynamic").addEventListener("click", () => {
  if (!roomWatcher?.room || !isHost() || performance.now() - readyTapAt < 700) return;
  if (lobbyReadiness(roomWatcher).hostReady) {
    startGame();
    return;
  }
  readyTapAt = performance.now();
  toggleReady();
});

async function startGame() {
  const w = roomWatcher;
  if (!w || !isHost()) return;
  if (!lobbyReadiness(w).canStart) {
    showToast("Se necesitan al menos 2 personas", "👥");
    return;
  }
  const dyn = getDynamic(selectedDynamicKey);
  const fields = {
    ...gameResetFields(),
    lobbyId: randomId(6),
    state: "playing",
    mode: dyn.mode,
    dynamicKey: dyn.key,
    gameId: randomId(6),
    settings: {
      revealAuthor: setup.revealAuthor,
      revealGender: setup.revealGender,
      types: [...setup.types],
      levels: [...setup.levels],
      temas: [...setup.temas],
    },
  };
  if (dynamicPool(dyn) && setupQuestions(dyn).length === 0) {
    showToast("No hay preguntas con esa selección", "☝️");
    return;
  }

  if (dyn.mode === "preguntas") {
    fields.category = dyn.category;
    fields.deck = filteredDeck(dyn);
    fields.phase = "vote";
    fields.speaker = pickSpeaker(w.players);
  } else if (dyn.mode === "duo") {
    if (dyn.pair && activePlayers(w.players).length !== 2) {
      showToast("Secretos en pareja es para exactamente 2 personas", "💞");
      return;
    }
    fields.category = dyn.category || "";
    fields.deck = filteredDeck(dyn);
    fields.phase = "answer";
  } else if (dyn.mode === "muro") {
    fields.phase = "wall";
  } else if (dyn.mode === "persona") {
    Object.assign(fields, personaStartFields(w));
  } else {
    fields.phase = "write";
  }

  fields.nextGame = null;
  try {
    await updateDoc(roomRef(w.code), fields);
  } catch (err) {
    showToast("No se pudo empezar: " + friendlyError(err), "❌");
  }
}

// ==========================================
// 5. MOTOR DE DINÁMICAS EN SALA
// ==========================================
function hostUpdate(fields) {
  if (!roomWatcher || !isHost()) return Promise.resolve();
  return updateDoc(roomRef(roomWatcher.code), fields).catch((err) => showToast(friendlyError(err), "⚠️"));
}

function voteStorageKey(room) {
  return `rh_v_${roomWatcher.code}_${room.gameId}_${room.round}`;
}

function getMyVote(room) {
  try { return JSON.parse(load("session", voteStorageKey(room)) || "null"); } catch { return null; }
}

// El voto se guarda con un id aleatorio y sin nombre: nadie puede saber qué votó cada persona
async function castVote(value, label, extra = {}) {
  const w = roomWatcher;
  const room = w?.room;
  if (!room || getMyVote(room)) return;
  const token = randomId(16);
  store("session", voteStorageKey(room), JSON.stringify({ voted: true }));
  renderGame(w);
  try {
    await setDoc(doc(db, "salas", w.code, `v_${room.gameId}_${room.round}`, token), { value, ...extra });
    markStepDone();
  } catch (err) {
    unstore("session", voteStorageKey(room));
    renderGame(w);
    showToast("No se pudo registrar tu voto: " + friendlyError(err), "❌");
  }
}

function questionTypeLabel(info) {
  return {
    suspect: "👉 Voten por alguien",
    choice: info.options?.length > 2 ? "☝️ Elige una opción" : "🅰️/🅱️ Elijan una opción",
    yesno: "🙋 Sí o no, en secreto",
    experience: "🔥 ¿Lo has hecho?",
    open: "🎤 Responde una persona",
  }[info.type];
}

function barRow(label, count, total, { highlight = false, color = "var(--purple)" } = {}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return `
    <div class="result-row ${highlight ? "is-top" : ""}">
      <div class="result-row-head">
        <span>${label}</span>
        <strong>${count} ${count === 1 ? "voto" : "votos"} · ${pct}%</strong>
      </div>
      <div class="result-track"><div class="result-fill" style="width:${pct}%; background:${color}"></div></div>
    </div>`;
}

function suspectResultsHtml(votes, players) {
  const tally = new Map();
  votes.forEach((v) => {
    const player = players.find((p) => p.id === v.value);
    const name = player ? `${player.avatar || "👤"} ${escapeHtml(player.name)}` : escapeHtml(v.name || "Alguien");
    const entry = tally.get(v.value) || { name, count: 0 };
    entry.count++;
    tally.set(v.value, entry);
  });
  const sorted = [...tally.values()].sort((a, b) => b.count - a.count);
  if (sorted.length === 0) return "";
  const tie = sorted.length > 1 && sorted[0].count === sorted[1].count;
  const headline = tie ? "🤝 ¡Empate en el primer lugar!" : `👑 ${sorted[0].name}`;
  return `
    <div class="reveal-headline">${headline}</div>
    ${tie ? "" : `<p class="reveal-sub">fue la persona más votada</p>`}
    <div class="results-bars-list">
      ${sorted.map((s, i) => barRow(s.name, s.count, votes.length, { highlight: i === 0 && !tie, color: i === 0 ? "var(--coral)" : "var(--purple)" })).join("")}
    </div>`;
}

const OPTION_COLORS = ["var(--cyan)", "var(--pink)", "var(--purple)", "var(--emerald)", "var(--amber)", "var(--coral)"];

function optionLetter(i) {
  return String.fromCharCode(65 + i);
}

function choiceResultsHtml(votes, options) {
  const counts = options.map((_, i) => votes.filter((v) => v.value === i).length);
  const max = Math.max(...counts);
  const winners = counts.filter((c) => c === max).length;
  const winner = winners === 1 ? counts.indexOf(max) : -1;
  const headline = winner === -1 ? "🤝 ¡Empate!" : `🏆 ${escapeHtml(options[winner])}`;
  // Con más de 2 opciones se ordenan de más a menos votada
  const order = options.map((_, i) => i);
  if (options.length > 2) order.sort((a, b) => counts[b] - counts[a]);
  return `
    <div class="reveal-headline">${headline}</div>
    <div class="results-bars-list">
      ${order
        .map((i) => barRow(`${optionLetter(i)}. ${escapeHtml(options[i])}`, counts[i], votes.length, { highlight: i === winner, color: OPTION_COLORS[i % OPTION_COLORS.length] }))
        .join("")}
    </div>`;
}

// Grupos de género con suficientes votos para mostrarse sin delatar a nadie
function visibleGenderGroups(votes) {
  return GENDER_GROUPS.map((g) => ({ ...g, votes: votes.filter((v) => v.gender === g.key) })).filter((g) => g.votes.length >= MIN_GENDER_GROUP);
}

function hiddenGenderNote(votes, revealGender) {
  if (!revealGender) return "";
  const withGender = votes.filter((v) => v.gender).length;
  return withGender > 0 && visibleGenderGroups(votes).length === 0
    ? `<p class="muted-small center">🛡️ Desglose por género oculto: ningún género tiene 3 o más personas.</p>`
    : "";
}

function yesNoResultsHtml(votes, info, revealGender) {
  const yes = votes.filter((v) => v.value === "yes").length;
  const no = votes.length - yes;
  let intrigue;
  if (yes === 0) intrigue = "Todos dijeron que no… ¿santos o nadie se atrevió? 😇";
  else if (yes === votes.length) intrigue = "¡El 100% dijo que sí! Nadie aquí es inocente 😂";
  else if (yes === 1) intrigue = "Solo 1 persona lo admitió. ¿Quién será? 👀";
  else intrigue = `${yes} de ${votes.length} dijeron que sí 🤫`;
  let html = `<div class="reveal-headline">${intrigue}</div>`;
  html += `
    <div class="stat-pair">
      <div class="stat-box yes"><span class="stat-num">${yes}</span><span>${info.labels[0]}</span></div>
      <div class="stat-box no"><span class="stat-num">${no}</span><span>${info.labels[1]}</span></div>
    </div>`;

  if (revealGender) {
    const rows = visibleGenderGroups(votes)
      .map((g) => {
        const groupYes = g.votes.filter((v) => v.value === "yes").length;
        const pct = Math.round((groupYes / g.votes.length) * 100);
        return `
          <div class="result-row">
            <div class="result-row-head"><span>${g.label}</span><strong>${groupYes} de ${g.votes.length} dijeron sí</strong></div>
            <div class="result-track"><div class="result-fill" style="width:${pct}%; background:${g.color}"></div></div>
          </div>`;
      })
      .join("");
    if (rows) html += `<div class="results-bars-list">${rows}</div>`;
    html += hiddenGenderNote(votes, revealGender);
  }
  return html;
}

const EXPERIENCE_COLORS = ["var(--emerald)", "var(--amber)", "var(--coral)"];

function experienceResultsHtml(votes, revealGender) {
  const counts = [0, 1, 2].map((i) => votes.filter((v) => v.value === i).length);
  const [done, want] = counts;
  let intrigue;
  if (done === votes.length) intrigue = "¡Todos lo han hecho! 🔥";
  else if (done === 0 && want > 0) intrigue = `Nadie lo ha hecho… pero ${want} ${want === 1 ? "tiene" : "tienen"} ganas 😏`;
  else if (done === 0) intrigue = "Nadie lo ha hecho ni le interesa 😇";
  else if (want > 0) intrigue = `${done} ${done === 1 ? "lo ha hecho" : "lo han hecho"} y ${want} ${want === 1 ? "tiene" : "tienen"} ganas 😏`;
  else intrigue = `${done} de ${votes.length} ${done === 1 ? "lo ha hecho" : "lo han hecho"} 🤫`;
  let html = `<div class="reveal-headline">${intrigue}</div><div class="results-bars-list">${EXPERIENCE_OPTIONS.map((label, i) =>
    barRow(label, counts[i], votes.length, { color: EXPERIENCE_COLORS[i], highlight: false })
  ).join("")}</div>`;

  if (revealGender) {
    const rows = visibleGenderGroups(votes)
      .map((g) => {
        const c = [0, 1, 2].map((i) => g.votes.filter((v) => v.value === i).length);
        const segments = c.map((n, i) => `<div style="width:${(n / g.votes.length) * 100}%; background:${EXPERIENCE_COLORS[i]}"></div>`).join("");
        return `
          <div class="result-row">
            <div class="result-row-head"><span>${g.label}</span><strong>✅ ${c[0]} · 😏 ${c[1]} · 🙅 ${c[2]}</strong></div>
            <div class="result-track stacked">${segments}</div>
          </div>`;
      })
      .join("");
    if (rows) html += `<div class="results-bars-list">${rows}</div>`;
    html += hiddenGenderNote(votes, revealGender);
  }
  return html;
}

// ---------- Resumen de la partida ----------
// Al mostrar cada resultado se guarda un dato agregado y anónimo (nunca quién votó qué),
// para cerrar la partida con lo mejor de la noche. Se borra al terminar el juego.
function resultHighlight(room, votes, players) {
  if (votes.length < 2) return null;
  const q = room.deck[room.pos];
  const info = classifyGroupQuestion(q, room.category);
  const t = questionText(q);
  const of = votes.length;
  const c = room.category || "";
  if (info.type === "yesno") return { k: "yes", c, t, n: votes.filter((v) => v.value === "yes").length, of };
  if (info.type === "experience") {
    return { k: "exp", c, t, n: votes.filter((v) => v.value === 0).length, want: votes.filter((v) => v.value === 1).length, of };
  }
  if (info.type === "suspect") {
    const tally = new Map();
    votes.forEach((v) => tally.set(v.value, (tally.get(v.value) || 0) + 1));
    const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted.length > 1 && sorted[0][1] === sorted[1][1]) return null;
    const p = players.find((x) => x.id === sorted[0][0]);
    return p ? { k: "who", t, name: `${p.avatar || "👤"} ${p.name}` } : null;
  }
  if (info.type === "open" && room.speaker) {
    const name = `${room.speaker.avatar} ${room.speaker.name}`;
    const fire = votes.filter((v) => v.value === 0).length;
    const laughs = votes.filter((v) => v.value === 1).length;
    if (fire * 2 > of) return { k: "best", t, name, n: fire, of };
    if (laughs * 2 > of) return { k: "fun", t, name, n: laughs, of };
    return null;
  }
  return null;
}

// Lo mejor de la partida, con nombres que calzan con el juego (no todo es una "confesión")
function summaryHtml(highlights, revealed) {
  const items = [];
  const pct = (h) => Math.round((h.n / h.of) * 100);
  const binary = highlights.filter((h) => h.k === "yes" || h.k === "exp");
  const spicy = (h) => h.c === "secretos_intimos";
  // Cada pregunta aparece en una sola tarjeta
  const used = new Set();
  const take = (h) => { if (h) used.add(h.t); return h; };
  const free = (h) => !used.has(h.t);

  const topYes = take(binary.filter((h) => h.n > 0 && h.n < h.of).sort((x, y) => y.n / y.of - x.n / x.of)[0]);
  if (topYes) items.push({ icon: spicy(topYes) ? "🙊" : "🙋", title: spicy(topYes) ? "Lo más confesado" : "El sí más fuerte", body: topYes.k === "exp" ? `${pct(topYes)}% lo ha hecho` : `${pct(topYes)}% dijo que sí`, quote: topYes.t });

  const split = take(binary.filter((h) => h.of >= 2 && free(h) && Math.abs(h.n / h.of - 0.5) <= 0.2).sort((x, y) => Math.abs(x.n / x.of - 0.5) - Math.abs(y.n / y.of - 0.5))[0]);
  if (split) items.push({ icon: "⚖️", title: "La que más dividió al grupo", body: `${split.n} sí · ${split.of - split.n} no`, quote: split.t });

  // "Nadie lo ha hecho" no es coincidir si a alguien le dan ganas: esa va en "Lo que más ganas da"
  const unanimous = take(binary.find((h) => h.of >= 2 && free(h) && (h.n === h.of || (h.n === 0 && !h.want))));
  if (unanimous) items.push({ icon: "🤝", title: "En lo que todos coincidieron", body: unanimous.k === "exp"
    ? (unanimous.n ? "Todos lo han hecho" : "Nadie lo ha hecho ni le interesa")
    : (unanimous.n ? "Todos dijeron que sí" : "Nadie dijo que sí"), quote: unanimous.t });

  const wanted = highlights.filter((h) => h.k === "exp" && h.want > 0 && free(h)).sort((x, y) => y.want / y.of - x.want / x.of)[0];
  if (wanted) items.push({ icon: "😏", title: "Lo que más ganas da", body: `${wanted.want} de ${wanted.of} ${wanted.want === 1 ? "tiene" : "tienen"} ganas`, quote: wanted.t });

  const counts = new Map();
  highlights.filter((h) => h.k === "who").forEach((h) => counts.set(h.name, (counts.get(h.name) || 0) + 1));
  const top = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
  if (top) items.push({ icon: "👑", title: "La persona más votada", body: `${escapeHtml(top[0])} · ganó ${top[1]} ${top[1] === 1 ? "votación" : "votaciones"}` });

  const best = highlights.filter((h) => h.k === "best").sort((x, y) => y.n / y.of - x.n / x.of)[0];
  if (best) items.push({ icon: "🔥", title: "La mejor respuesta", body: escapeHtml(best.name), quote: best.t });
  const funny = highlights.filter((h) => h.k === "fun").sort((x, y) => y.n / y.of - x.n / x.of)[0];
  if (funny) items.push({ icon: "😂", title: "La respuesta más divertida", body: escapeHtml(funny.name), quote: funny.t });

  return `
    <div class="summary">
      <div class="reveal-headline">¡Qué partida! 🎉</div>
      <p class="reveal-sub">${revealed} ${revealed === 1 ? "pregunta revelada" : "preguntas reveladas"}</p>
      ${items.length ? `<div class="summary-list">${items.slice(0, 5).map((it) => `
        <div class="summary-item">
          <span class="summary-icon" aria-hidden="true">${it.icon}</span>
          <div><strong>${it.title}</strong><span>${it.body}</span>${it.quote ? `<q>${escapeHtml(it.quote)}</q>` : ""}</div>
        </div>`).join("")}</div>` : ""}
    </div>`;
}

// El botón principal va siempre a la izquierda y el chico a la derecha, igual que al votar.
// Después de cada resultado el anfitrión puede seguir o cerrar con el resumen; cada 10 preguntas
// el resumen pasa a ser la opción destacada, para que la partida tenga un final.
const ROUND_SIZE = 10;

function resultsHostButtons(room) {
  const revealed = room.revealed || 0;
  if (revealed < 2) return [{ action: "next-question", label: "Siguiente pregunta" }];
  const milestone = revealed % ROUND_SIZE === 0;
  return milestone
    ? [{ action: "show-summary", label: `Ver resumen (${revealed} preguntas)`, cls: "btn-purple" }, { action: "next-question", label: "Seguir", cls: "btn-secondary btn-skip" }]
    : [{ action: "next-question", label: "Siguiente pregunta" }, { action: "show-summary", label: "Resumen", cls: "btn-secondary btn-skip" }];
}

function voteButtonsHtml(buttons) {
  return `<div class="voting-options-grid">${buttons
    .map((b) => `<button type="button" class="vote-btn ${b.cls || ""}" data-vote="${escapeAttr(JSON.stringify(b.value))}" data-label="${escapeAttr(b.label)}">${b.html}</button>`)
    .join("")}</div>`;
}

// No se muestra qué votaste: así no hay que esconder el celular después de votar
function votedHtml() {
  return `<div class="voted-status">✓ Votaste · tu voto es secreto 🤫</div>`;
}

// Los botones son acciones: el texto basta, sin emoji decorativo al inicio
const LEADING_EMOJI = /^(?:\p{Extended_Pictographic}|\uFE0F|\u200D)+\s*/u;

function buttonLabel(label) {
  return String(label).replace(LEADING_EMOJI, "").replace(/\s*➔$/, " →");
}

function hostButtons(buttons) {
  return buttons.map((b) => `<button type="button" class="btn ${b.cls || "btn-primary"}" data-host="${b.action}" ${b.disabled ? "disabled" : ""}>${buttonLabel(b.label)}</button>`).join("");
}

function nonHostNote(text) {
  return `<p class="muted-small center">${text}</p>`;
}

// ---------- Toques accidentales ----------
// Si la pantalla acaba de cambiar, el dedo iba a otro botón: se ignoran los toques un instante.
const FRESH_MS = 650;
let screenKey = null;
let screenSince = 0;

function justChanged() {
  return performance.now() - screenSince < FRESH_MS;
}

function noteScreenChange(room) {
  const key = phaseKey(room);
  if (key === screenKey) return;
  screenKey = key;
  screenSince = performance.now();
  kickMode = false;
  const panel = $("game-panel");
  panel.classList.add("is-fresh");
  setTimeout(() => { if (screenKey === key) panel.classList.remove("is-fresh"); }, FRESH_MS);
  requestAnimationFrame(() => showWholeScreen(room));
}

// Cada pregunta parte desde arriba; al mostrar resultados se baja lo justo para que
// la barra de botones no tape la última fila (sin esconder el titular).
function showWholeScreen(room) {
  if (activeViewId() !== "view-game") return;
  const results = $("g-results");
  if (!["results", "reveal"].includes(room.phase) || !results?.offsetHeight) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  const box = results.getBoundingClientRect();
  const bar = $("game-host-bar").offsetHeight;
  const hiddenPart = box.bottom + bar + 8 - window.innerHeight;
  const headerEnd = document.querySelector(".app-header, header")?.getBoundingClientRect().bottom || 0;
  if (hiddenPart > 0) window.scrollBy({ top: Math.min(hiddenPart, box.top - headerEnd - 8), behavior: "smooth" });
}

// ---------- A quién se espera ----------
function hostName(w) {
  return escapeHtml(w.players.find((p) => p.id === w.room.hostId)?.name || "el anfitrión");
}

function pendingPlayers(w) {
  const step = currentStep(w.room);
  if (!step) return [];
  const joined = w.room.mode === "persona" ? new Set((w.room.participants || []).map((p) => p.id)) : null;
  return activePlayers(w.players).filter((p) => p.id !== step.exceptId && p.doneFor !== step.key && (!joined || joined.has(p.id)));
}

// "Esperando a Nacho y Vale" o, si ya están todos, "Falta que Camila muestre los resultados"
function waitNote(w, hostAction) {
  const pending = pendingPlayers(w);
  const others = pending.filter((p) => p.id !== profile.playerId).map((p) => escapeHtml(p.name));
  if (pending.length === 0) return nonHostNote(`Ya están todos. Falta que <strong>${hostName(w)}</strong> ${hostAction}.`);
  if (others.length === 0) return nonHostNote("Solo faltas tú 👀");
  const names = others.length > 3
    ? `${others.slice(0, 2).join(", ")} y ${others.length - 2} más`
    : others.length === 1 ? others[0] : `${others.slice(0, -1).join(", ")} y ${others[others.length - 1]}`;
  return nonHostNote(pending.length > others.length ? `Faltan tú y ${names}.` : `Esperando a <strong>${names}</strong>…`);
}

function hostTurnNote(w, hostAction) {
  return nonHostNote(`Falta que <strong>${hostName(w)}</strong> ${hostAction}.`);
}

// Al recargar, los votos llegan unos segundos después que la lista de quién ya votó:
// se muestra el número mayor para no decir "0 de 3" con todos marcados.
function doneCountShown(w, count, expected) {
  const step = currentStep(w.room);
  const marked = step ? activePlayers(w.players).filter((p) => p.id !== step.exceptId && p.doneFor === step.key).length : 0;
  return Math.max(count, Math.min(marked, expected));
}

// ---------- Render principal ----------
function renderGame(w) {
  const room = w.room;
  if (!room || room.state !== "playing") return;
  const dyn = getDynamic(room.dynamicKey);
  $("game-mode-pill").textContent = `${dyn.icon} ${dyn.title}`;
  $("btn-game-back").textContent = isHost() ? "← Terminar" : "← Salir";
  noteScreenChange(room);

  const renderers = { preguntas: renderPreguntas, confesiones: renderConfesiones, tres: renderTres, duo: renderDuo, muro: renderMuro, persona: renderPersona };
  renderers[room.mode]?.(w);
  paint($("game-player-status"), playerStatusHtml(w, { canKick: true }));
}

// ---------- Estados por jugador ("Juan votó", "Vale envió") ----------
// Cada jugador marca en su documento el paso que ya completó. Solo dice QUE participó, nunca QUÉ eligió.
function currentStep(room) {
  if (!room || room.state !== "playing") return null;
  const g = room.gameId;
  if (room.mode === "preguntas") {
    const info = classifyGroupQuestion(room.deck[room.pos], room.category);
    if (room.phase === "results" || room.phase === "summary") return null;
    if (info.type === "open") return room.phase === "rate" ? { key: `${g}:${room.round}`, verb: "votó", exceptId: room.speaker?.id } : null;
    return { key: `${g}:${room.round}`, verb: "votó" };
  }
  if (room.mode === "persona") {
    return room.phase === "write" ? { key: `${g}:write`, verb: "finalizó" } : null;
  }
  if (room.mode === "confesiones" || room.mode === "tres") {
    if (room.phase === "write") return { key: `${g}:write`, verb: room.mode === "tres" ? "está listo" : "envió" };
    if (room.phase === "end") return null;
    return { key: `${g}:${room.round}`, verb: "votó", exceptId: room.mode === "tres" ? room.current?.playerId : null };
  }
  if (room.mode === "duo") return { key: `${g}:${room.round}`, verb: "respondió" };
  return null;
}

// Durante el juego los nombres son solo informativos. Para sacar a alguien, el anfitrión toca
// "Sacar a alguien" y recién ahí se pueden tocar (se apaga al cambiar de pantalla).
let kickMode = false;

function playerStatusHtml(w, { canKick = false } = {}) {
  const step = currentStep(w.room);
  if (!step) return "";
  const players = activePlayers(w.players);
  const kicking = canKick && kickMode && isHost();
  const chips = players
    .map((p) => {
      const kick = kicking && p.id !== profile.playerId ? `data-kick="${escapeAttr(p.id)}" data-kick-name="${escapeAttr(p.name)}" role="button" title="Tocar para expulsar"` : "";
      if (p.id === step.exceptId) return `<span class="status-chip is-turn ${kick ? "kickable" : ""}" ${kick}>🎭 ${escapeHtml(p.name)} (su turno)</span>`;
      const done = p.doneFor === step.key;
      return `<span class="status-chip ${done ? "is-done" : ""} ${kick ? "kickable" : ""}" ${kick}>${done ? "✅" : "⏳"} ${escapeHtml(p.name)}${done ? ` ${step.verb}` : ""}</span>`;
    })
    .join("");
  const toggle = canKick && isHost() && w.players.length > 1
    ? `<button type="button" class="kick-toggle" data-kick-mode>${kickMode ? "Toca un nombre para sacarlo · Cancelar" : "Sacar a alguien"}</button>`
    : "";
  return `<div class="status-chips">${chips}${awayChipsHtml(w.players, kicking)}</div>${toggle}`;
}

function markStepDone() {
  const step = currentStep(roomWatcher?.room);
  if (!step) return;
  updateDoc(doc(db, "salas", roomWatcher.code, "players", profile.playerId), { doneFor: step.key, lastSeen: serverTimestamp() }).catch(() => {});
}

// Reconstruye el panel solo cuando cambia la fase o la ronda, así no se borra lo que alguien está escribiendo
function ensurePanel(key, html) {
  if (key === lastPanelKey) return false;
  lastPanelKey = key;
  $("game-panel").innerHTML = html;
  return true;
}

// ---------- Preguntas en grupo (votos / ronda de respuesta) ----------
// Fases: vote -> results. El anfitrión avanza cada fase.
function renderPreguntas(w) {
  const room = w.room;
  const question = room.deck[room.pos] || "";
  const info = classifyGroupQuestion(question, room.category);
  const cat = getCategory(room.category);
  const players = activePlayers(w.players);
  const revealGender = !!room.settings?.revealGender;
  const nivel = questionLevel(question, room.category);

  // El juego ya está arriba y el nivel en la carta: aquí solo el avance
  $("game-status").textContent = `Pregunta ${room.round + 1}`;

  if (room.phase === "summary") {
    $("game-status").textContent = "Resumen de la partida";
    ensurePanel(`summary|${room.gameId}|${(room.highlights || []).length}`, summaryHtml(room.highlights || [], room.revealed || 0));
    paint($("game-host-bar"), isHost()
      ? hostButtons([
          { action: "next-question", label: "Seguir jugando", cls: "btn-secondary" },
          { action: "end-game", label: "Elegir otro juego", cls: "btn-purple" },
        ])
      : hostTurnNote(w, "elija si siguen o cambian de juego"));
    return;
  }

  let privacy = "";
  if (info.type === "yesno" || info.type === "experience") privacy = revealGender ? "🛡️ Voto secreto: solo se ve el total y el desglose de los géneros con 3 o más personas." : "🛡️ Voto secreto: solo se ve el total del grupo.";
  else if (info.type === "suspect") privacy = "🛡️ Voto secreto: nadie ve por quién votaste.";
  else if (info.type === "choice") privacy = "🛡️ Voto secreto: solo se ven los porcentajes.";

  ensurePanel(
    `preguntas|${room.gameId}|${room.round}|${room.pos}|${room.phase}`,
    `
    <div class="question-hero ${nivel ? (nivel.cls ?? `lvl-${nivel.lvl}`) : ""}" data-deck="${escapeAttr(room.category || "")}">
      ${nivel ? `<span class="level-badge">${nivel.icon} ${nivel.title}</span>` : ""}
      <span class="type-badge">${questionTypeLabel(info)}</span>
      <p class="question-hero-text">${escapeHtml(questionText(question))}</p>
    </div>
    ${privacy && room.phase === "vote" && (room.revealed || 0) < 2 ? `<div class="notice notice-safe">${privacy}</div>` : ""}
    <div id="g-vote-area"></div>
    <div class="progress-line" id="g-progress"></div>
    <div id="g-results"></div>`
  );

  const host = isHost();
  if (info.type === "open") {
    renderOpenQuestion(w, players, host);
    return;
  }

  const votes = w.votes;
  const everyoneVoted = allDone(votes.length, players.length);

  if (room.phase === "vote") {
    const myVote = getMyVote(room);
    if (myVote) {
      paint($("g-vote-area"), votedHtml(myVote));
    } else {
      let buttons;
      if (info.type === "yesno") {
        buttons = [
          { value: "yes", label: info.labels[0], html: info.labels[0], cls: "big yes" },
          { value: "no", label: info.labels[1], html: info.labels[1], cls: "big no" },
        ];
      } else if (info.type === "experience") {
        buttons = EXPERIENCE_OPTIONS.map((label, i) => ({ value: i, label, html: label, cls: `option exp-${i}` }));
      } else if (info.type === "choice") {
        const cls = info.options.length > 2 ? "option compact" : "option";
        buttons = info.options.map((opt, i) => ({ value: i, label: opt, html: `<span class="opt-letter">${optionLetter(i)}</span> ${escapeHtml(opt)}`, cls }));
      } else {
        buttons = players.map((p) => ({ value: p.id, label: p.name, html: `<span class="vote-avatar">${p.avatar || "👤"}</span> ${escapeHtml(p.name)}` }));
      }
      paint($("g-vote-area"), voteButtonsHtml(buttons));
    }
    $("g-progress").textContent = `🗳️ ${doneCountShown(w, votes.length, players.length)} de ${players.length} votaron`;
    paint($("g-results"), "");
    paint($("game-host-bar"), host
      ? hostButtons([waitingButton(everyoneVoted, votes.length, players.length, "show-results", "📊 Mostrar resultados", room), SKIP_BUTTON])
      : waitNote(w, "muestre los resultados"));
    return;
  }

  // Resultados
  paint($("g-vote-area"), "");
  $("g-progress").textContent = "";
  if (votes.length > 0) {
    let html;
    if (info.type === "suspect") html = suspectResultsHtml(votes, w.players);
    else if (info.type === "choice") html = choiceResultsHtml(votes, info.options);
    else if (info.type === "experience") html = experienceResultsHtml(votes, revealGender);
    else html = yesNoResultsHtml(votes, info, revealGender);
    paint($("g-results"), `<div class="results-box">${html}</div>`);
  } else {
    paint($("g-results"), `<p class="muted-small center">Nadie votó en esta ronda.</p>`);
  }
  paint($("game-host-bar"), host
    ? hostButtons(resultsHostButtons(room))
    : hostTurnNote(w, "pase a la siguiente pregunta"));
}

// ---------- Preguntas abiertas: ruleta + veredicto del grupo ----------
// 1) Una ruleta elige quién responde en voz alta. 2) Cuando termina, el resto vota su respuesta
// en secreto. 3) Se revela el veredicto, igual que en una votación.
const RATING_OPTIONS = [
  { value: 0, label: "🔥 ¡Buenísima!" },
  { value: 1, label: "😂 Me hizo reír" },
  { value: 2, label: "🤥 No me la creo" },
  { value: 3, label: tr("😴 Fome", "😴 Aburrida") },
];
const RATING_COLORS = ["var(--warn)", "var(--hielo)", "var(--bad)", "var(--ink-dim)"];
const RATING_VERDICTS = [
  "🔥 ¡Respuesta aprobada!",
  "😂 ¡Hizo reír a todos!",
  "🤥 Nadie le cree…",
  tr("😴 Respuesta fome, sin pena ni gloria", "😴 Pasó sin pena ni gloria"),
];
const spunSpeakers = new Set();

function prefersReducedMotion() {
  return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function openVoters(room, players) {
  return players.filter((p) => p.id !== room.speaker?.id);
}

// Los nombres pasan cada vez más lento hasta quedar en la persona elegida
function spinToSpeaker(card, players) {
  const target = card.querySelector(".speaker-name");
  const final = target?.textContent;
  const names = players.map((p) => `${p.avatar || "👤"} ${p.name}`);
  if (!target || names.length < 2 || prefersReducedMotion()) return;
  card.classList.add("spinning");
  const start = performance.now();
  let i = Math.floor(Math.random() * names.length);
  let delay = 55;
  const tick = () => {
    if (performance.now() - start > 1800) {
      target.textContent = final;
      card.classList.remove("spinning");
      card.classList.add("landed");
      return;
    }
    target.textContent = names[i++ % names.length];
    delay *= 1.13;
    setTimeout(tick, delay);
  };
  tick();
}

function ratingResultsHtml(votes, speakerName) {
  const counts = RATING_OPTIONS.map((o) => votes.filter((v) => v.value === o.value).length);
  const max = Math.max(...counts);
  const winners = counts.map((c, i) => (c === max && max > 0 ? i : -1)).filter((i) => i >= 0);
  const verdict = winners.length === 1 ? RATING_VERDICTS[winners[0]] : "🤷 Opiniones divididas";
  return `
    <div class="reveal-headline">${verdict}</div>
    <p class="reveal-sub">Lo que opinó el grupo de la respuesta de ${escapeHtml(speakerName || "")}</p>
    <div class="results-bars-list">
      ${RATING_OPTIONS.map((o, i) => barRow(o.label, counts[i], votes.length, { color: RATING_COLORS[i], highlight: winners.length === 1 && winners[0] === i })).join("")}
    </div>`;
}

function renderOpenQuestion(w, players, host) {
  const room = w.room;
  const sp = room.speaker;
  const isMe = sp?.id === profile.playerId;
  const area = $("g-vote-area");

  if (room.phase === "vote" || !sp) {
    const key = `${room.gameId}|${room.round}|${sp?.id || "-"}`;
    if (area.dataset.key !== key) {
      area.dataset.key = key;
      paint(area, sp
        ? `<div class="speaker-card ${isMe ? "is-me" : ""}">
             <span class="eyebrow">Le toca responder en voz alta a</span>
             <div class="speaker-name">${sp.avatar} ${escapeHtml(sp.name)}</div>
             <p>${isMe ? "🎤 ¡Te toca! Responde y después el grupo vota tu respuesta." : "Cuando termine de responder, todos votan su respuesta en secreto."}</p>
           </div>`
        : `<div class="speaker-card"><p>Respondan en voz alta, uno por uno.</p></div>`);
      if (sp && !spunSpeakers.has(key)) {
        spunSpeakers.add(key);
        spinToSpeaker(area.querySelector(".speaker-card"), players);
      }
    }
    $("g-progress").textContent = "";
    paint($("g-results"), "");
    paint($("game-host-bar"), host
      ? hostButtons(sp
          ? [{ action: "reroll-speaker", label: "🎲 Otra persona", cls: "btn-secondary" }, { action: "open-rate", label: "¡Ya respondió! A votar", cls: "btn-purple" }]
          : [{ action: "next-question", label: "Siguiente pregunta" }])
      : hostTurnNote(w, "abra la votación cuando termine la respuesta"));
    return;
  }

  const voters = openVoters(room, players);
  const votes = w.votes;
  const everyoneVoted = allDone(votes.length, voters.length);

  if (room.phase === "rate") {
    if (isMe) paint(area, `<div class="speaker-card is-me"><div class="speaker-name">🙈</div><p>El grupo está votando tu respuesta…</p></div>`);
    else if (getMyVote(room)) paint(area, votedHtml());
    else {
      paint(area, `<p class="guess-prompt">¿Qué te pareció la respuesta de ${escapeHtml(sp.name)}?</p>` +
        voteButtonsHtml(RATING_OPTIONS.map((o) => ({ value: o.value, label: o.label, html: o.label, cls: "option compact" }))));
    }
    $("g-progress").textContent = `🗳️ ${doneCountShown(w, votes.length, voters.length)} de ${voters.length} votaron`;
    paint($("g-results"), "");
    paint($("game-host-bar"), host
      ? hostButtons([waitingButton(everyoneVoted, votes.length, voters.length, "show-results", "Ver el veredicto", room), SKIP_BUTTON])
      : waitNote(w, "muestre el veredicto"));
    return;
  }

  // Veredicto
  paint(area, "");
  $("g-progress").textContent = "";
  paint($("g-results"), votes.length
    ? `<div class="results-box">${ratingResultsHtml(votes, sp.name)}</div>`
    : `<p class="muted-small center">Nadie votó esta respuesta.</p>`);
  paint($("game-host-bar"), host
    ? hostButtons(resultsHostButtons(room))
    : hostTurnNote(w, "pase a la siguiente pregunta"));
}

// Los resultados solo se muestran cuando votó cada jugador conectado
function allDone(doneCount, expectedCount) {
  return expectedCount > 0 && doneCount >= expectedCount;
}

// Saltar pasa a la siguiente pregunta sin mostrar nada de la actual (preguntas incómodas o aburridas)
const SKIP_BUTTON = { action: "next-question", label: "⏭️ Saltar", cls: "btn-secondary btn-skip" };

// Si alguien no vota (fue al baño, se distrajo), a los 10 segundos el anfitrión puede seguir igual.
// El tiempo se mide en el celular del anfitrión desde que ve la pregunta, así no depende de relojes ajenos.
const FORCE_AFTER_MS = 10000;
const phaseSeenAt = new Map();
const rerenderTimers = new Set();

function phaseKey(room) {
  return `${room.gameId}|${room.round}|${room.phase}|${room.pos}`;
}

function canForce(room) {
  const key = phaseKey(room);
  if (!phaseSeenAt.has(key)) phaseSeenAt.set(key, Date.now());
  const elapsed = Date.now() - phaseSeenAt.get(key);
  if (elapsed >= FORCE_AFTER_MS) return true;
  if (!rerenderTimers.has(key)) {
    rerenderTimers.add(key);
    setTimeout(() => roomWatcher && renderGame(roomWatcher), FORCE_AFTER_MS - elapsed + 100);
  }
  return false;
}

function doneOrForced(doneCount, expected) {
  return allDone(doneCount, expected) || (!!roomWatcher?.room && canForce(roomWatcher.room));
}

// Botón del anfitrión: desactivado mientras falten votos; a los 10 s se puede mostrar igual
function waitingButton(everyoneDone, doneCount, expected, action, label, room) {
  if (everyoneDone) return { action, label, cls: "btn-purple" };
  if (room && canForce(room)) {
    const missing = expected - doneCount;
    return { action, label: `${label} (${missing === 1 ? "falta 1" : `faltan ${missing}`})`, cls: "btn-purple" };
  }
  const w = roomWatcher;
  if (w?.room && doneCountShown(w, doneCount, expected) >= expected) return { action, label: "Cargando los votos…", cls: "btn-purple", disabled: true };
  return { action, label: `⏳ Esperando a todos (${doneCount} de ${expected})`, cls: "btn-purple", disabled: true };
}

// Un solo botón para el anfitrión: "Mostrar" cuando votan todos (o pasados 10 s) y después "Siguiente"
function revealOrNext(shown, everyoneDone, doneCount, expected, revealAction, revealLabel, nextAction, nextLabel) {
  if (shown) return { action: nextAction, label: nextLabel };
  return waitingButton(everyoneDone, doneCount, expected, revealAction, revealLabel, roomWatcher?.room);
}

function handleVoteClick(btn) {
  const room = roomWatcher?.room;
  if (!room) return;
  const value = JSON.parse(btn.dataset.vote);
  const label = btn.dataset.label;
  const extra = {};
  if (room.mode === "preguntas") {
    const info = classifyGroupQuestion(room.deck[room.pos], room.category);
    if ((info.type === "yesno" || info.type === "experience") && room.settings?.revealGender) extra.gender = profile.gender;
    if (info.type === "suspect") extra.name = label;
  }
  if (room.mode === "confesiones") extra.name = label;
  castVote(value, label, extra);
}

// ---------- Confesiones anónimas ----------
function submissionKey(room) {
  return `rh_s_${roomWatcher.code}_${room.gameId}`;
}

function renderConfesiones(w) {
  const room = w.room;
  const players = activePlayers(w.players);
  const host = isHost();
  const reveal = room.settings?.revealAuthor !== false;

  if (room.phase === "write") {
    $("game-status").textContent = "Escribe tu confesión";
    const submitted = !!load("session", submissionKey(room));
    ensurePanel(
      `conf|${room.gameId}|write|${submitted}`,
      `
      <div class="room-box inner">
        <h3 class="panel-title">Escribe tu confesión 🤫</h3>
        <div class="notice ${reveal ? "notice-warn" : "notice-safe"}">
          ${reveal ? "👀 Al final de cada votación se revelará quién la escribió." : "🛡️ Anónima: el grupo la leerá e intentará adivinar de quién es, pero la app nunca dirá quién la escribió. Solo se ve quién ya envió la suya."}
        </div>
        ${submitted
          ? `<div class="voted-status">✓ Tu confesión está guardada</div>`
          : `<p class="panel-desc">Algo vergonzoso, una anécdota loca o algo que nadie del grupo sepa.</p>
             <textarea id="txt-player-confession" class="input-field" rows="4" maxlength="200" placeholder="Ej: Una vez me quedé dormido en una fiesta y desperté en otra..."></textarea>
             <button type="button" class="btn btn-purple btn-block" data-action="submit-confession">🔒 Enviar en secreto</button>`}
        <div class="progress-line" id="g-progress"></div>
      </div>`
    );
    const everyoneSent = allDone(w.subs.length, players.length);
    $("g-progress").textContent = `✍️ ${doneCountShown(w, w.subs.length, players.length)} de ${players.length} ya enviaron`;
    paint($("game-host-bar"), host
      ? hostButtons([w.subs.length ? waitingButton(everyoneSent, w.subs.length, players.length, "conf-start-vote", "🗳️ Empezar votación", room) : { action: "conf-start-vote", label: "⏳ Esperando la primera confesión", disabled: true }])
      : waitNote(w, "empiece la votación"));
    return;
  }

  if (room.phase === "end") {
    renderEndPanel(w, "¡Se acabaron las confesiones!", "conf-restart");
    return;
  }

  // Fases vote / results
  $("game-status").textContent = `Confesión ${room.pos + 1} de ${room.order.length}`;
  ensurePanel(
    `conf|${room.gameId}|${room.round}|${room.phase}`,
    `
    <div class="question-hero purple">
      <span class="type-badge">¿De quién es esta confesión?</span>
      <p class="question-hero-text">"${escapeHtml(room.current?.text || "")}"</p>
    </div>
    <div id="g-vote-area"></div>
    <div class="progress-line" id="g-progress"></div>
    <div id="g-results"></div>`
  );

  const votes = w.votes;
  const myVote = getMyVote(room);
  const everyoneVoted = allDone(votes.length, players.length);
  // Los resultados aparecen en todos los celulares a la vez, cuando el anfitrión los muestra
  const showResults = room.phase === "results";

  if (myVote) paint($("g-vote-area"), votedHtml(myVote));
  else if (!showResults)
    paint($("g-vote-area"), voteButtonsHtml(
      players.map((p) => ({ value: p.id, label: p.name, html: `<span class="vote-avatar">${p.avatar || "👤"}</span> ${escapeHtml(p.name)}` }))
    ));
  else paint($("g-vote-area"), "");

  $("g-progress").textContent = `🗳️ ${doneCountShown(w, votes.length, players.length)} de ${players.length} votaron`;
  let results = showResults && votes.length ? `<div class="results-box">${suspectResultsHtml(votes, w.players)}</div>` : "";
  if (showResults && !reveal) results += `<div class="notice notice-safe">🤫 Esto es solo lo que cree el grupo. La app no guarda quién la escribió, así que no lo revelará.</div>`;
  if (room.currentAuthor) {
    results += `<div class="author-reveal"><span class="eyebrow">💥 La confesión era de</span><div class="speaker-name">${escapeHtml(room.currentAuthor)}</div></div>`;
  }
  paint($("g-results"), results);

  const isLast = room.pos + 1 >= room.order.length;
  paint($("game-host-bar"), host
    ? hostButtons(
        !showResults
          ? [revealOrNext(false, everyoneVoted, votes.length, players.length, "conf-show-results", "📊 Mostrar resultados")]
          : [
              ...(reveal && !room.currentAuthor ? [{ action: "conf-reveal", label: "👀 Revelar quién confesó", cls: "btn-purple" }] : []),
              { action: "conf-next", label: isLast ? "Terminar ronda ➔" : "Siguiente confesión ➔" },
            ]
      )
    : (showResults ? hostTurnNote(w, "siga") : waitNote(w, "muestre los resultados")));
}

async function submitConfession() {
  const w = roomWatcher;
  const room = w.room;
  const text = $("txt-player-confession")?.value.trim();
  if (!text) {
    showToast("Escribe algo antes de enviar", "✍️");
    return;
  }
  const reveal = room.settings?.revealAuthor !== false;
  // En modo anónimo el documento no guarda nombre y su id es aleatorio
  const docId = reveal ? profile.playerId : randomId(16);
  const data = reveal ? { text, authorId: profile.playerId, authorName: profile.name } : { text };
  try {
    await setDoc(doc(db, "salas", w.code, `s_${room.gameId}`, docId), data);
    store("session", submissionKey(room), "1");
    markStepDone();
    renderGame(w);
  } catch (err) {
    showToast("No se pudo enviar: " + friendlyError(err), "❌");
  }
}

// ---------- 2 mentiras y 1 verdad ----------
function renderTres(w) {
  const room = w.room;
  const players = activePlayers(w.players);
  const host = isHost();

  if (room.phase === "write") {
    $("game-status").textContent = "Escribe tus 3 afirmaciones";
    const submitted = !!load("session", submissionKey(room));
    // La tarjeta marcada como verdad queda en verde y las mentiras en rojo
    const statementInput = (i, placeholder) => `
      <div class="statement-input ${i === 0 ? "is-truth" : "is-lie"}" data-idx="${i}">
        <div class="statement-label">
          <span>Afirmación ${"ABC"[i]}</span>
          <button type="button" class="truth-toggle" data-action="pick-truth" data-idx="${i}">${i === 0 ? "✅ Verdad" : "❌ Mentira"}</button>
        </div>
        <input type="text" class="input-field" id="txt-statement-${i}" maxlength="120" placeholder="${placeholder}">
      </div>`;
    ensurePanel(
      `tres|${room.gameId}|write|${submitted}`,
      `
      <div class="room-box inner">
        <h3 class="panel-title">2 mentiras y 1 verdad 🎭</h3>
        <p class="panel-desc">Escribe 3 cosas sobre ti: 2 mentiras creíbles y <strong>1 verdad</strong>. Toca el botón de la afirmación que es verdad.</p>
        ${submitted
          ? `<div class="voted-status">✓ Tus afirmaciones están guardadas</div>`
          : `${statementInput(0, "Ej: Me rompí el brazo saltando en paracaídas")}
             ${statementInput(1, "Ej: Fui extra en un comercial de televisión")}
             ${statementInput(2, "Ej: Le tengo fobia a las aceitunas")}
             <button type="button" class="btn btn-purple btn-block" data-action="submit-tres">🔒 Guardar mis afirmaciones</button>`}
        <div class="progress-line" id="g-progress"></div>
      </div>`
    );
    const everyoneWrote = allDone(w.subs.length, players.length);
    $("g-progress").textContent = `✍️ ${doneCountShown(w, w.subs.length, players.length)} de ${players.length} están listos`;
    paint($("game-host-bar"), host
      ? hostButtons([w.subs.length ? waitingButton(everyoneWrote, w.subs.length, players.length, "tres-start-vote", "🎯 Empezar a adivinar", room) : { action: "tres-start-vote", label: "⏳ Esperando al primero", disabled: true }])
      : waitNote(w, "empiece"));
    return;
  }

  if (room.phase === "end") {
    renderEndPanel(w, "¡Ya jugaron todos!", "tres-restart");
    return;
  }

  const current = room.current || {};
  const isMine = current.playerId === profile.playerId;
  $("game-status").textContent = `Turno ${room.pos + 1} de ${room.order.length}`;
  ensurePanel(
    `tres|${room.gameId}|${room.round}|${room.phase}`,
    `
    <div class="center">
      <span class="eyebrow">Turno de</span>
      <div class="speaker-name">${current.avatar || "👤"} ${escapeHtml(current.name || "")}</div>
      <p class="panel-desc">${isMine ? "🤫 El grupo está adivinando cuál es tu verdad. ¡Pon cara de póker!" : "¿Cuál de estas 3 es la <strong>única verdad</strong>?"}</p>
    </div>
    <div id="g-vote-area"></div>
    <div class="progress-line" id="g-progress"></div>
    <div id="g-results"></div>`
  );

  const voters = players.filter((p) => p.id !== current.playerId);
  const votes = w.votes;
  const myVote = getMyVote(room);
  const revealed = room.phase === "results" && room.realIdx !== null && room.realIdx !== undefined;
  const statements = current.statements || [];

  if (revealed) {
    const correct = votes.filter((v) => v.value === room.realIdx).length;
    paint($("g-vote-area"), `<div class="statement-list">${statements
      .map((s, i) => {
        const count = votes.filter((v) => v.value === i).length;
        return `<div class="statement-result ${i === room.realIdx ? "is-true" : "is-false"}">
          <span><strong>${"ABC"[i]}:</strong> ${escapeHtml(s)}</span>
          <span class="statement-meta">${i === room.realIdx ? "✓ VERDAD" : "✗ Mentira"} · ${count} ${count === 1 ? "voto" : "votos"}</span>
        </div>`;
      })
      .join("")}</div>`);
    paint($("g-results"), `<div class="results-headline">${correct} de ${votes.length} adivinaron 🎯</div>`);
  } else if (isMine) {
    paint($("g-vote-area"), `<div class="statement-list">${statements.map((s, i) => `<div class="statement-result"><strong>${"ABC"[i]}:</strong> ${escapeHtml(s)}</div>`).join("")}</div>`);
    paint($("g-results"), "");
  } else if (myVote) {
    paint($("g-vote-area"), votedHtml(myVote));
    paint($("g-results"), "");
  } else {
    paint($("g-vote-area"), voteButtonsHtml(
      statements.map((s, i) => ({ value: i, label: `${"ABC"[i]}: ${s}`, html: `<span class="opt-letter">${"ABC"[i]}</span> ${escapeHtml(s)}`, cls: "option" }))
    ));
    paint($("g-results"), "");
  }
  $("g-progress").textContent = revealed ? "" : `🗳️ ${doneCountShown(w, votes.length, voters.length)} de ${voters.length} votaron`;

  const isLast = room.pos + 1 >= room.order.length;
  const everyoneVoted = voters.length === 0 || allDone(votes.length, voters.length);
  paint($("game-host-bar"), host
    ? hostButtons(
        revealed
          ? [{ action: "tres-next", label: isLast ? "Terminar ➔" : "Siguiente jugador ➔" }]
          : [revealOrNext(false, everyoneVoted, votes.length, voters.length, "tres-reveal", "🎉 Revelar la verdad")]
      )
    : (revealed ? hostTurnNote(w, "pase al siguiente turno") : waitNote(w, "revele la verdad")));
}

async function submitTres() {
  const w = roomWatcher;
  const room = w.room;
  const statements = [0, 1, 2].map((i) => $(`txt-statement-${i}`).value.trim());
  if (statements.some((s) => !s)) {
    showToast("Completa las 3 afirmaciones", "⚠️");
    return;
  }
  const realIdx = parseInt(document.querySelector(".statement-input.is-truth")?.dataset.idx || "0", 10);
  try {
    await setDoc(doc(db, "salas", w.code, `s_${room.gameId}`, profile.playerId), {
      name: profile.name,
      avatar: profile.avatar,
      statements,
      realIdx,
    });
    store("session", submissionKey(room), "1");
    markStepDone();
    renderGame(w);
  } catch (err) {
    showToast("No se pudo guardar: " + friendlyError(err), "❌");
  }
}

function pickTruth(btn) {
  const idx = btn.dataset.idx;
  document.querySelectorAll(".statement-input[data-idx]").forEach((card) => {
    const isTruth = card.dataset.idx === idx;
    card.classList.toggle("is-truth", isTruth);
    card.classList.toggle("is-lie", !isTruth);
    card.querySelector(".truth-toggle").textContent = isTruth ? "✅ Verdad" : "❌ Mentira";
  });
}

function tresCurrentFor(sub) {
  return { playerId: sub.id, name: sub.name, avatar: sub.avatar || "👤", statements: sub.statements };
}

// ---------- Respuestas en sincronía ----------
function duoAnswerKey(room) {
  return `rh_d_${roomWatcher.code}_${room.gameId}_${room.round}`;
}

// Opciones para responder: solo las preguntas abiertas llevan texto libre
function duoAnswerOptions(info, players) {
  if (info.type === "experience") return info.options.map((label, i) => ({ label, cls: `option exp-${i}`, html: label }));
  if (info.type === "yesno") return info.labels.map((label, i) => ({ label, cls: `big ${i === 0 ? "yes" : "no"}`, html: label }));
  if (info.type === "choice") {
    const cls = info.options.length > 2 ? "option compact" : "option";
    return info.options.map((opt, i) => ({ label: opt, cls, html: `<span class="opt-letter">${optionLetter(i)}</span> ${escapeHtml(opt)}` }));
  }
  if (info.type === "suspect") return players.map((p) => ({ label: p.name, cls: "", html: `<span class="vote-avatar">${p.avatar || "👤"}</span> ${escapeHtml(p.name)}` }));
  return null;
}

function duoRevealHtml(answers, info) {
  if (answers.length === 0) return `<p class="muted-small center">Nadie respondió esta pregunta.</p>`;
  if (info.type === "open") {
    return `<div class="answers-grid">${answers
      .map((a) => `<div class="answer-card"><span class="eyebrow">${a.avatar || "👤"} ${escapeHtml(a.name)}</span><p>${escapeHtml(a.answer)}</p></div>`)
      .join("")}</div>`;
  }
  // Con alternativas se agrupa quién eligió qué, para ver en qué coinciden
  const groups = new Map();
  answers.forEach((a) => groups.set(a.answer, [...(groups.get(a.answer) || []), a]));
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const headline = answers.length === 2
    ? (sorted.length === 1 ? "💯 ¡Coinciden!" : "🔀 Respondieron distinto")
    : sorted.length === 1 ? "💯 ¡Todos respondieron lo mismo!" : `🔀 ${sorted.length} respuestas distintas`;
  return `
    <div class="results-headline">${headline}</div>
    <div class="results-bars-list">
      ${sorted
        .map(([answer, people]) => `
          <div class="result-row">
            <div class="result-row-head"><span>${escapeHtml(answer)}</span><strong>${people.length} de ${answers.length}</strong></div>
            <div class="answer-people">${people.map((p) => `<span class="player-chip">${p.avatar || "👤"} ${escapeHtml(p.name)}</span>`).join("")}</div>
          </div>`)
        .join("")}
    </div>`;
}

function renderDuo(w) {
  const room = w.room;
  const players = activePlayers(w.players);
  const question = room.deck[room.pos] || "";
  const info = classifyGroupQuestion(question);
  const nivel = questionLevel(question, room.category);
  const answered = !!load("session", duoAnswerKey(room));
  const answers = w.answers;
  const everyoneAnswered = allDone(answers.length, players.length);
  const revealed = room.phase === "reveal";
  const options = duoAnswerOptions(info, players);

  $("game-status").textContent = `Pregunta ${room.round + 1}`;
  ensurePanel(
    `duo|${room.gameId}|${room.round}|${answered}|${revealed}|${info.type === "suspect" ? players.length : ""}`,
    `
    <div class="question-hero ${nivel ? (nivel.cls ?? `lvl-${nivel.lvl}`) : ""}" data-deck="${escapeAttr(room.category || "")}">
      ${nivel ? `<span class="level-badge">${nivel.icon} ${nivel.title}</span>` : ""}
      <span class="type-badge">${room.dynamicKey === "secretos_pareja" ? "💞 Responden los dos en secreto" : "⚡ Todos responden en secreto"}</span>
      <p class="question-hero-text">${escapeHtml(questionText(question))}</p>
    </div>
    ${revealed ? `<div id="g-results"></div>`
      : answered ? `<div class="waiting"><div class="waiting-icon">🔐</div><p>Respuesta guardada. Se revelan todas cuando el resto termine.</p></div>`
      : options ? `<div class="voting-options-grid">${options
          .map((o) => `<button type="button" class="vote-btn ${o.cls}" data-duo="${escapeAttr(o.label)}">${o.html}</button>`)
          .join("")}</div>`
      : `<div class="join-row">
           <input type="text" class="input-field" id="txt-duo-answer" maxlength="120" placeholder="Tu respuesta...">
           <button type="button" class="btn btn-purple" data-action="submit-duo">🔒 Listo</button>
         </div>`}
    <div class="progress-line" id="g-progress"></div>`
  );

  $("g-progress").textContent = revealed ? "" : `🔐 ${doneCountShown(w, answers.length, players.length)} de ${players.length} respondieron`;
  if (revealed) paint($("g-results"), duoRevealHtml(answers, info));

  paint($("game-host-bar"), isHost()
    ? hostButtons([
        revealOrNext(revealed, everyoneAnswered, answers.length, players.length, "duo-reveal", "👀 Revelar respuestas", "duo-next", "Siguiente pregunta ➔"),
        ...(revealed ? [] : [{ ...SKIP_BUTTON, action: "duo-next" }]),
      ])
    : (revealed ? hostTurnNote(w, "pase a la siguiente pregunta") : waitNote(w, "revele las respuestas")));
}

async function submitDuo(presetAnswer) {
  const w = roomWatcher;
  const room = w.room;
  const answer = typeof presetAnswer === "string" ? presetAnswer : $("txt-duo-answer")?.value.trim();
  if (!answer) {
    showToast("Escribe tu respuesta primero", "✍️");
    return;
  }
  try {
    await setDoc(doc(db, "salas", w.code, `d_${room.gameId}_${room.round}`, profile.playerId), {
      name: profile.name,
      avatar: profile.avatar,
      answer,
    });
    store("session", duoAnswerKey(room), "1");
    markStepDone();
    renderGame(w);
  } catch (err) {
    showToast("No se pudo enviar: " + friendlyError(err), "❌");
  }
}

// ---------- Para cada persona (carteles, profesión, aprender, regalo, agradecimientos) ----------
// Paso 1: cada jugador completa algo para cada uno de los demás y presiona Finalizar.
// Paso 2: se revisa persona por persona. Lo que se escribe se guarda sin nombre de quién lo dio.
function personaVariant(room) {
  return PERSONA_VARIANTS.find((v) => v.key === room.variant) || PERSONA_VARIANTS[0];
}

function personaStartFields(w, variant = setup.variant) {
  const participants = activePlayers(w.players).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar || "👤" }));
  return {
    phase: "write",
    variant,
    participants,
    hands: variant === "carteles" ? dealCartelHands(participants) : {},
  };
}

function personaDraftKey(room) {
  return `rh_p_${roomWatcher.code}_${room.gameId}`;
}

function loadPersonaDraft(room) {
  try { return JSON.parse(load("session", personaDraftKey(room)) || "{}"); } catch { return {}; }
}

function savePersonaDraft(room, draft) {
  store("session", personaDraftKey(room), JSON.stringify(draft));
}

function personaFormHtml(room, v, others) {
  const draft = loadPersonaDraft(room);
  const blocks = others
    .map((p) => {
      const d = draft[p.id] || {};
      let body;
      if (v.key === "carteles") {
        body = `<div class="cartel-grid" data-pid="${escapeAttr(p.id)}"></div>`;
      } else {
        const a = v.fieldA.long
          ? `<textarea class="input-field" rows="2" maxlength="200" data-pid="${escapeAttr(p.id)}" data-field="a" placeholder="${escapeAttr(v.fieldA.placeholder)}">${escapeHtml(d.a || "")}</textarea>`
          : `<input type="text" class="input-field" maxlength="80" data-pid="${escapeAttr(p.id)}" data-field="a" placeholder="${escapeAttr(v.fieldA.placeholder)}" value="${escapeAttr(d.a || "")}">`;
        const suggest = v.suggest ? `<button type="button" class="btn btn-secondary btn-sm" data-action="suggest-prof" data-pid="${escapeAttr(p.id)}">🎲 Sugerir</button>` : "";
        const b = v.fieldB
          ? `<label class="persona-field-label">${v.fieldB.label}</label>
             <input type="text" class="input-field" maxlength="160" data-pid="${escapeAttr(p.id)}" data-field="b" placeholder="${escapeAttr(v.fieldB.placeholder)}" value="${escapeAttr(d.b || "")}">`
          : "";
        body = `<label class="persona-field-label">${v.fieldA.label}</label>
          <div class="${suggest ? "join-row tight" : ""}">${a}${suggest}</div>${b}`;
      }
      return `<div class="persona-block"><div class="persona-name">${p.avatar} ${escapeHtml(p.name)}</div>${body}</div>`;
    })
    .join("");
  return `
    <div class="room-box inner">
      <h3 class="panel-title">${v.icon} ${v.title}</h3>
      <p class="panel-desc">${v.instructions}</p>
      <div class="notice notice-safe">🛡️ Anónimo: nadie sabrá qué le diste a quién.</div>
      ${blocks}
      <button type="button" class="btn btn-purple btn-block" data-action="persona-finish">✅ Finalizar</button>
      <p class="muted-small center">Puedes cambiar todo hasta que presiones Finalizar.</p>
    </div>`;
}

// Cada cartel solo se puede usar una vez: los ya asignados a otra persona aparecen desactivados
function refreshCartelChips(room) {
  const hand = room.hands?.[profile.playerId] || [];
  const draft = loadPersonaDraft(room);
  const used = new Map(Object.entries(draft).map(([pid, d]) => [d.card, pid]));
  document.querySelectorAll(".cartel-grid[data-pid]").forEach((grid) => {
    const pid = grid.dataset.pid;
    grid.innerHTML = hand
      .map((card) => {
        const owner = used.get(card);
        const selected = owner === pid;
        const taken = owner && !selected;
        return `<button type="button" class="cartel-chip ${selected ? "selected" : ""}" data-cartel="${escapeAttr(card)}" data-pid="${escapeAttr(pid)}" ${taken ? "disabled" : ""}>${escapeHtml(card)}</button>`;
      })
      .join("");
  });
}

function personaDoneCount(w) {
  const room = w.room;
  const activeIds = new Set(activePlayers(w.players).map((p) => p.id));
  const expected = (room.participants || []).filter((p) => activeIds.has(p.id));
  const done = expected.filter((p) => w.players.find((x) => x.id === p.id)?.doneFor === `${room.gameId}:write`);
  return { done: done.length, expected: expected.length };
}

function giftHtml(v, item, { hidden, hostCanHide }) {
  if (hidden) return `<div class="gift-card is-hidden">🙈 Mensaje oculto por el anfitrión</div>`;
  let body;
  if (v.key === "profesion") body = `<strong>💼 ${escapeHtml(item.text)}</strong>${item.extra ? `<p>${escapeHtml(item.extra)}</p>` : ""}`;
  else if (v.key === "regalo") body = `<strong>🎁 ${escapeHtml(item.text)}</strong>${item.extra ? `<p>${escapeHtml(item.extra)}</p>` : ""}`;
  else body = `<p>${escapeHtml(item.text)}</p>`;
  const hide = hostCanHide ? `<button type="button" class="gift-hide" data-hide="${escapeAttr(item.id)}" title="Ocultar para todos">🙈 Ocultar</button>` : "";
  return `<div class="gift-card">${body}${hide}</div>`;
}

// Lo que recibió la persona en pantalla: los carteles de una vez, los textos uno por uno
function personaRevealHtml(w, { hostCanHide = false } = {}) {
  const room = w.room;
  const v = personaVariant(room);
  const currentId = room.order[room.pos];
  const items = w.gifts.filter((g) => g.to === currentId).sort((a, b) => a.id.localeCompare(b.id));
  if (v.key === "carteles") {
    return {
      total: items.length,
      html: `<div class="cartel-reveal">${items.map((g) => `<span class="cartel-chip big">${escapeHtml(g.text)}</span>`).join("")}</div>`,
    };
  }
  const hidden = new Set(room.hidden || []);
  const visible = items.slice(0, room.shown || 0);
  return {
    total: items.length,
    shown: visible.length,
    html: `<div class="gift-list">${visible.map((item) => giftHtml(v, item, { hidden: hidden.has(item.id), hostCanHide })).join("")}</div>`,
  };
}

function renderPersona(w) {
  const room = w.room;
  const v = personaVariant(room);
  const host = isHost();
  const participants = room.participants || [];

  if (room.phase === "write") {
    $("game-status").textContent = `${v.icon} ${v.title} · Dedica algo a cada persona`;
    const me = participants.find((p) => p.id === profile.playerId);
    const submitted = !!load("session", submissionKey(room));
    const { done, expected } = personaDoneCount(w);
    if (!me) {
      ensurePanel(`persona|${room.gameId}|spectator`, `<div class="waiting"><div class="waiting-icon">👀</div><p>Entraste cuando el juego ya había empezado. Podrás jugar en la próxima ronda.</p></div>`);
    } else if (submitted) {
      ensurePanel(`persona|${room.gameId}|write|done`, `<div class="room-box inner"><h3 class="panel-title">${v.icon} ${v.title}</h3><div class="voted-status">✓ Enviado. Esperando al resto...</div></div>`);
    } else {
      const fresh = ensurePanel(`persona|${room.gameId}|write`, personaFormHtml(room, v, participants.filter((p) => p.id !== me.id)));
      if (fresh && v.key === "carteles") refreshCartelChips(room);
    }
    const everyone = allDone(done, expected);
    paint($("game-host-bar"), host
      ? hostButtons([done ? waitingButton(everyone, done, expected, "persona-start-reveal", "▶️ Comenzar ronda", room) : { action: "persona-start-reveal", label: "⏳ Esperando al primero", disabled: true }])
      : waitNote(w, "comience la ronda"));
    return;
  }

  if (room.phase === "end") {
    renderEndPanel(w, "¡Ya pasaron todos! 🎉", "persona-restart");
    return;
  }

  // Ronda: una persona a la vez
  const currentId = room.order[room.pos];
  const person = participants.find((p) => p.id === currentId) || {};
  const isMe = currentId === profile.playerId;
  $("game-status").textContent = `${v.icon} ${v.title} · Persona ${room.pos + 1} de ${room.order.length}`;
  ensurePanel(
    `persona|${room.gameId}|reveal|${room.pos}`,
    `<div class="persona-hero ${isMe ? "is-me" : ""}">
       <span class="eyebrow">${v.revealTitle}</span>
       <div class="speaker-name">${person.avatar || "👤"} ${escapeHtml(person.name || "")}</div>
       ${isMe ? "<p>¡Eres tú! 🙈</p>" : ""}
     </div>
     <div id="g-results"></div>
     <div class="progress-line" id="g-progress"></div>`
  );
  const reveal = personaRevealHtml(w, { hostCanHide: host });
  paint($("g-results"), reveal.html);
  const isCards = v.key === "carteles";
  $("g-progress").textContent = isCards ? "" : `💬 ${reveal.shown} de ${reveal.total} mensajes`;
  const isLast = room.pos + 1 >= room.order.length;
  const moreMessages = !isCards && reveal.shown < reveal.total;
  paint($("game-host-bar"), host
    ? hostButtons([
        moreMessages
          ? { action: "persona-next-msg", label: `💬 Siguiente mensaje (${reveal.shown + 1} de ${reveal.total})`, cls: "btn-purple" }
          : { action: "persona-next-person", label: isLast ? "Terminar ➔" : "Siguiente persona ➔" },
      ])
    : hostTurnNote(w, moreMessages ? "muestre el siguiente mensaje" : "pase a la siguiente persona"));
}

function handlePersonaClick(e) {
  const room = roomWatcher?.room;
  if (!room || room.mode !== "persona") return false;

  const chip = e.target.closest(".cartel-chip[data-cartel]");
  if (chip && !chip.disabled) {
    const draft = loadPersonaDraft(room);
    const pid = chip.dataset.pid;
    const card = chip.dataset.cartel;
    draft[pid] = draft[pid]?.card === card ? {} : { card };
    savePersonaDraft(room, draft);
    refreshCartelChips(room);
    return true;
  }

  const suggest = e.target.closest('[data-action="suggest-prof"]');
  if (suggest) {
    const input = document.querySelector(`[data-pid="${CSS.escape(suggest.dataset.pid)}"][data-field="a"]`);
    const current = input.value;
    const options = PROFESIONES.filter((prof) => prof !== current);
    input.value = options[Math.floor(Math.random() * options.length)];
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }

  const hide = e.target.closest("[data-hide]");
  if (hide && isHost()) {
    hostUpdate({ hidden: [...new Set([...(room.hidden || []), hide.dataset.hide])] });
    return true;
  }

  if (e.target.closest('[data-action="persona-finish"]')) {
    finishPersona();
    return true;
  }
  return false;
}

function handlePersonaInput(e) {
  const field = e.target.closest("[data-field][data-pid]");
  const room = roomWatcher?.room;
  if (!field || !room || room.mode !== "persona") return;
  const draft = loadPersonaDraft(room);
  draft[field.dataset.pid] = { ...(draft[field.dataset.pid] || {}), [field.dataset.field]: field.value };
  savePersonaDraft(room, draft);
}

async function finishPersona() {
  const w = roomWatcher;
  const room = w.room;
  const v = personaVariant(room);
  const others = (room.participants || []).filter((p) => p.id !== profile.playerId);
  const draft = loadPersonaDraft(room);

  const missing = others.filter((p) => {
    const d = draft[p.id] || {};
    if (v.key === "carteles") return !d.card;
    return !(d.a || "").trim() || (v.fieldB && !(d.b || "").trim());
  });
  if (missing.length) {
    showToast(`Te falta completar: ${missing.map((p) => p.name).join(", ")}`, "✍️");
    return;
  }

  const btn = document.querySelector('[data-action="persona-finish"]');
  if (btn) btn.disabled = true;
  try {
    await Promise.all(
      others.map((p) => {
        const d = draft[p.id];
        const data = v.key === "carteles" ? { to: p.id, text: d.card } : { to: p.id, text: d.a.trim(), extra: (d.b || "").trim() };
        return setDoc(doc(db, "salas", w.code, `a_${room.gameId}`, randomId(16)), data);
      })
    );
    store("session", submissionKey(room), "1");
    markStepDone();
    renderGame(w);
    showToast("¡Listo! Esperando al resto", "✅");
  } catch (err) {
    if (btn) btn.disabled = false;
    showToast("No se pudo enviar: " + friendlyError(err), "❌");
  }
}

// ---------- Muro anónimo ----------
const WALL_COLORS = ["color-yellow", "color-pink", "color-cyan", "color-green", "color-orange"];

function wallNotesHtml(notes) {
  if (notes.length === 0) return `<p class="muted-small center">El muro está vacío. ¡Escribe lo primero!</p>`;
  return notes
    .map((n) => {
      const rot = ((n.id.charCodeAt(0) % 7) - 3) * 0.8;
      return `<div class="wall-note ${WALL_COLORS.includes(n.color) ? n.color : "color-yellow"}" style="--rot:${rot}deg">${escapeHtml(n.text)}</div>`;
    })
    .join("");
}

function renderMuro(w) {
  $("game-status").textContent = `${w.muro.length} ${w.muro.length === 1 ? "mensaje" : "mensajes"} en el muro`;
  ensurePanel(
    `muro|${w.room.gameId}`,
    `
    <div class="room-box inner">
      <h3 class="panel-title">Escribe en el muro ✍️</h3>
      <div class="notice notice-safe">🛡️ 100% anónimo: tu nombre no se guarda en ningún lado.</div>
      <div class="join-row">
        <input type="text" class="input-field" id="input-muro-note" maxlength="140" placeholder="Un saludo, un desahogo, un piropo secreto...">
        <button type="button" class="btn btn-primary" data-action="post-muro">Publicar</button>
      </div>
    </div>
    <div class="wall-container" id="muro-notes-wall"></div>`
  );
  paint($("muro-notes-wall"), wallNotesHtml(w.muro));
  paint($("game-host-bar"), "");
}

async function postMuroNote() {
  const input = $("input-muro-note");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  try {
    await addDoc(collection(db, "salas", roomWatcher.code, "muro"), {
      text,
      color: WALL_COLORS[Math.floor(Math.random() * WALL_COLORS.length)],
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    input.value = text;
    showToast("No se pudo publicar: " + friendlyError(err), "❌");
  }
}

// ---------- Pantalla final (confesiones / 2 mentiras) ----------
function renderEndPanel(w, title, restartAction) {
  $("game-status").textContent = "Fin de la ronda";
  const turns = w.room.order?.length || 0;
  ensurePanel(
    `end|${w.room.gameId}`,
    `<div class="summary">
       <div class="reveal-headline">${title}</div>
       ${turns ? `<p class="reveal-sub">${turns} ${turns === 1 ? "turno jugado" : "turnos jugados"} · ${activePlayers(w.players).length} personas</p>` : ""}
     </div>`
  );
  paint($("game-host-bar"), isHost()
    ? hostButtons([
        { action: restartAction, label: "🔁 Otra ronda", cls: "btn-purple" },
        { action: "end-game", label: "Elegir otro juego", cls: "btn-secondary" },
      ])
    : hostTurnNote(w, "elija si juegan otra ronda"));
}

// ---------- Acciones del anfitrión ----------
const HOST_ACTIONS = {
  "next-question": () => {
    const r = roomWatcher.room;
    markPlayed(r);
    return hostUpdate({
      pos: (r.pos + 1) % r.deck.length,
      round: r.round + 1,
      phase: "vote",
      speaker: pickSpeaker(roomWatcher.players, r.speaker?.id),
    });
  },

  "reroll-speaker": () => hostUpdate({ speaker: pickSpeaker(roomWatcher.players, roomWatcher.room.speaker?.id) }),

  "conf-start-vote": () => {
    const subs = shuffleArray(roomWatcher.subs);
    if (subs.length === 0) return;
    return hostUpdate({
      phase: "vote",
      order: subs.map((s) => s.id),
      pos: 0,
      round: roomWatcher.room.round + 1,
      current: { text: subs[0].text },
      currentAuthor: null,
    });
  },

  "show-results": () => {
    const w = roomWatcher;
    const r = w.room;
    const players = activePlayers(w.players);
    const open = r.mode === "preguntas" && classifyGroupQuestion(r.deck[r.pos], r.category).type === "open";
    const expected = open ? openVoters(r, players).length : players.length;
    if (!doneOrForced(w.votes.length, expected)) return;
    const fields = { phase: "results", revealed: (r.revealed || 0) + 1 };
    const highlight = r.mode === "preguntas" ? resultHighlight(r, w.votes, players) : null;
    if (highlight) fields.highlights = [...(r.highlights || []), highlight].slice(-40);
    return hostUpdate(fields);
  },

  "open-rate": () => hostUpdate({ phase: "rate" }),
  "show-summary": () => {
    markPlayed(roomWatcher.room);
    return hostUpdate({ phase: "summary" });
  },

  "duo-reveal": () => {
    const w = roomWatcher;
    if (!doneOrForced(w.answers.length, activePlayers(w.players).length)) return;
    return hostUpdate({ phase: "reveal" });
  },

  "conf-show-results": () => {
    const w = roomWatcher;
    if (!doneOrForced(w.votes.length, activePlayers(w.players).length)) return;
    return hostUpdate({ phase: "results" });
  },

  "conf-reveal": () => {
    const r = roomWatcher.room;
    const sub = roomWatcher.subs.find((s) => s.id === r.order[r.pos]);
    return hostUpdate({ currentAuthor: sub?.authorName || "Anónimo" });
  },

  "conf-next": () => {
    const r = roomWatcher.room;
    const nextPos = r.pos + 1;
    if (nextPos >= r.order.length) return hostUpdate({ phase: "end" });
    const sub = roomWatcher.subs.find((s) => s.id === r.order[nextPos]);
    return hostUpdate({ phase: "vote", pos: nextPos, round: r.round + 1, current: { text: sub?.text || "" }, currentAuthor: null });
  },

  "conf-restart": () => hostUpdate({ ...gameResetFields(), phase: "write", gameId: randomId(6) }),

  "tres-start-vote": () => {
    const subs = shuffleArray(roomWatcher.subs);
    if (subs.length === 0) return;
    return hostUpdate({
      phase: "vote",
      order: subs.map((s) => s.id),
      pos: 0,
      round: roomWatcher.room.round + 1,
      current: tresCurrentFor(subs[0]),
      realIdx: null,
    });
  },

  "tres-reveal": () => {
    const r = roomWatcher.room;
    const sub = roomWatcher.subs.find((s) => s.id === r.current?.playerId);
    return hostUpdate({ phase: "results", realIdx: sub?.realIdx ?? 0 });
  },

  "tres-next": () => {
    const r = roomWatcher.room;
    const nextPos = r.pos + 1;
    if (nextPos >= r.order.length) return hostUpdate({ phase: "end" });
    const sub = roomWatcher.subs.find((s) => s.id === r.order[nextPos]);
    if (!sub) return hostUpdate({ phase: "end" });
    return hostUpdate({ phase: "vote", pos: nextPos, round: r.round + 1, current: tresCurrentFor(sub), realIdx: null });
  },

  "tres-restart": () => hostUpdate({ ...gameResetFields(), phase: "write", gameId: randomId(6) }),

  "duo-next": () => {
    const r = roomWatcher.room;
    return hostUpdate({ pos: (r.pos + 1) % r.deck.length, round: r.round + 1, phase: "answer" });
  },

  "persona-start-reveal": () => {
    const w = roomWatcher;
    const { done, expected } = personaDoneCount(w);
    if (done === 0 || !doneOrForced(done, expected)) return;
    return hostUpdate({ phase: "reveal", order: shuffleArray(w.room.participants.map((p) => p.id)), pos: 0, shown: 0, hidden: [] });
  },

  "persona-next-msg": () => hostUpdate({ shown: (roomWatcher.room.shown || 0) + 1 }),

  "persona-next-person": () => {
    const r = roomWatcher.room;
    return r.pos + 1 >= r.order.length ? hostUpdate({ phase: "end" }) : hostUpdate({ pos: r.pos + 1, shown: 0 });
  },

  "persona-restart": () => hostUpdate({ ...gameResetFields(), ...personaStartFields(roomWatcher, roomWatcher.room.variant), gameId: randomId(6) }),

  "end-game": () => hostUpdate({ state: "lobby", ...gameResetFields() }),
};

$("game-host-bar").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-host]");
  if (!btn || btn.disabled || justChanged()) return;
  btn.disabled = true;
  Promise.resolve(HOST_ACTIONS[btn.dataset.host]?.()).finally(() => { btn.disabled = false; });
});

$("game-panel").addEventListener("input", handlePersonaInput);

$("game-panel").addEventListener("click", (e) => {
  if (handlePersonaClick(e)) return;
  const voteBtn = e.target.closest(".vote-btn[data-vote]");
  if (voteBtn) {
    if (justChanged()) return;
    handleVoteClick(voteBtn);
    return;
  }
  const duoBtn = e.target.closest(".vote-btn[data-duo]");
  if (duoBtn) {
    if (justChanged()) return;
    submitDuo(duoBtn.dataset.duo);
    return;
  }
  const actionBtn = e.target.closest("[data-action]");
  if (!actionBtn) return;
  const actions = { "submit-confession": submitConfession, "submit-tres": submitTres, "submit-duo": () => submitDuo(), "post-muro": postMuroNote, "pick-truth": pickTruth };
  actions[actionBtn.dataset.action]?.(actionBtn);
});

$("game-panel").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  if (e.target.id === "input-muro-note") postMuroNote();
  if (e.target.id === "txt-duo-answer") submitDuo();
});

$("btn-game-back").addEventListener("click", async () => {
  if (isHost()) {
    const r = roomWatcher?.room;
    const game = r?.gameId;
    const summary = r?.mode === "preguntas" && r.phase !== "summary" && (r.highlights || []).length > 0;
    const text = summary
      ? "¿Terminar este juego? Primero verán el resumen de la partida."
      : tr("¿Terminar este juego? Podrás elegir otro al tiro.", "¿Terminar este juego? Podrás elegir otro enseguida.");
    if (!(await askConfirm(text, "Terminar"))) return;
    const now = roomWatcher?.room;
    if (!isHost() || now?.state !== "playing" || now.gameId !== game) return;
    if (summary) hostUpdate({ phase: "summary" });
    else HOST_ACTIONS["end-game"]();
  } else if (await askConfirm("¿Salir de la sala?", "Salir")) {
    leaveRoom();
  }
});

// ==========================================
// 6. MODO TV / PROYECTOR
// ==========================================
// La TV solo proyecta una sala en vivo: código + QR para unirse y lo que pasa en la partida
const tv = { watcher: null };

function tvWatchRoom(code) {
  tv.watcher?.stop();
  $("tv-room-connect").hidden = true;
  $("tv-room-live").hidden = false;
  $("tv-code-cta").hidden = false;
  $("tv-room-code-display").textContent = code;
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(roomShareUrl(code))}&color=070a12&bgcolor=ffffff`;
  $("tv-qr-container").innerHTML = `<img src="${qrUrl}" alt="QR para unirse a la sala ${code}">`;
  tv.watcher = createRoomWatcher(code, renderTvRoom, () => {
    showToast(`La sala ${code} no existe`, "❌");
    tvDisconnect();
  });
}

function tvDisconnect() {
  tv.watcher?.stop();
  tv.watcher = null;
  $("tv-room-connect").hidden = false;
  $("tv-room-live").hidden = true;
  $("tv-code-cta").hidden = true;
}

// En la TV nunca se muestra quién escribió o votó algo, solo lo que ya es público en los celulares
function renderTvRoom(w) {
  const stage = { innerHTML: "" };
  renderTvStage(w, stage);
  const r = w.room;
  const el = $("tv-live-results");
  const key = r ? `${r.gameId}|${r.round}|${r.phase}|${r.pos}|${r.state}` : "";
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    el.classList.remove("settled");
    el.innerHTML = "";
    painted.delete(el);
  }
  paint(el, stage.innerHTML);
}

// Arma el contenido en "results" y renderTvRoom lo pinta solo si cambió
function renderTvStage(w, results) {
  const room = w.room;
  if (!room) return;
  if (room.state === "expired") {
    showToast(`La sala ${w.code} terminó`, "👋");
    tvDisconnect();
    $("input-tv-room-code").value = "";
    return;
  }
  const players = activePlayers(w.players);
  // En la sala de espera se ve quién está listo; durante la dinámica, quién ya participó
  paint($("tv-players-list"), room.state === "playing" && currentStep(room) ? playerStatusHtml(w) : playerChipsHtml(players, room.hostId, room.state === "playing" ? null : room));
  const status = $("tv-live-status");
  const headline = $("tv-main-headline");
  $("tv-room-live").classList.remove("lvl-1", "lvl-2", "lvl-3", "lvl-4", "lvl-5", "lvl-6");

  if (room.state !== "playing") {
    status.textContent = `${players.length} ${players.length === 1 ? "jugador conectado" : "jugadores conectados"}`;
    headline.textContent = "Escanea el QR o entra con el código para jugar";
    return;
  }

  const dyn = getDynamic(room.dynamicKey);
  status.textContent = `${dyn.icon} ${dyn.title}`;

  if (room.mode === "preguntas" && room.phase === "summary") {
    headline.textContent = "Resumen de la partida";
    results.innerHTML = summaryHtml(room.highlights || [], room.revealed || 0);
  } else if (room.mode === "preguntas") {
    const question = room.deck[room.pos] || "";
    const info = classifyGroupQuestion(question, room.category);
    headline.textContent = questionText(question);
    const nivel = questionLevel(question, room.category);
    if (nivel) {
      if (nivel.cls) $("tv-room-live").classList.add(nivel.cls);
      status.textContent = `${dyn.icon} ${dyn.title} · ${nivel.icon} ${nivel.title}`;
    }
    if (info.type === "open") {
      const sp = room.speaker;
      if (room.phase === "rate") {
        results.innerHTML = `<div class="results-headline">🗳️ ${w.votes.length} de ${openVoters(room, players).length} votaron la respuesta de ${escapeHtml(sp?.name || "")}</div>`;
      } else if (room.phase === "results" && w.votes.length) {
        results.innerHTML = `<div class="results-box">${ratingResultsHtml(w.votes, sp?.name)}</div>`;
      } else {
        results.innerHTML = sp ? `<div class="results-headline">🎤 Responde: ${sp.avatar} ${escapeHtml(sp.name)}</div>` : "";
      }
      return;
    }
    if (room.phase === "vote") {
      results.innerHTML = `<div class="results-headline">🗳️ ${w.votes.length} de ${players.length} votaron</div>`;
    } else if (w.votes.length) {
      const revealGender = !!room.settings?.revealGender;
      const html = info.type === "suspect" ? suspectResultsHtml(w.votes, w.players)
        : info.type === "choice" ? choiceResultsHtml(w.votes, info.options)
        : info.type === "experience" ? experienceResultsHtml(w.votes, revealGender)
        : yesNoResultsHtml(w.votes, info, revealGender);
      results.innerHTML = `<div class="results-box">${html}</div>`;
    }
  } else if (room.mode === "confesiones") {
    if (room.phase === "write") {
      headline.textContent = "Escriban su confesión en el celular 🤫";
      results.innerHTML = `<div class="results-headline">✍️ ${w.subs.length} de ${players.length} enviaron</div>`;
    } else if (room.phase === "end") {
      headline.textContent = "¡Se acabaron las confesiones! 🎉";
    } else {
      headline.textContent = `"${room.current?.text || ""}"`;
      const showResults = room.phase === "results";
      results.innerHTML = showResults && w.votes.length ? `<div class="results-box">${suspectResultsHtml(w.votes, w.players)}</div>` : `<div class="results-headline">🗳️ ${w.votes.length} de ${players.length} votaron</div>`;
      if (room.currentAuthor) results.innerHTML += `<div class="author-reveal"><span class="eyebrow">💥 Era de</span><div class="speaker-name">${escapeHtml(room.currentAuthor)}</div></div>`;
    }
  } else if (room.mode === "tres") {
    if (room.phase === "write") {
      headline.textContent = "Escriban 2 mentiras y 1 verdad 🎭";
      results.innerHTML = `<div class="results-headline">✍️ ${w.subs.length} de ${players.length} listos</div>`;
    } else if (room.phase === "end") {
      headline.textContent = "¡Ya jugaron todos! 🎉";
    } else {
      const c = room.current || {};
      headline.textContent = `${c.avatar || ""} ${c.name || ""}: ¿cuál es la verdad?`;
      const revealed = room.phase === "results";
      results.innerHTML = `<div class="statement-list">${(c.statements || [])
        .map((s, i) => `<div class="statement-result ${revealed ? (i === room.realIdx ? "is-true" : "is-false") : ""}"><strong>${"ABC"[i]}:</strong> ${escapeHtml(s)}</div>`)
        .join("")}</div>`;
    }
  } else if (room.mode === "duo") {
    const question = room.deck[room.pos] || "";
    headline.textContent = questionText(question);
    const revealed = room.phase === "reveal";
    results.innerHTML = revealed
      ? duoRevealHtml(w.answers, classifyGroupQuestion(question))
      : `<div class="results-headline">🔐 ${w.answers.length} de ${players.length} respondieron</div>`;
  } else if (room.mode === "persona") {
    const v = personaVariant(room);
    status.textContent = `${v.icon} ${v.title}`;
    if (room.phase === "write") {
      const { done, expected } = personaDoneCount(w);
      headline.textContent = "Cada uno está dedicando algo a los demás desde su celular ✍️";
      results.innerHTML = `<div class="results-headline">✅ ${done} de ${expected} finalizaron</div>`;
    } else if (room.phase === "end") {
      headline.textContent = "¡Ya pasaron todos! 🎉";
    } else {
      const person = (room.participants || []).find((p) => p.id === room.order[room.pos]) || {};
      headline.textContent = `${person.avatar || ""} ${person.name || ""}`;
      results.innerHTML = personaRevealHtml(w).html;
    }
  } else if (room.mode === "muro") {
    headline.textContent = "Muro anónimo 🧱";
    results.innerHTML = `<div class="wall-container">${wallNotesHtml(w.muro.slice(0, 24))}</div>`;
  }
}

$("btn-tv-watch-room").addEventListener("click", () => {
  const code = $("input-tv-room-code").value.trim().toUpperCase();
  if (code.length < 4) {
    showToast("Escribe el código de la sala", "⚠️");
    return;
  }
  tvWatchRoom(code);
});

$("input-tv-room-code").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("btn-tv-watch-room").click();
});

function openTv(code) {
  switchView("view-tv");
  if (code) tvWatchRoom(code);
}

$("btn-close-tv").addEventListener("click", () => {
  tvDisconnect();
  if (roomWatcher) {
    lastPanelKey = null;
    switchView(roomWatcher.room?.state === "playing" ? "view-game" : "view-lobby");
    onRoomUpdate(roomWatcher);
  } else {
    switchView("view-home");
  }
});

// ==========================================
// 7. PANEL DE ADMINISTRACIÓN (login con Google; los cambios son para todos)
// ==========================================
// Solo la cuenta ADMIN_EMAIL puede guardar: lo exigen también las reglas de Firestore.
let adminUser = null;
let adminEditingId = null;

function isAdminUser() {
  return adminUser?.email === ADMIN_EMAIL;
}

onAuthStateChanged(auth, (user) => {
  adminUser = user;
  renderAdminAccess();
});

function renderAdminAccess() {
  const allowed = isAdminUser();
  $("admin-login-box").hidden = allowed;
  $("admin-panel-box").hidden = !allowed;
  $("admin-not-allowed").hidden = !adminUser || allowed;
  $("btn-admin-login").hidden = !!adminUser && !allowed;
  $("lbl-admin-denied-email").textContent = adminUser?.email || "";
  if (!allowed) return;
  $("lbl-admin-email").textContent = adminUser.email;
  setupAdminSelectors();
  renderAdminForm();
  renderAdminQuestionsList();
}

function adminSignIn() {
  signInWithPopup(auth, new GoogleAuthProvider()).catch((err) => {
    if (err?.code !== "auth/popup-closed-by-user" && err?.code !== "auth/cancelled-popup-request") {
      showToast("No se pudo iniciar sesión: " + (err?.message || err), "❌");
    }
  });
}

$("btn-open-admin").addEventListener("click", () => $("modal-admin").classList.add("active"));
$("btn-close-admin").addEventListener("click", () => $("modal-admin").classList.remove("active"));
$("btn-admin-login").addEventListener("click", adminSignIn);
$("btn-admin-switch").addEventListener("click", () => signOut(auth).then(adminSignIn));
$("btn-admin-logout").addEventListener("click", () => signOut(auth));

function adminCategory() {
  return categories.find((c) => c.id === $("admin-select-category").value) || categories[0];
}

// Categorías que se editan con formato, nivel y tema (+18 y Trabajo)
function is18(cat) {
  return !!leveledDeck(cat?.id);
}

function fillAdminLevelSelectors(cat) {
  const deck = leveledDeck(cat?.id);
  if (!deck || $("admin-q-lvl").dataset.cat === cat.id) return;
  const levelOptions = deck.niveles.map((n) => `<option value="${n.lvl}">${n.icon} ${n.title}</option>`).join("");
  const temaOptions = deck.temas.map((t) => `<option value="${t.tema}">${t.icon} ${t.title}</option>`).join("");
  $("admin-q-lvl").innerHTML = levelOptions;
  $("admin-q-tema").innerHTML = temaOptions;
  $("admin-filter-lvl").innerHTML = `<option value="">Todos los niveles</option>${levelOptions}`;
  $("admin-filter-tema").innerHTML = `<option value="">Todos los temas</option>${temaOptions}`;
  $("admin-q-lvl").dataset.cat = cat.id;
}

function setupAdminSelectors() {
  const catSelect = $("admin-select-category");
  const previous = catSelect.value;
  catSelect.innerHTML = categories.map((c) => `<option value="${c.id}">${c.icono || "🧊"} ${escapeHtml(c.titulo)}</option>`).join("");
  if (previous) catSelect.value = previous;

  fillAdminLevelSelectors(adminCategory());
}

function renderAdminForm() {
  const cat = adminCategory();
  const editing = !!adminEditingId;
  $("lbl-admin-form-title").textContent = editing ? "✏️ Editando pregunta" : "➕ Agregar pregunta";
  $("btn-admin-save-question").textContent = editing ? "Guardar cambios" : "Agregar";
  $("btn-admin-cancel-edit").hidden = !editing;
  fillAdminLevelSelectors(cat);
  $("admin-18-fields").hidden = !is18(cat);
  $("admin-q-opts").hidden = !is18(cat) || $("admin-q-fmt").value !== "gusto";
  $("admin-form-hint").hidden = is18(cat);
  $("admin-filter-lvl").hidden = !is18(cat);
  $("admin-filter-tema").hidden = !is18(cat);
}

function resetAdminForm() {
  adminEditingId = null;
  $("admin-q-text").value = "";
  $("admin-q-opts").value = "";
  renderAdminForm();
}

function readAdminForm() {
  const text = $("admin-q-text").value.trim();
  if (!text) {
    showToast("Escribe la pregunta", "✍️");
    return null;
  }
  if (!is18(adminCategory())) return { t: text };
  const q = { t: text, fmt: $("admin-q-fmt").value, lvl: Number($("admin-q-lvl").value), tema: $("admin-q-tema").value };
  if (q.fmt === "gusto") {
    q.opts = $("admin-q-opts").value.split("|").map((o) => o.trim()).filter(Boolean);
    if (q.opts.length < 2) {
      showToast("Escribe al menos 2 opciones separadas por |", "⚠️");
      return null;
    }
  }
  return q;
}

async function saveBankPatch(mutate, okMessage) {
  const next = structuredClone({ deleted: bankPatch.deleted || [], edits: bankPatch.edits || {}, added: bankPatch.added || {} });
  mutate(next);
  try {
    await setDoc(BANK_DOC, { ...next, updatedAt: serverTimestamp() });
    showToast(okMessage, "☁️");
    return true;
  } catch (err) {
    showToast("No se pudo guardar: " + friendlyError(err), "❌");
    return false;
  }
}

function isAddedQuestion(cat, id) {
  return (bankPatch.added?.[cat.id] || []).some((q) => q.id === id);
}

$("admin-select-category").addEventListener("change", () => {
  resetAdminForm();
  renderAdminQuestionsList();
});
$("admin-q-fmt").addEventListener("change", renderAdminForm);
["admin-filter-text", "admin-filter-lvl", "admin-filter-tema"].forEach((id) => $(id).addEventListener("input", renderAdminQuestionsList));
$("btn-admin-cancel-edit").addEventListener("click", resetAdminForm);

$("btn-admin-save-question").addEventListener("click", async () => {
  const cat = adminCategory();
  const q = readAdminForm();
  if (!q) return;
  const editingId = adminEditingId;
  const ok = await saveBankPatch((patch) => {
    if (!editingId) {
      patch.added[cat.id] = [...(patch.added[cat.id] || []), { ...q, id: "a_" + randomId(8) }];
    } else if (isAddedQuestion(cat, editingId)) {
      patch.added[cat.id] = patch.added[cat.id].map((x) => (x.id === editingId ? { ...q, id: editingId } : x));
    } else {
      patch.edits[editingId] = { ...q, id: editingId };
    }
  }, editingId ? "Pregunta actualizada para todos" : "Pregunta agregada para todos");
  if (ok) resetAdminForm();
});

$("admin-questions-list").addEventListener("click", (e) => {
  const cat = adminCategory();
  const editBtn = e.target.closest("[data-edit]");
  const delBtn = e.target.closest("[data-del]");
  if (editBtn) {
    const q = cat.preguntas.find((x) => questionId(cat.id, x) === editBtn.dataset.edit);
    if (!q) return;
    adminEditingId = editBtn.dataset.edit;
    $("admin-q-text").value = typeof q === "string" ? q : q.t;
    if (is18(cat)) {
      $("admin-q-fmt").value = q.fmt || "exp";
      $("admin-q-lvl").value = String(q.lvl || 1);
      $("admin-q-tema").value = q.tema || leveledDeck(cat.id).temas[0].tema;
      $("admin-q-opts").value = (q.opts || []).join(" | ");
    }
    renderAdminForm();
    $("admin-form").scrollIntoView({ behavior: "smooth", block: "center" });
  } else if (delBtn && confirm("¿Eliminar esta pregunta para todos?")) {
    const id = delBtn.dataset.del;
    saveBankPatch((patch) => {
      if (isAddedQuestion(cat, id)) {
        patch.added[cat.id] = patch.added[cat.id].filter((x) => x.id !== id);
      } else if (!patch.deleted.includes(id)) {
        patch.deleted.push(id);
      }
      delete patch.edits[id];
    }, "Pregunta eliminada para todos");
    if (adminEditingId === id) resetAdminForm();
  }
});

function adminBadgesHtml(cat, q) {
  if (is18(cat)) {
    const deck = leveledDeck(cat.id);
    const nivel = deck.niveles.find((n) => n.lvl === q.lvl);
    const tema = deck.temas.find((t) => t.tema === q.tema);
    const opts = q.fmt === "gusto" ? `<span class="admin-badge">${(q.opts || []).map(escapeHtml).join(" · ")}</span>` : "";
    return `<span class="admin-badge">${nivel ? `${nivel.icon} ${nivel.title}` : "Sin nivel"}</span>
      <span class="admin-badge">${tema ? `${tema.icon} ${tema.title}` : "Sin tema"}</span>
      <span class="admin-badge">${FORMAT_LABELS[q.fmt] || "Sin formato"}</span>${opts}`;
  }
  const info = classifyGroupQuestion(q, cat.id);
  const label = { suspect: "👉 Votar por alguien", choice: "🅰️ Elegir opción", yesno: "🙋 Sí o No", open: "🎤 Responder", experience: "🔥 Experiencia" }[info.type];
  const opts = info.type === "choice" ? `<span class="admin-badge">${info.options.map(escapeHtml).join(" · ")}</span>` : "";
  return `<span class="admin-badge">${label}</span>${opts}`;
}

function renderAdminQuestionsList() {
  if (!isAdminUser()) return;
  const cat = adminCategory();
  if (!cat) return;
  const search = $("admin-filter-text").value.trim().toLowerCase();
  const lvl = is18(cat) ? $("admin-filter-lvl").value : "";
  const tema = is18(cat) ? $("admin-filter-tema").value : "";
  const edited = new Set(Object.keys(bankPatch.edits || {}));

  const rows = cat.preguntas.filter((q) => {
    if (search && !questionText(q).toLowerCase().includes(search)) return false;
    if (lvl && String(q.lvl) !== lvl) return false;
    if (tema && q.tema !== tema) return false;
    return true;
  });

  $("admin-questions-count").textContent = rows.length === cat.preguntas.length ? cat.preguntas.length : `${rows.length} de ${cat.preguntas.length}`;
  $("admin-questions-list").innerHTML = rows
    .map((q) => {
      const id = questionId(cat.id, q);
      const mark = isAddedQuestion(cat, id) ? `<span class="admin-badge is-new">Nueva</span>` : edited.has(id) ? `<span class="admin-badge is-edited">Editada</span>` : "";
      return `
      <div class="admin-list-item">
        <div class="admin-text">
          <span>${escapeHtml(questionText(q))}</span>
          <div class="admin-badges">${mark}${adminBadgesHtml(cat, q)}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" data-edit="${escapeAttr(id)}" title="Editar">✏️</button>
        <button type="button" class="btn btn-danger btn-xs" data-del="${escapeAttr(id)}" title="Eliminar">🗑️</button>
      </div>`;
    })
    .join("");
}

$("btn-admin-restore-defaults").addEventListener("click", () => {
  if (!confirm("¿Deshacer TODOS los cambios (borradas, editadas y agregadas) y volver a las preguntas oficiales para todos?")) return;
  saveBankPatch((patch) => {
    patch.deleted = [];
    patch.edits = {};
    patch.added = {};
  }, "Preguntas oficiales restauradas para todos");
  resetAdminForm();
});

// ==========================================
// 8. NAVEGACIÓN E INICIO
// ==========================================
function openLobby() {
  switchView(roomWatcher?.room?.state === "playing" ? "view-game" : "view-lobby");
  if (roomWatcher) {
    lastPanelKey = null;
    onRoomUpdate(roomWatcher);
  }
}

function onActivate(el, handler) {
  el.addEventListener("click", handler);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handler();
    }
  });
}

onActivate($("card-start-solo"), openSoloCategories);
onActivate($("card-start-multi"), openLobby);
onActivate($("card-start-tv"), () => openTv(roomWatcher?.code));
$("btn-open-tv-mode").addEventListener("click", () => openTv(roomWatcher?.code));
$("btn-brand-home").addEventListener("click", () => switchView("view-home"));
$("btn-back-lobby").addEventListener("click", () => switchView("view-home"));
$("footer-btn-solo").addEventListener("click", openSoloCategories);
$("footer-btn-multi").addEventListener("click", openLobby);
$("footer-btn-tv").addEventListener("click", () => openTv(roomWatcher?.code));

$("btn-fullscreen").addEventListener("click", () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
});

// Invitación por enlace (?room=CODIGO) o volver a la sala tras recargar la página
function showInviteForm(code) {
  switchView("view-lobby");
  $("invited-room-banner").hidden = false;
  $("lbl-invited-room-code").textContent = code;
  $("input-room-code").value = code;
  $("join-code-container").hidden = false;
  $("lobby-main-actions").hidden = true;
  setTimeout(() => $("input-player-name").focus(), 300);
}

async function rejoinSavedRoom(code) {
  const ok = await joinRoom(code, { silent: true });
  if (!ok) unstore("local", "rh_room");
  return ok;
}

// Invitación por enlace (?room=CODIGO) o volver a la sala tras recargar.
// Si el enlace es de otra sala y este celular sigue en una, se pregunta si quiere cambiarse.
async function restoreRoomFromUrlOrSession() {
  // Antes la sala se guardaba por pestaña; se migra a por dispositivo
  const legacyRoom = load("session", "rh_room");
  unstore("session", "rh_room");
  if (legacyRoom && !load("local", "rh_room")) store("local", "rh_room", legacyRoom);
  const invited = new URLSearchParams(window.location.search).get("room")?.trim().toUpperCase();
  const savedRoom = load("local", "rh_room");

  if (invited && savedRoom && savedRoom !== invited && profile.name) {
    const savedSnap = await getDoc(roomRef(savedRoom)).catch(() => null);
    const stillThere = !!savedSnap?.exists() && (await checkRoomAlive(savedRoom, savedSnap.data()).catch(() => false));
    if (stillThere) {
      $("lbl-switch-old-room").textContent = savedRoom;
      $("lbl-switch-new-room").textContent = invited;
      $("modal-switch-room").classList.add("active");
      $("btn-switch-room-yes").onclick = async () => {
        $("modal-switch-room").classList.remove("active");
        try { await leaveRoomByCode(savedRoom); } catch (err) { console.warn(err); }
        if (!(await joinRoom(invited))) showInviteForm(invited);
      };
      $("btn-switch-room-no").onclick = async () => {
        $("modal-switch-room").classList.remove("active");
        history.replaceState(null, "", window.location.pathname);
        await rejoinSavedRoom(savedRoom);
      };
      return;
    }
    unstore("local", "rh_room");
  }

  if (invited) {
    if (invited === savedRoom && profile.name && (await rejoinSavedRoom(invited))) return;
    showInviteForm(invited);
    return;
  }
  if (savedRoom && profile.name) await rejoinSavedRoom(savedRoom);
}

// Fuera de Chile, el HTML fijo se muestra en español neutro; el pie permite cambiarlo
localizeStaticDom();
$("footer-btn-region").textContent = IS_CHILE ? "Ver en español neutro" : "Ver en español de Chile 🇨🇱";
$("footer-btn-region").addEventListener("click", () => {
  setRegion(IS_CHILE ? "neutral" : "cl");
  window.location.reload();
});

setupProfilePickers();
renderDynamicsGrid();
renderHostStep();
renderSoloCategories();
subscribeToBank();

// ---------- Entrada: mayoría de edad y términos ----------
// La app es solo para mayores de 18. Nada se guarda en el servidor (ni se vuelve a una sala)
// hasta aceptar. Si cambian los términos, se sube la versión y se vuelve a pedir.
const TERMS_VERSION = "2026-10-21";

function termsAccepted() {
  return load("local", "rh_terms") === TERMS_VERSION;
}

function openTermsGate(onAccept) {
  const adult = $("chk-terms-adult");
  const accept = $("chk-terms-accept");
  const enter = $("btn-terms-enter");
  const sync = () => { enter.disabled = !(adult.checked && accept.checked); };
  adult.addEventListener("change", sync);
  accept.addEventListener("change", sync);
  enter.addEventListener("click", () => {
    if (!(adult.checked && accept.checked)) return;
    store("local", "rh_terms", TERMS_VERSION);
    store("local", "rh_terms_at", new Date().toISOString());
    $("modal-terms").classList.remove("active");
    onAccept();
  });
  $("modal-terms").classList.add("active");
  setTimeout(() => adult.focus(), 100);
}

// Mientras se vuelve a una sala guardada se ve "Retomando tu partida…" en vez de la portada
async function resumeSavedRoom() {
  const done = () => document.documentElement.classList.remove("resuming");
  const limit = setTimeout(done, 8000);
  try {
    await restoreRoomFromUrlOrSession();
    for (let i = 0; i < 30 && roomWatcher && !roomWatcher.room; i++) await new Promise((r) => setTimeout(r, 100));
  } finally {
    clearTimeout(limit);
    done();
  }
}

if (termsAccepted()) resumeSavedRoom();
else openTermsGate(restoreRoomFromUrlOrSession);
