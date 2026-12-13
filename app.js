const GIORNI = ["Lun", "Mar", "Mer", "Gio", "Ven"];
const ORE = [1, 2, 3, 4, 5];

// Comunicazioni di esempio (in futuro: comunicazioni.json)
const COMUNICAZIONI = [
  { data: "2026-12-18", tipo: "Collegio docenti", testo: "Ore 16:30, aula magna" },
  { data: "2026-12-20", tipo: "Consiglio di classe 1A", testo: "Ore 15:00" },
  { data: "2027-01-12", tipo: "Ricevimento genitori", testo: "Dalle 15:00 alle 18:00" },
];

let dati;
// Supplenze e note private restano nel browser (localStorage)
const salvati = JSON.parse(localStorage.getItem("orario") || '{"suppl":{},"note":{}}');
const salva = () => localStorage.setItem("orario", JSON.stringify(salvati));
const chiave = (docente, g, o) => `${docente}|${g}|${o}`;

const $ = (id) => document.getElementById(id);

async function avvia() {
  dati = await (await fetch("orario.json")).json();
  const classi = [...new Set(dati.lezioni.map((l) => l.classe))].sort();
  $("sel-docente").innerHTML = dati.docenti.map((d) => `<option>${d.nome}</option>`).join("");
  $("sel-classe").innerHTML = classi.map((c) => `<option>${c}</option>`).join("");
  $("sel-docente").onchange = disegnaDocente;
  $("sel-classe").onchange = disegnaClasse;
  $("tab-docente").onclick = () => mostra("docente");
  $("tab-classe").onclick = () => mostra("classe");
  $("lista-comunicazioni").innerHTML = COMUNICAZIONI.map(
    (c) => `<li><strong>${c.tipo}</strong> – ${new Date(c.data).toLocaleDateString("it-IT")}<br>${c.testo}</li>`
  ).join("");
  disegnaDocente();
  disegnaClasse();
}

function mostra(vista) {
  $("vista-docente").hidden = vista !== "docente";
  $("vista-classe").hidden = vista !== "classe";
  $("tab-docente").classList.toggle("active", vista === "docente");
  $("tab-classe").classList.toggle("active", vista === "classe");
}

function tabella(cella) {
  let h = "<table><tr><th>Ora</th>" + GIORNI.map((g) => `<th>${g}</th>`).join("") + "</tr>";
  for (const o of ORE) {
    h += `<tr><th>${o}ª</th>`;
    for (let g = 0; g < 5; g++) h += cella(g, o);
    h += "</tr>";
  }
  return h + "</table>";
}

// Chi è libero in quell'ora? Criterio base: nessuna lezione propria e non già supplente.
function disponibili(g, o) {
  return dati.docenti.filter((d) => {
    const haLezione = dati.lezioni.some((l) => l.docente === d.nome && l.giorno === g && l.ora === o);
    const staSupplendo = Object.entries(salvati.suppl).some(
      ([k, v]) => v === d.nome && k.split("|")[1] == g && k.split("|")[2] == o
    );
    return !haLezione && !staSupplendo;
  });
}

function disegnaDocente() {
  const doc = $("sel-docente").value;
  $("griglia-docente").innerHTML = tabella((g, o) => {
    const l = dati.lezioni.find((x) => x.docente === doc && x.giorno === g && x.ora === o);
    if (!l) return "<td>–</td>";
    const k = chiave(doc, g, o);
    const s = salvati.suppl[k];
    return `<td class="lezione ${s ? "suppl" : ""}" data-g="${g}" data-o="${o}">
      ${l.classe}<span class="piccolo">${l.materia}</span>
      ${s ? `<span class="piccolo">🔁 ${s}</span>` : ""}${salvati.note[k] ? " 📝" : ""}</td>`;
  });
  document.querySelectorAll("#griglia-docente .lezione").forEach(
    (td) => (td.onclick = () => apriDialogo(doc, +td.dataset.g, +td.dataset.o))
  );
}

function apriDialogo(doc, g, o) {
  const k = chiave(doc, g, o);
  const l = dati.lezioni.find((x) => x.docente === doc && x.giorno === g && x.ora === o);
  $("dlg-titolo").textContent = `${GIORNI[g]} ${o}ª ora – ${l.classe} (${doc})`;
  $("dlg-supplente").innerHTML =
    `<option value="">Nessuna supplenza</option>` +
    disponibili(g, o).map((d) => `<option ${salvati.suppl[k] === d.nome ? "selected" : ""}>${d.nome}</option>`).join("");
  $("dlg-nota").value = salvati.note[k] || "";
  $("dlg-salva").onclick = () => {
    const s = $("dlg-supplente").value, n = $("dlg-nota").value.trim();
    s ? (salvati.suppl[k] = s) : delete salvati.suppl[k];
    n ? (salvati.note[k] = n) : delete salvati.note[k];
    salva();
    disegnaDocente();
  };
  $("dialogo").showModal();
}

function disegnaClasse() {
  const c = $("sel-classe").value;
  $("griglia-classe").innerHTML = tabella((g, o) => {
    const l = dati.lezioni.find((x) => x.classe === c && x.giorno === g && x.ora === o);
    if (!l) return "<td>–</td>";
    const s = salvati.suppl[chiave(l.docente, g, o)];
    const extra = [l.sostegno && `Sostegno: ${l.sostegno}`, l.oepac && l.oepac].filter(Boolean);
    return `<td ${l.nota ? `title="${l.nota}"` : ""}>
      <strong>${l.materia}</strong><span class="piccolo">${s ? "🔁 " + s : l.docente}</span>
      ${extra.length ? `<span class="piccolo" title="${extra.join(" – ")}">👥 ${extra.join(", ")}</span>` : ""}
      ${l.nota ? "ℹ️" : ""}</td>`;
  });
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
avvia();
