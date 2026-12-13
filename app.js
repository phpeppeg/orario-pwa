import { firebaseConfig, DOMINIO, MARCATORE_STUDENTE } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, onSnapshot, query, where,
  orderBy, limit, writeBatch, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const GIORNI = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];

const lunedi = (d = new Date()) => {
  const x = new Date(d); x.setHours(12, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};
const spostaSett = (iso, n) => { const x = new Date(iso + "T12:00:00"); x.setDate(x.getDate() + 7 * n); return x.toISOString().slice(0, 10); };
const dataIt = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("it-IT");

const S = {
  user: null, mail: "", role: "", ownId: "",
  docenti: [], classi: [], lezioni: [], comunicazioni: [], profili: [],
  ui: { nome: "Orario scolastico", colore: "#1f4e9b", ore: 6, giorni: 5 },
  notePub: {}, notePriv: {}, suppl: {}, pronto: new Set(), pubCorrente: null,
  week: lunedi(), vista: "docente", docSel: "", classeSel: "",
};
let unsubs = [], unsubSuppl = null, loginErr = "";
const nome = (id) => S.docenti.find((d) => d.id === id)?.nome || "?";
const RUOLI = { docente: "Docente", sostegno: "Sostegno", potenziamento: "Potenziamento" };
const ruoloDi = (d) => d.ruolo || (d.sostegno ? "sostegno" : "docente");
const puoSostituire = (d) => d.puoSostituire ?? ruoloDi(d) !== "sostegno";
const idsLez = (l) => l.docenti || [l.docenteId, l.sostegnoId].filter(Boolean);
const nomiLez = (l, s) => idsLez(l).map((id, i) => (i === 0 && s ? "🔁 " + nome(s.supplenteId) : nome(id))).join(", ");
const isAdmin = () => S.role === "admin";
const canEditRole = () => S.role === "admin" || S.role === "editor";
const isPublic = () => S.role === "public";
let pubTimer = null;

// ---------- accesso ----------
// Pagina pubblica senza login. Accesso riservato: dominio scolastico (mai .stud@) oppure indirizzi nella lista admin.
$("btn-login").onclick = async () => {
  $("login-err").textContent = "";
  try {
    const p = new GoogleAuthProvider();
    p.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(auth, p);
  } catch (e) { $("login-err").textContent = "Accesso non riuscito (" + (e.code || e.message) + ")"; }
};
$("btn-esci").onclick = () => signOut(auth);

function azzera() {
  unsubs.forEach((f) => f()); unsubs = [];
  if (unsubSuppl) { unsubSuppl(); unsubSuppl = null; }
  clearTimeout(pubTimer);
  Object.assign(S, {
    user: null, role: "", mail: "", ownId: "", docenti: [], classi: [], lezioni: [], comunicazioni: [], profili: [],
    notePub: {}, notePriv: {}, suppl: {}, pronto: new Set(), pubCorrente: null, docSel: "", classeSel: "",
  });
}

onAuthStateChanged(auth, async (u) => {
  azzera();
  if (!u) return avviaPubblico();
  const mail = (u.email || "").toLowerCase();
  if (mail.includes(MARCATORE_STUDENTE)) {
    loginErr = "Gli account studenti non hanno accesso all'area riservata.";
    await signOut(auth); return;
  }
  let admins = [];
  if (u.emailVerified) {
    try { admins = ((await getDoc(doc(db, "config", "admins"))).data()?.emails || []).map((x) => x.toLowerCase()); } catch { /* non admin */ }
  }
  const admin = admins.includes(mail);
  if (!u.emailVerified || (!admin && !mail.endsWith("@" + DOMINIO))) {
    loginErr = "Indirizzo non autorizzato: usa un account del dominio @" + DOMINIO + ".";
    await signOut(auth); return;
  }
  S.user = u; S.mail = mail; S.role = admin ? "admin" : "editor";
  try { S.ownId = (await getDoc(doc(db, "profili", mail))).data()?.docenteId || ""; } catch { /* nessun profilo */ }
  avvia();
});

function impostaInterfaccia() {
  const pub = isPublic();
  $("btn-login").hidden = !pub;
  $("btn-esci").hidden = pub;
  $("tab-docente").hidden = pub;
  $("tab-settings").hidden = !isAdmin();
  $("leg-doc").hidden = pub;
  $("leg-cl").hidden = pub;
  $("leg-admin").hidden = !isAdmin();
  $("utente").textContent = pub ? "Consultazione pubblica" : `${S.mail} · ${isAdmin() ? "Admin" : "Editor"}`;
}

function avviaPubblico() {
  S.role = "public";
  $("login-err").textContent = loginErr; loginErr = "";
  unsubs.push(onSnapshot(doc(db, "pubblico", "orario"), (s) => {
    const d = s.data() || {};
    S.docenti = d.docenti || []; S.classi = d.classi || []; S.lezioni = d.lezioni || []; S.comunicazioni = d.comunicazioni || [];
    if (d.ui) Object.assign(S.ui, d.ui);
    applicaUi(); render();
  }, (e) => console.error("pubblico", e)));
  impostaInterfaccia();
  S.vista = "classe";
  mostra("classe");
}

function avvia() {
  $("login-err").textContent = "";
  const sub = (col, key) => unsubs.push(onSnapshot(collection(db, col), (s) => {
    S[key] = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    S.pronto.add(col); render();
  }, (e) => console.error(col, e)));
  sub("docenti", "docenti"); sub("classi", "classi"); sub("lezioni", "lezioni"); sub("comunicazioni", "comunicazioni");
  unsubs.push(onSnapshot(doc(db, "config", "ui"), (s) => { Object.assign(S.ui, s.data() || {}); S.pronto.add("ui"); applicaUi(); render(); }));
  unsubs.push(onSnapshot(collection(db, "notePubbliche"), (s) => { S.notePub = {}; s.forEach((d) => (S.notePub[d.id] = d.data())); render(); }));
  unsubs.push(onSnapshot(collection(db, "notePrivate", S.user.uid, "items"), (s) => { S.notePriv = {}; s.forEach((d) => (S.notePriv[d.id] = d.data())); render(); }));
  if (isAdmin()) {
    sub("profili", "profili");
    unsubs.push(onSnapshot(doc(db, "pubblico", "orario"), (s) => {
      const d = s.data() || null;
      if (d) delete d.agg;
      S.pubCorrente = d; S.pronto.add("pubblico"); render();
    }));
  }
  iscriviSuppl();
  impostaInterfaccia();
  S.vista = "docente"; S.docSel = S.ownId || ""; S.classeSel = "";
  mostra("docente");
}

// ---------- pagina pubblica: aggiornata automaticamente dagli admin ----------
const stabile = (o) => JSON.stringify(o, (k, v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

function contenutoPubblico() {
  const presenti = new Set(S.lezioni.flatMap((l) => [l.docenteId, l.sostegnoId].filter(Boolean)));
  return {
    docenti: docentiOrd().filter((d) => presenti.has(d.id)).map((d) => ({ id: d.id, nome: d.nome })),
    classi: [...S.classi].sort((a, b) => a.nome.localeCompare(b.nome)).map((c) => ({ id: c.id, nome: c.nome })),
    lezioni: S.lezioni.map((l) => ({ classe: l.classe, giorno: l.giorno, ora: l.ora, docenteId: l.docenteId, docenti: [l.docenteId, l.sostegnoId].filter(Boolean), materia: l.materia || "" }))
      .sort((a, b) => a.classe.localeCompare(b.classe) || a.giorno - b.giorno || a.ora - b.ora),
    comunicazioni: S.comunicazioni.filter((c) => c.pubblica).sort((a, b) => a.data.localeCompare(b.data))
      .map((c) => ({ tipo: c.tipo, data: c.data, testo: c.testo })),
    ui: { nome: S.ui.nome, colore: S.ui.colore, ore: +S.ui.ore, giorni: +S.ui.giorni },
  };
}

async function pubblica() {
  if (!isAdmin() || !["docenti", "classi", "lezioni", "comunicazioni", "ui", "pubblico"].every((k) => S.pronto.has(k))) return;
  const c = contenutoPubblico();
  if (S.pubCorrente && stabile(c) === stabile(S.pubCorrente)) return;
  try { await setDoc(doc(db, "pubblico", "orario"), { ...c, agg: serverTimestamp() }); }
  catch (e) { console.error("pubblicazione", e); }
}

function iscriviSuppl() {
  if (unsubSuppl) unsubSuppl();
  unsubSuppl = onSnapshot(query(collection(db, "supplenze"), where("settimana", "==", S.week)), (s) => {
    S.suppl = {}; s.forEach((d) => (S.suppl[d.id] = d.data())); render();
  }, (e) => console.error("supplenze", e));
}

function applicaUi() {
  document.documentElement.style.setProperty("--c", S.ui.colore);
  $("titolo").textContent = "📅 " + S.ui.nome;
  $("login-titolo").textContent = "📅 " + S.ui.nome;
  document.title = S.ui.nome;
}

// ---------- navigazione ----------
function mostra(v) {
  S.vista = v;
  for (const x of ["docente", "classe", "settings"]) {
    $("vista-" + x).hidden = v !== x;
    $("tab-" + x).classList.toggle("active", v === x);
  }
  $("settimana-box").hidden = v === "settings" || isPublic();
  if (v === "settings") riempiSettingsFissi();
  render();
}
$("tab-docente").onclick = () => mostra("docente");
$("tab-classe").onclick = () => mostra("classe");
$("tab-settings").onclick = () => mostra("settings");
$("btn-pdf").onclick = () => window.print();
$("sett-prec").onclick = () => { S.week = spostaSett(S.week, -1); iscriviSuppl(); render(); };
$("sett-succ").onclick = () => { S.week = spostaSett(S.week, 1); iscriviSuppl(); render(); };
$("sel-docente").onchange = (e) => { S.docSel = e.target.value; render(); };
$("sel-classe").onchange = (e) => { S.classeSel = e.target.value; render(); };

// ---------- disegno ----------
function griglia(cella) {
  const n = +S.ui.giorni;
  let h = "<table><tr><th></th>" + GIORNI.slice(0, n).map((g) => `<th>${g}</th>`).join("") + "</tr>";
  for (let o = 1; o <= +S.ui.ore; o++) {
    h += `<tr><th>${o}ª</th>`;
    for (let g = 0; g < n; g++) h += cella(g, o);
    h += "</tr>";
  }
  return h + "</table>";
}

function render() {
  if (!S.role) return;
  $("settimana").textContent = `Settimana dal ${dataIt(S.week)}`;
  disegnaComunicazioni();
  if (S.vista === "docente") disegnaDocente();
  else if (S.vista === "classe") disegnaClasse();
  else disegnaListeSettings();
  if (isAdmin()) { clearTimeout(pubTimer); pubTimer = setTimeout(pubblica, 3000); }
}

function disegnaComunicazioni() {
  const oggi = new Date().toISOString().slice(0, 10);
  const l = S.comunicazioni.filter((c) => c.data >= oggi).sort((a, b) => a.data.localeCompare(b.data));
  $("lista-comunicazioni").innerHTML = l.length
    ? l.map((c) => `<li><strong>${esc(c.tipo)}</strong> – ${dataIt(c.data)}<br>${esc(c.testo)}</li>`).join("")
    : "<li>Nessuna comunicazione in programma.</li>";
}

const docentiOrd = () => [...S.docenti].sort((a, b) => a.nome.localeCompare(b.nome));
const lezDoc = (id, g, o) => S.lezioni.filter((l) => l.giorno === g && l.ora === o && (l.docenteId === id || l.sostegnoId === id));

function disegnaDocente() {
  const ds = docentiOrd();
  if (!ds.some((d) => d.id === S.docSel)) S.docSel = ds[0]?.id || "";
  $("sel-docente").innerHTML = ds.map((d) => `<option value="${esc(d.id)}" ${d.id === S.docSel ? "selected" : ""}>${esc(d.nome)}</option>`).join("");
  $("stampa-doc").textContent = `${S.ui.nome} – ${nome(S.docSel)}${isPublic() ? "" : " – settimana dal " + dataIt(S.week)}`;
  const id = S.docSel;
  $("griglia-docente").innerHTML = griglia((g, o) => {
    const ls = lezDoc(id, g, o);
    if (!ls.length) return "<td>–</td>";
    const k = `${id}_${g}_${o}`;
    const s = S.suppl[`${S.week}_${id}_${g}_${o}`];
    return `<td class="lezione${s ? " suppl" : ""}" data-g="${g}" data-o="${o}">
      ${ls.map((l) => esc(l.classe)).join(" / ")}
      <span class="piccolo">${esc(ls[0].materia)}</span>
      ${s ? `<span class="piccolo">🔁 ${esc(nome(s.supplenteId))}</span>` : ""}
      ${S.notePub[k] ? "📣" : ""}<span class="privato">${S.notePriv[k] ? " 🔒" : ""}</span></td>`;
  });
}
$("griglia-docente").onclick = (e) => {
  const td = e.target.closest("td.lezione");
  if (td && !isPublic()) apriDlg(S.docSel, +td.dataset.g, +td.dataset.o);
};

function disegnaClasse() {
  if (!S.classi.some((c) => c.id === S.classeSel)) S.classeSel = S.classi[0]?.id || "";
  const cs = [...S.classi].sort((a, b) => a.nome.localeCompare(b.nome));
  $("sel-classe").innerHTML = cs.map((c) => `<option value="${esc(c.id)}" ${c.id === S.classeSel ? "selected" : ""}>${esc(c.nome)}</option>`).join("");
  const cl = S.classi.find((c) => c.id === S.classeSel);
  $("stampa-cl").textContent = `${S.ui.nome} – classe ${cl?.nome || ""}${isPublic() ? "" : " – settimana dal " + dataIt(S.week)}`;
  $("griglia-classe").innerHTML = griglia((g, o) => {
    const l = S.lezioni.find((x) => x.classe === S.classeSel && x.giorno === g && x.ora === o);
    const dati = `data-g="${g}" data-o="${o}"`;
    if (!l) return isAdmin() ? `<td class="lezione" ${dati}>＋</td>` : "<td>–</td>";
    const s = S.suppl[`${S.week}_${l.docenteId}_${g}_${o}`];
    return `<td class="lezione${s ? " suppl" : ""}" ${dati}>
      <strong>${esc(l.materia)}</strong>
      <span class="piccolo">${esc(nomiLez(l, s))}</span>
      ${l.oepac && !isPublic() ? `<span class="piccolo">👥 OEPAC</span>` : ""}
      ${S.notePub[`${l.docenteId}_${g}_${o}`] ? "ℹ️" : ""}</td>`;
  });
}
$("griglia-classe").onclick = (e) => {
  const td = e.target.closest("td.lezione");
  if (!td || isPublic()) return;
  const g = +td.dataset.g, o = +td.dataset.o;
  const l = S.lezioni.find((x) => x.classe === S.classeSel && x.giorno === g && x.ora === o);
  if (isAdmin()) apriLezione(g, o, l);
  else if (l) apriInfo(l, g, o);
};

function apriInfo(l, g, o) {
  const nota = S.notePub[`${l.docenteId}_${g}_${o}`];
  const s = S.suppl[`${S.week}_${l.docenteId}_${g}_${o}`];
  $("info-titolo").textContent = `${GIORNI[g]} ${o}ª ora – ${l.classe}`;
  $("info-corpo").innerHTML = `<p><strong>${esc(l.materia)}</strong> – ${esc(idsLez(l).map((x) => nome(x)).join(", "))}${s ? `<br>🔁 Supplente: ${esc(nome(s.supplenteId))}` : ""}
    ${l.oepac ? "<br>👥 OEPAC presente" : ""}</p>
    ${nota ? `<p>ℹ️ ${esc(nota.testo)}</p>` : ""}`;
  $("dlg-info").showModal();
}
$("info-chiudi").onclick = () => $("dlg-info").close();

// ---------- dialogo ora docente ----------
let ctx = null;
function liberi(g, o, corrente, escludi) {
  const occ = new Set();
  S.lezioni.forEach((l) => { if (l.giorno === g && l.ora === o) { occ.add(l.docenteId); if (l.sostegnoId) occ.add(l.sostegnoId); } });
  Object.values(S.suppl).forEach((s) => { if (s.giorno === g && s.ora === o) occ.add(s.supplenteId); });
  occ.delete(corrente);
  const n = (id) => Object.values(S.suppl).filter((x) => x.supplenteId === id).length;
  return docentiOrd().filter((d) => d.id !== escludi && !occ.has(d.id)
    && (d.id === corrente || (puoSostituire(d) && !(d.maxSuppl > 0 && n(d.id) >= d.maxSuppl))));
}

function apriDlg(id, g, o) {
  const k = `${id}_${g}_${o}`, sid = `${S.week}_${id}_${g}_${o}`;
  const mio = canEditRole() && S.ownId === id;
  const pub = S.notePub[k];
  const canSupp = isAdmin() || mio;
  const canPub = (isAdmin() || mio) && (!pub || pub.uid === S.user.uid);
  const canPriv = mio;
  ctx = { id, g, o, k, sid, canSupp, canPub, canPriv };
  const ls = lezDoc(id, g, o);
  $("dlg-titolo").textContent = `${GIORNI[g]} ${o}ª ora – ${ls.map((l) => l.classe).join(" / ")} (${nome(id)})`;

  const corrente = S.suppl[sid]?.supplenteId || "";
  const lib = liberi(g, o, corrente, id);
  const opt = (d) => `<option value="${esc(d.id)}" ${d.id === corrente ? "selected" : ""}>${esc(d.nome)}</option>`;
  $("dlg-supplente").innerHTML = `<option value="">Nessuna supplenza</option>`
    + lib.map(opt).join("");
  $("dlg-l-suppl").hidden = !canSupp && !corrente;
  $("dlg-supplente").disabled = !canSupp;

  $("dlg-pub").value = pub?.testo || "";
  $("dlg-pub").disabled = !canPub;
  $("dlg-pub").hidden = !canPub && !pub;
  document.querySelector(".avviso-pub").hidden = !canPub;
  $("dlg-autore").textContent = pub ? `Nota pubblicata da ${pub.autore}` : "";
  $("dlg-elimina-pub").hidden = !(pub && (pub.uid === S.user.uid || isAdmin()));

  $("blk-priv").hidden = !canPriv;
  $("dlg-priv").value = S.notePriv[k]?.testo || "";
  $("dlg-salva").hidden = !(canSupp || canPub || canPriv);
  $("dlg").showModal();
}
$("dlg-chiudi").onclick = () => $("dlg").close();

async function op(fn) {
  try { await fn(); return true; }
  catch (e) { alert("Operazione non consentita o non riuscita: " + (e.code || e.message)); return false; }
}
const log = (azione, dettaglio) => addDoc(collection(db, "registro"), { ts: serverTimestamp(), email: S.mail, azione, dettaglio });

$("dlg-salva").onclick = async () => {
  const { id, g, o, k, sid, canSupp, canPub, canPriv } = ctx;
  const b = writeBatch(db), det = [];
  if (canSupp) {
    const v = $("dlg-supplente").value, vecchio = S.suppl[sid]?.supplenteId || "";
    if (v !== vecchio) {
      v ? b.set(doc(db, "supplenze", sid), { settimana: S.week, docenteId: id, giorno: g, ora: o, supplenteId: v, da: S.mail }) : b.delete(doc(db, "supplenze", sid));
      det.push(`supplenza ${nome(id)} ${GIORNI[g]} ${o}ª (${S.week}) → ${v ? nome(v) : "annullata"}`);
    }
  }
  if (canPub) {
    const t = $("dlg-pub").value.trim(), vecchio = S.notePub[k]?.testo || "";
    if (t !== vecchio) {
      t ? b.set(doc(db, "notePubbliche", k), { testo: t, docenteId: id, giorno: g, ora: o, uid: S.user.uid, autore: S.mail }) : b.delete(doc(db, "notePubbliche", k));
      det.push(`nota pubblica ${t ? "scritta" : "rimossa"} su ${nome(id)} ${GIORNI[g]} ${o}ª`);
    }
  }
  if (canPriv) {
    const t = $("dlg-priv").value.trim(), vecchio = S.notePriv[k]?.testo || "";
    const ref = doc(db, "notePrivate", S.user.uid, "items", k);
    if (t !== vecchio) t ? b.set(ref, { testo: t }) : b.delete(ref);
  }
  if (det.length) b.set(doc(collection(db, "registro")), { ts: serverTimestamp(), email: S.mail, azione: "modifica ora", dettaglio: det.join("; ") });
  if (await op(() => b.commit())) $("dlg").close();
};

$("dlg-elimina-pub").onclick = async () => {
  if (!confirm("Eliminare la nota pubblica?")) return;
  const b = writeBatch(db);
  b.delete(doc(db, "notePubbliche", ctx.k));
  b.set(doc(collection(db, "registro")), { ts: serverTimestamp(), email: S.mail, azione: "nota pubblica eliminata", dettaglio: `${nome(ctx.id)} ${GIORNI[ctx.g]} ${ctx.o}ª` });
  if (await op(() => b.commit())) $("dlg").close();
};

// ---------- dialogo lezione (admin, scheda Classe) ----------
let lezCtx = null;
function apriLezione(g, o, l) {
  const c = S.classi.find((x) => x.id === S.classeSel);
  lezCtx = { g, o, id: `${S.classeSel}_${g}_${o}`, classe: S.classeSel, esiste: !!l };
  $("lez-titolo").textContent = `${c?.nome} – ${GIORNI[g]} ${o}ª ora`;
  const ds = docentiOrd();
  $("lez-doc").innerHTML = ds.map((d) => `<option value="${esc(d.id)}" ${l?.docenteId === d.id ? "selected" : ""}>${esc(d.nome)}</option>`).join("");
  $("lez-sost").innerHTML = `<option value="">Nessuno</option>` + ds
    .map((d) => `<option value="${esc(d.id)}" ${l?.sostegnoId === d.id ? "selected" : ""}>${esc(d.nome)}</option>`).join("");
  $("lez-materia").value = l?.materia || ds.find((d) => d.id === $("lez-doc").value)?.materia || "";
  $("lez-oepac").checked = !!l?.oepac;
  $("lez-elimina").hidden = !l;
  $("dlg-lez").showModal();
}
$("s-d-ruolo").onchange = () => { $("s-d-suppl").checked = $("s-d-ruolo").value !== "sostegno"; };
$("lez-doc").onchange = () => { $("lez-materia").value = S.docenti.find((d) => d.id === $("lez-doc").value)?.materia || ""; };
$("lez-chiudi").onclick = () => $("dlg-lez").close();
$("lez-salva").onclick = async () => {
  const docenteId = $("lez-doc").value;
  if (!docenteId) return alert("Aggiungi prima almeno un docente nel pannello Settings.");
  const { id, g, o, classe } = lezCtx;
  const dati = { classe, giorno: g, ora: o, docenteId, materia: $("lez-materia").value.trim(), sostegnoId: $("lez-sost").value, oepac: $("lez-oepac").checked };
  if (await op(async () => { await setDoc(doc(db, "lezioni", id), dati); await log("lezione modificata", `${classe} ${GIORNI[g]} ${o}ª → ${nome(docenteId)}`); })) $("dlg-lez").close();
};
$("lez-elimina").onclick = async () => {
  const b = writeBatch(db);
  b.delete(doc(db, "lezioni", lezCtx.id));
  b.set(doc(collection(db, "registro")), { ts: serverTimestamp(), email: S.mail, azione: "lezione eliminata", dettaglio: `${lezCtx.classe} ${GIORNI[lezCtx.g]} ${lezCtx.o}ª` });
  if (await op(() => b.commit())) $("dlg-lez").close();
};

// ---------- settings (solo admin) ----------
function riempiSettingsFissi() {
  $("s-nome").value = S.ui.nome; $("s-colore").value = S.ui.colore;
  $("s-ore").value = S.ui.ore; $("s-giorni").value = String(S.ui.giorni);
  getDoc(doc(db, "config", "admins")).then((s) => { $("s-admin").value = (s.data()?.emails || [S.mail]).join("\n"); }).catch(() => {});
}

function disegnaListeSettings() {
  $("lst-classi").innerHTML = [...S.classi].sort((a, b) => a.nome.localeCompare(b.nome))
    .map((c) => `<li>${esc(c.nome)} <button class="pericolo" data-act="del-classe" data-id="${esc(c.id)}">✖</button></li>`).join("");
  const mailDi = (id) => S.profili.find((p) => p.docenteId === id)?.id || "";
  $("lst-docenti").innerHTML = docentiOrd().map((d) => `<li>${esc(d.nome)} – ${esc(d.materia || "")} · ${RUOLI[ruoloDi(d)]}${puoSostituire(d) ? "" : " · non sostituisce"}${d.maxSuppl ? ` · max ${d.maxSuppl} suppl./sett.` : ""}
    <span class="piccolo">${esc(mailDi(d.id))}</span>
    <button data-act="edit-doc" data-id="${esc(d.id)}">✏️</button>
    <button class="pericolo" data-act="del-doc" data-id="${esc(d.id)}">✖</button></li>`).join("");
  $("lst-com").innerHTML = [...S.comunicazioni].sort((a, b) => a.data.localeCompare(b.data))
    .map((c) => `<li>${c.pubblica ? "🌐 " : ""}${dataIt(c.data)} – ${esc(c.tipo)}: ${esc(c.testo)} <button class="pericolo" data-act="del-com" data-id="${esc(c.id)}">✖</button></li>`).join("");
}

const CHUNK = 400;
async function esegui(ops) {
  for (let i = 0; i < ops.length; i += CHUNK) {
    const b = writeBatch(db);
    ops.slice(i, i + CHUNK).forEach(([t, ref, dati, opz]) => (t === "set" ? b.set(ref, dati, opz || {}) : b.delete(ref)));
    await b.commit();
  }
}

function importaRighe(righe) {
  const ops = [], docenti = new Map(), classi = new Set();
  const dRef = (n, sost) => {
    const id = slug(n);
    if (!docenti.has(id)) docenti.set(id, S.docenti.some((d) => d.id === id) ? { nome: n } : { nome: n, ruolo: sost ? "sostegno" : "docente", puoSostituire: !sost });
    return id;
  };
  const lez = righe.map((r) => {
    const docenteId = dRef(r.docente), sostegnoId = r.sostegno ? dRef(r.sostegno, true) : "";
    const d = docenti.get(docenteId);
    if (!d.materia && r.materia) d.materia = r.materia;
    classi.add(r.classe);
    return { id: `${r.classe}_${r.giorno}_${r.ora}`, classe: r.classe, giorno: r.giorno, ora: r.ora, docenteId, materia: r.materia, sostegnoId, oepac: !!r.oepac };
  });
  docenti.forEach((d, id) => ops.push(["set", doc(db, "docenti", id), d, { merge: true }]));
  classi.forEach((c) => ops.push(["set", doc(db, "classi", c), { nome: c }]));
  lez.forEach(({ id, ...d }) => ops.push(["set", doc(db, "lezioni", id), d]));
  return ops;
}

function leggiCsv(testo) {
  const righe = testo.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  if (!righe.length) return [];
  const sep = [";", "\t", ","].find((s) => righe[0].includes(s)) || ";";
  const out = [];
  righe.forEach((r, i) => {
    const c = r.split(sep).map((x) => x.trim());
    if (i === 0 && /docente/i.test(c[0])) return;
    const [docente, materia, classe, giorno, ora, sostegno, oepac] = c;
    const g = +giorno - 1, h = +ora;
    if (!docente || !classe || !(g >= 0 && g < 6) || !(h >= 1)) throw new Error(`Riga ${i + 1} non valida: ${r}`);
    out.push({ docente, materia: materia || "", classe: classe.toUpperCase().replace(/\//g, "-"), giorno: g, ora: h, sostegno: sostegno || "", oepac: /^(s|si|sì|1|x|true)$/i.test(oepac || "") });
  });
  return out;
}

$("vista-settings").onclick = async (e) => {
  const act = e.target.dataset?.act;
  if (!act || !isAdmin()) return;
  const id = e.target.dataset.id;
  const val = (x) => $(x).value.trim();
  if (act === "salva-ui") {
    const ui = { nome: val("s-nome") || "Orario scolastico", colore: $("s-colore").value, ore: Math.min(10, Math.max(1, +$("s-ore").value || 6)), giorni: +$("s-giorni").value };
    await op(async () => { await setDoc(doc(db, "config", "ui"), ui, { merge: true }); await log("aspetto modificato", JSON.stringify(ui)); });
  } else if (act === "add-classe") {
    const n = val("s-classe").toUpperCase().replace(/\//g, "-");
    if (!n) return;
    if (await op(async () => { await setDoc(doc(db, "classi", n), { nome: n }); await log("classe aggiunta", n); })) $("s-classe").value = "";
  } else if (act === "del-classe") {
    if (!confirm("Eliminare la classe e tutte le sue lezioni?")) return;
    const ops = S.lezioni.filter((l) => l.classe === id).map((l) => ["del", doc(db, "lezioni", l.id)]);
    ops.push(["del", doc(db, "classi", id)]);
    await op(async () => { await esegui(ops); await log("classe eliminata", id); });
  } else if (act === "salva-doc") {
    const n = val("s-d-nome");
    if (!n) return;
    const did = slug(n), email = val("s-d-email").toLowerCase();
    const ok = await op(async () => {
      await setDoc(doc(db, "docenti", did), { nome: n, materia: val("s-d-materia"), ruolo: $("s-d-ruolo").value, puoSostituire: $("s-d-suppl").checked, maxSuppl: +$("s-d-max").value || 0 });
      const vecchia = S.profili.find((p) => p.docenteId === did)?.id;
      const ops = [];
      if (vecchia && vecchia !== email) ops.push(["del", doc(db, "profili", vecchia)]);
      if (email) ops.push(["set", doc(db, "profili", email), { docenteId: did }]);
      await esegui(ops);
      await log("docente salvato", n);
    });
    if (ok) ["s-d-nome", "s-d-materia", "s-d-email"].forEach((x) => ($(x).value = "")), ($("s-d-ruolo").value = "docente"), ($("s-d-suppl").checked = true), ($("s-d-max").value = "");
  } else if (act === "edit-doc") {
    const d = S.docenti.find((x) => x.id === id);
    $("s-d-nome").value = d.nome; $("s-d-materia").value = d.materia || "";
    $("s-d-email").value = S.profili.find((p) => p.docenteId === id)?.id || ""; $("s-d-ruolo").value = ruoloDi(d); $("s-d-suppl").checked = puoSostituire(d); $("s-d-max").value = d.maxSuppl || "";
  } else if (act === "del-doc") {
    if (!confirm("Eliminare il docente? Le sue lezioni resteranno senza docente.")) return;
    const ops = [["del", doc(db, "docenti", id)]];
    S.profili.filter((p) => p.docenteId === id).forEach((p) => ops.push(["del", doc(db, "profili", p.id)]));
    await op(async () => { await esegui(ops); await log("docente eliminato", nome(id)); });
  } else if (act === "import-csv") {
    await op(async () => {
      const righe = leggiCsv($("s-csv").value);
      if (!righe.length) throw new Error("CSV vuoto");
      await esegui(importaRighe(righe));
      await log("import CSV", `${righe.length} ore`);
      $("s-csv").value = "";
      alert(`Importate ${righe.length} ore.`);
    });
  } else if (act === "demo") {
    if (!confirm("Caricare i dati di esempio (fittizi)?")) return;
    await op(async () => {
      const d = await (await fetch("orario.json")).json();
      const righe = d.lezioni.map((l) => ({ docente: l.docente, materia: l.materia, classe: l.classe, giorno: l.giorno, ora: l.ora, sostegno: (l.sostegno || "").replace(/^Dott\.ssa\s*/, ""), oepac: !!l.oepac }));
      await esegui(importaRighe(righe));
      await log("dati di esempio caricati", `${righe.length} ore`);
    });
  } else if (act === "del-lezioni") {
    if (!confirm("Eliminare TUTTE le lezioni? L'operazione non si annulla.")) return;
    await op(async () => { await esegui(S.lezioni.map((l) => ["del", doc(db, "lezioni", l.id)])); await log("tutte le lezioni eliminate", ""); });
  } else if (act === "add-com") {
    if (!val("s-c-tipo") || !val("s-c-data")) return alert("Inserisci tipo e data.");
    if (await op(async () => { await addDoc(collection(db, "comunicazioni"), { tipo: val("s-c-tipo"), data: val("s-c-data"), testo: val("s-c-testo"), pubblica: $("s-c-pub").checked }); await log("comunicazione aggiunta", val("s-c-tipo")); }))
      { ["s-c-tipo", "s-c-data", "s-c-testo"].forEach((x) => ($(x).value = "")); $("s-c-pub").checked = false; }
  } else if (act === "del-com") {
    await op(async () => { await esegui([["del", doc(db, "comunicazioni", id)]]); await log("comunicazione eliminata", id); });
  } else if (act === "salva-admin") {
    const emails = [...new Set([S.mail, ...$("s-admin").value.split(/\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean)])];
    await op(async () => { await setDoc(doc(db, "config", "admins"), { emails }); await log("admin modificati", emails.join(", ")); $("s-admin").value = emails.join("\n"); });
  } else if (act === "registro") {
    await op(async () => {
      const s = await getDocs(query(collection(db, "registro"), orderBy("ts", "desc"), limit(100)));
      $("registro").innerHTML = "<table><tr><th>Quando</th><th>Chi</th><th>Cosa</th></tr>" + s.docs.map((d) => {
        const x = d.data();
        return `<tr><td>${x.ts ? x.ts.toDate().toLocaleString("it-IT") : ""}</td><td>${esc(x.email)}</td><td>${esc(x.azione)}: ${esc(x.dettaglio)}</td></tr>`;
      }).join("") + "</table>";
    });
  }
};

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
