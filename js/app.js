import * as C from './coffre.js';
import { Enregistreur, support as supportMicro, extension } from './enregistreur.js';

// ================= Utilitaires =================

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad2 = n => String(n).padStart(2, '0');
const MOIS_ABR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const nombreFr = v => (v == null || v === '' || isNaN(v)) ? '' : Number(v).toLocaleString('fr-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function aujourdhui() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function decalerJour(iso, n) { const [y, m, j] = iso.split('-').map(Number); const d = new Date(y, m - 1, j + n); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }

function dateLongue(d) {
  if (!d) return '';
  const [y, m, j] = String(d).split('-').map(Number);
  if (j) return new Date(y, m - 1, j).toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (m) return `${MOIS[m - 1]} ${y}`;
  return String(y || '');
}
function dateCourte(d) {
  if (!d) return '';
  const [y, m, j] = String(d).split('-').map(Number);
  if (j) return `${j === 1 ? '1er' : j} ${MOIS[m - 1]} ${y}`;
  if (m) return `${MOIS[m - 1]} ${y}`;
  return String(y || '');
}
const dateEvt = e => e.dateLibelle || dateCourte(e.date);
function heureFr(h) { if (!h) return ''; const [H, M] = h.split(':'); return `${+H} h${M && M !== '00' ? ' ' + M : ''}`; }
function mmss(s) {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return h ? `${h}:${pad2(m)}:${pad2(x)}` : `${pad2(m)}:${pad2(x)}`;
}
function lireMmss(t) {
  const p = String(t || '').trim().split(':').map(x => Number(x));
  if (!p.length || p.some(x => isNaN(x))) return null;
  return p.reduce((a, b) => a * 60 + b, 0);
}
function horodatage(iso) {
  const d = new Date(iso);
  return d.toLocaleString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function taille(o) { if (!o) return ''; if (o < 1024 * 1024) return Math.round(o / 1024) + ' Ko'; return nombreFr(o / 1024 / 1024) + ' Mo'; }

function telecharger(blob, nom) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nom; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function annoncer(t) { const z = document.getElementById('annonce'); if (z) { z.textContent = ''; setTimeout(() => { z.textContent = t; }, 50); } }

// ================= État =================

let D = null; // données déchiffrées, en mémoire seulement
const S = {
  activite: Date.now(), cacheA: 0, rec: null, enrActif: null, verrouApresFin: false,
  toutes: {}, filtres: {}, urls: [], message: null, periode: 7, apres: []
};

function donneesVides() {
  return {
    version: 1,
    patient: { prenom: '', nom: '', naissance: '', ville: '', langue: 'français', situation: '', resume: '' },
    contacts: [], etablissements: [], rdv: [], questions: [], taches: [], evenements: [], suv: [],
    problemes: [], medicaments: [], symptomes: [], documents: [], enregistrements: [], proches: [],
    reglages: { taille: Number(localStorage.getItem('taille')) || 1, mode: 'simple', verrou: 5 },
    journal: []
  };
}

function completer(d) {
  const v = donneesVides();
  for (const k of Object.keys(v)) if (d[k] == null) d[k] = v[k];
  d.reglages = { ...v.reglages, ...d.reglages };
  for (const k of Object.keys(v)) if (Array.isArray(v[k])) d[k].forEach(o => { if (o && !o.id) o.id = uid(); });
  return d;
}

function journal(action) {
  D.journal.unshift({ quand: new Date().toISOString(), action });
  if (D.journal.length > 500) D.journal.length = 500;
}

async function sauver(action) {
  if (!D || !C.estOuvert()) return;
  if (action) journal(action);
  try { await C.sauverDonnees(D); }
  catch (e) { alert("La sauvegarde a échoué. Vérifiez l'espace disponible sur l'appareil."); throw e; }
}

function appliquerReglages() {
  const r = D ? D.reglages : { taille: Number(localStorage.getItem('taille')) || 1, mode: 'simple' };
  document.documentElement.className = `t${r.taille || 1}${r.mode === 'detaille' ? ' detaille' : ''}`;
}

// ================= Listes de référence =================

const CATEGORIES = ['Questions prioritaires', 'Diagnostic', 'Intervention chirurgicale', 'Risques', 'Bénéfices et alternatives', 'Hospitalisation et récupération', 'En attendant', 'Autres questions'];
const STATUTS_Q = [['', 'Pas encore posée'], ['repondue', 'Répondue'], ['partielle', 'Partiellement répondue'], ['clarifier', 'À clarifier'], ['reportee', 'Reportée']];
const TYPES_EVT = ['Diagnostic', 'Examen', 'Résultat', 'Traitement', 'Biopsie', 'Consultation', 'Hospitalisation', 'Événement', 'À vérifier'];
const STATUTS_INFO = [['documente', 'Fait documenté'], ['rapporte', 'Rapporté'], ['hypothese', 'Hypothèse médicale'], ['confirmer', 'À confirmer'], ['contradictoire', 'Contradiction à vérifier']];
const THEMES = ['Poumon', 'L4 (colonne)', 'Cerveau', 'Général'];
const TYPES_DOC = ['Rapport de PET scan', "Rapport d'IRM", 'Rapport de biopsie', 'Résultats de laboratoire', 'Ordonnance', 'Lettre médicale', 'Résumé de consultation', 'Photo de médicament', 'Autre'];
const STATUTS_MED = [['confirme', 'Confirmé'], ['verifier', 'À vérifier'], ['arrete', 'Arrêté']];
const STATUTS_PB = [['confirme', 'Confirmé'], ['rapporte', 'Rapporté'], ['verifier', 'À vérifier']];
const libelle = (liste, v) => (liste.find(x => x[0] === v) || [v, v])[1];

const SIGNES_URGENTS = [
  ['jambes', 'Nouvelle faiblesse des jambes'],
  ['marche', 'Marche soudainement plus difficile'],
  ['perinee', "Engourdissement entre les jambes (région du périnée)"],
  ['urine', 'Nouveaux problèmes pour uriner ou aller à la selle'],
  ['dos', 'Douleur au dos brutalement plus forte'],
  ['fievre', 'Fièvre avec douleur au dos'],
  ['souffle', 'Essoufflement soudain ou important'],
  ['thorax', 'Douleur à la poitrine']
];

const ECHELLES = [
  ['fatigue', 'Fatigue', ['Aucune', 'Un peu', 'Beaucoup']],
  ['sommeil', 'Sommeil', ['Bon', 'Moyen', 'Mauvais']],
  ['appetit', 'Appétit', ['Bon', 'Moyen', 'Faible']],
  ['mobilite', 'Se déplacer', ['Facile', 'Un peu difficile', 'Difficile']],
  ['equilibre', 'Équilibre', ['Stable', 'Un peu instable', 'Très instable']],
  ['anxiete', 'Anxiété', ['Calme', 'Un peu anxieuse', 'Très anxieuse']],
  ['essoufflement', 'Essoufflement', ['Non', 'Un peu', 'Beaucoup']]
];

// ================= Sélecteurs de données =================

const parId = (col, id) => (D[col] || []).find(o => o.id === id);
const triRdv = (a, b) => (a.date + (a.heure || '')).localeCompare(b.date + (b.heure || ''));
// Un rendez-vous est passé si sa date est passée, ou s'il a eu lieu aujourd'hui et a déjà un compte rendu.
function rdvPasse(r) {
  const a = aujourdhui();
  return r.date < a || (r.date === a && !!(r.compteRendu || r.decisions || r.prochainesEtapes));
}
function prochainRdv() {
  return D.rdv.filter(r => !rdvPasse(r)).sort(triRdv)[0] || null;
}
function dernierCompteRendu() {
  const limite = decalerJour(aujourdhui(), -60);
  return D.rdv.filter(r => rdvPasse(r) && r.compteRendu && r.date >= limite).sort(triRdv).reverse()[0] || null;
}
const questionsDe = id => D.questions.filter(q => q.rdvId === id);
const tachesDe = id => D.taches.filter(t => t.rdvId === id);
const enrDe = id => D.enregistrements.filter(e => e.rdvId === id);
const nomRdv = r => r ? `${dateCourte(r.date)} — ${r.medecin || r.motif || 'Rendez-vous'}` : '';
const personnes = () => [['', 'À décider'], [D.patient.prenom || 'Moi', D.patient.prenom || 'Moi'], ...D.proches.map(p => [p.nom, p.nom])];

function aVerifier() {
  const l = [];
  D.evenements.filter(e => e.statut === 'contradictoire' || e.statut === 'confirmer').forEach(e => l.push({ t: `${dateEvt(e)} — ${e.titre}`, s: libelle(STATUTS_INFO, e.statut), h: `#/modifier/evenements/${e.id}?retour=${encodeURIComponent('#/verifier')}`, rouge: e.statut === 'contradictoire' }));
  D.rdv.filter(r => r.heureAConfirmer && r.date >= aujourdhui()).forEach(r => l.push({ t: `Heure du rendez-vous du ${dateCourte(r.date)}`, s: 'À confirmer', h: `#/rdv/${r.id}` }));
  D.medicaments.filter(m => m.statut === 'verifier').forEach(m => l.push({ t: `Médicament : ${m.nom}`, s: 'À vérifier', h: '#/medicaments' }));
  D.problemes.filter(p => p.statut === 'verifier').forEach(p => l.push({ t: p.titre, s: 'À vérifier', h: '#/sante' }));
  const sansCoord = D.contacts.filter(c => /confirmer/i.test(c.coordonnees || '') || !c.coordonnees);
  if (sansCoord.length) l.push({ t: `Coordonnées de l'équipe médicale (${sansCoord.length})`, s: 'À compléter', h: '#/sante' });
  return l;
}

// ================= Routage =================

function route() {
  const h = location.hash.slice(1) || '/accueil';
  const [chemin, q] = h.split('?');
  return { p: chemin.split('/').filter(Boolean), q: new URLSearchParams(q || '') };
}
function aller(h) { if (location.hash === h) afficher(); else location.hash = h; }
window.addEventListener('hashchange', () => afficher());

function liberer() { S.urls.forEach(u => URL.revokeObjectURL(u)); S.urls = []; }

function cadre(titre, corps, { retour = '#/accueil', lib = 'Accueil', sansTitre = false } = {}) {
  const banniere = (S.rec && !location.hash.startsWith('#/enregistrer')) ? `<a class="banniere-enr" href="#/enregistrer"><span class="point" aria-hidden="true"></span><span>Enregistrement ${S.rec.etat === 'pause' ? 'en pause' : 'en cours'} (<span data-chrono>${mmss(S.rec.ecoule())}</span>) — revenir</span></a>` : '';
  const msg = S.message ? `<p class="message" role="status">${esc(S.message)}</p>` : '';
  S.message = null;
  return `${banniere}<header class="barre">${retour ? `<a class="btn-retour" href="${retour}">← ${esc(lib)}</a>` : '<span></span>'}<button type="button" class="btn-verrou" data-act="verrouiller">Verrouiller</button></header>
<main id="contenu">${sansTitre ? '' : `<h1 tabindex="-1">${esc(titre)}</h1>`}${msg}${corps}</main>`;
}

async function afficher() {
  liberer();
  S.apres = [];
  appliquerReglages();
  const racine = document.getElementById('app');
  if (!C.estOuvert()) { racine.innerHTML = await ecranVerrou(); apresRendu(); return; }
  const { p, q } = route();
  const vues = {
    accueil: vueAccueil, demarrage: vueDemarrage, rdv: () => p[1] ? vueRdv(p[1]) : vueListeRdv(),
    questions: vueQuestionsRaccourci, rdvq: () => vueQuestions(p[1]), historique: vueHistorique,
    sante: vueSante, verifier: vueVerifier, documents: vueDocuments, doc: () => vueDoc(p[1]),
    symptomes: vueSymptomes, alerte: vueAlerte, medicaments: vueMedicaments, 'comptes-rendus': vueComptesRendus,
    proches: vueProches, enregistrer: () => vueEnregistrer(q), enr: () => vueEnr(p[1], q),
    modifier: () => vueModifier(p[1], p[2], q), reglages: vueReglages, exports: vueExports
  };
  const v = vues[p[0]] || vueAccueil;
  racine.innerHTML = v();
  apresRendu();
}

function apresRendu() {
  const h = document.querySelector('h1');
  if (h) h.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  for (const f of S.apres) f();
}

// ================= Écrans de verrouillage =================

const estIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const estInstallee = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function cleRecue() {
  const m = location.hash.match(/^#\/recevoir\?k=([A-Za-z0-9_-]{43})/);
  return m ? m[1] : null;
}

async function ecranVerrou() {
  const existe = await C.existe();
  try { if (sessionStorage.getItem('verrou-auto')) { sessionStorage.removeItem('verrou-auto'); S.message = S.message || 'Le carnet s\'est verrouillé automatiquement.'; } } catch { /* rien */ }
  if (existe && cleRecue()) history.replaceState(null, '', '#/accueil');
  const msg = S.message ? `<p class="message" role="status">${esc(S.message)}</p>` : '';
  S.message = null;
  const install = (estIOS() && !estInstallee()) ? `<div class="avis"><p><strong>Avant de commencer sur iPhone ou iPad :</strong> installez d'abord l'application. Touchez le bouton Partager <span aria-hidden="true">⬆︎</span>, puis « Sur l'écran d'accueil ». Ouvrez ensuite l'application à partir de sa nouvelle icône.</p></div>` : '';
  const restaurer = `<details class="replie"><summary>Restaurer une sauvegarde</summary>
<form data-form="restaurer" class="pile">
<label for="r-fichier">Fichier de sauvegarde</label><input id="r-fichier" type="file" name="fichier" accept=".json,application/json" required>
<label for="r-code">Code d'accès de cette sauvegarde</label><input id="r-code" type="password" name="code" autocomplete="current-password" required>
<button class="btn">Restaurer</button></form></details>`;
  if (!existe && estIOS() && !estInstallee() && !S.sansInstall) {
    return `<main class="verrou" id="contenu"><h1 tabindex="-1">Mon carnet santé</h1>
<p class="gros">Première étape : ajouter le carnet à votre écran d'accueil.</p>
<ol class="etapes">
<li>Touchez le bouton <strong>Partager</strong> de Safari (le carré avec une flèche vers le haut), en bas de l'écran.</li>
<li>Faites glisser vers le haut et touchez <strong>Sur l'écran d'accueil</strong>.</li>
<li>Touchez <strong>Ajouter</strong>.</li>
<li>Fermez Safari et touchez la nouvelle icône <strong>Mon carnet</strong>.</li></ol>
<button type="button" class="lien-bouton" data-act="sans-install">Continuer sans installer</button></main>`;
  }
  if (!existe) {
    return `<main class="verrou" id="contenu"><h1 tabindex="-1">Bonjour</h1>${msg}
<form data-form="premier" class="pile">
<label for="p-code">Tapez votre code</label>
<input id="p-code" name="code" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" required>
<button class="btn-principal btn-geant">Ouvrir mon carnet</button>
<p id="etat-p" role="status" class="aide"></p></form>
<details class="replie"><summary>Autres options</summary>
<section class="carte"><h2>Ouvrir un fichier de sauvegarde</h2>
<p>Choisissez le fichier reçu, puis tapez le code qu'on vous a donné.</p>
<form data-form="restaurer" class="pile">
<label class="btn btn-fichier" for="r-fichier">1. Choisir le fichier reçu</label><input id="r-fichier" class="sr" type="file" name="fichier" accept=".json,application/json" required data-change="fichier-choisi">
<p id="r-nom" class="aide" role="status">Aucun fichier choisi.</p>
<label for="r-code">2. Le code</label><input id="r-code" type="password" name="code" autocomplete="current-password" required>
<button class="btn-principal">3. Ouvrir mon carnet</button>
<p id="etat-r" role="status" class="aide"></p></form></section>
<details class="replie"><summary>Créer un nouveau carnet vide</summary>
<p>Choisissez un code d'accès pour protéger votre carnet. Tout ce que vous y mettrez sera chiffré sur cet appareil.</p>
<form data-form="creer" class="pile">
<label for="c-code">Nouveau code (au moins 6 caractères)</label>
<input id="c-code" type="password" name="code" autocomplete="new-password" minlength="6" required>
<label for="c-code2">Retapez le code</label>
<input id="c-code2" type="password" name="code2" autocomplete="new-password" minlength="6" required>
<p class="aide">Un code plus long est plus sûr : par exemple une courte phrase que vous retenez facilement.</p>
<p class="avis">Ce code ne peut pas être récupéré s'il est oublié, même par vos proches. Notez-le sur papier et rangez-le en lieu sûr.</p>
<button class="btn-principal">Créer mon carnet</button>
<p id="etat" role="status" class="aide"></p>
</form></details></details></main>`;
  }
  return `<main class="verrou" id="contenu"><h1 tabindex="-1">Mon carnet santé</h1>${msg}
<form data-form="ouvrir" class="pile">
<label for="o-code">Votre code d'accès</label>
<input id="o-code" type="password" name="code" autocomplete="current-password" required>
<button class="btn-principal">Ouvrir mon carnet</button>
<p id="etat" role="status" class="aide"></p>
</form>
<details class="replie"><summary>Code oublié ?</summary>
<p>Pour protéger vos renseignements, le code ne peut pas être récupéré. Vous pouvez restaurer une sauvegarde avec le code qu'elle avait, ou effacer le carnet de cet appareil.</p>
${restaurer.replace('<details class="replie"><summary>Restaurer une sauvegarde</summary>', '').replace('</details>', '')}
<button type="button" class="btn-danger" data-act="tout-effacer">Effacer le carnet de cet appareil</button>
</details></main>`;
}

// ---- Mises à jour préparées par la famille (fichier chiffré avec le code de la patiente) ----
async function dechiffrerPaquet(paquet, code) {
  const u8 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: u8(paquet.sel), iterations: paquet.iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8(paquet.iv) }, k, u8(paquet.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

function appliquerOperations(ops) {
  const vide = v => v == null || v === '' || (Array.isArray(v) && !v.length);
  for (const o of ops) {
    const col = D[o.col];
    if (!Array.isArray(col)) continue;
    if (o.op === 'ajout') { if (!col.some(x => x.id === o.objet.id)) col.push(o.objet); continue; }
    const x = col.find(y => y.id === o.id);
    if (!x) continue;
    for (const [k, v] of Object.entries(o.champs)) {
      if (o.remplacer || vide(x[k])) x[k] = v;
      else if (typeof x[k] === 'string' && typeof v === 'string' && !x[k].includes(v)) x[k] = `${x[k]}\n\n${v}`;
    }
  }
}

// ---- Dossier partagé : la version la plus récente est sur le site, chiffrée avec le code commun ----
const COLLECTIONS_PARTAGEES = ['contacts', 'etablissements', 'rdv', 'questions', 'taches', 'evenements', 'suv', 'problemes', 'medicaments', 'proches'];
const videOuFaux = v => v == null || v === '' || v === false || (Array.isArray(v) && !v.length);

const TEXTES_PERSONNELS = ['reponse', 'notes', 'notesAvant', 'compteRendu', 'decisions', 'prochainesEtapes', 'details'];
const egal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const copie = o => JSON.parse(JSON.stringify(o));

// Fusion à trois versions : on remplace ce qui n'a pas été modifié sur l'appareil,
// et on ajoute à la suite ce qui a été écrit localement, sans jamais l'effacer.
function fusionnerChamp(local, k, v) {
  const avant = local._srv ? local._srv[k] : undefined;
  const connu = !!local._srv;
  if (videOuFaux(v)) { /* le dossier partagé n'a rien pour ce champ */ }
  else if (videOuFaux(local[k]) || egal(local[k], v)) local[k] = copie(v);
  else if (connu && egal(local[k], avant)) local[k] = copie(v);
  else if (typeof local[k] === 'string' && typeof v === 'string') { if (!local[k].includes(v)) local[k] = `${local[k]}\n\n${v}`; }
  else if (!connu && !TEXTES_PERSONNELS.includes(k)) local[k] = copie(v);
  else if (connu && !egal(v, avant)) local[k] = copie(v);
  local._srv = local._srv || {};
  local._srv[k] = copie(v);
}

function marquerPartage(donnees) {
  for (const col of COLLECTIONS_PARTAGEES) for (const item of (donnees[col] || [])) {
    const { _srv, ...champs } = item; item._srv = copie(champs);
  }
}

function fusionnerPartage(srv) {
  for (const [k, v] of Object.entries(srv.patient || {})) if (!videOuFaux(v)) D.patient[k] = v;
  for (const col of COLLECTIONS_PARTAGEES) {
    for (const item of (srv[col] || [])) {
      const local = D[col].find(x => x.id === item.id);
      if (!local) { const n = copie(item); n._srv = copie(item); D[col].push(n); continue; }
      for (const [k, v] of Object.entries(item)) if (k !== 'id') fusionnerChamp(local, k, v);
    }
  }
}

function ajouterMessage(t) { S.message = S.message ? `${S.message} ${t}` : t; }

async function synchroniserPartage(code) {
  if (!code) return;
  let paquet;
  try { const r = await fetch('recu/carnet.json', { cache: 'no-store' }); if (!r.ok) return; paquet = await r.json(); }
  catch { return; } // hors ligne : on garde la version de l'appareil
  if (!paquet.version || D.versionPartagee === paquet.version) return;
  let dos;
  try { dos = await dechiffrerPaquet(paquet, code); }
  catch { ajouterMessage("Ce carnet n'a pas pu recevoir la dernière version : son code est différent du code partagé."); return; }
  const premiere = !D.versionPartagee;
  fusionnerPartage(dos.donnees || {});
  D.versionPartagee = paquet.version;
  journal('Dossier partagé mis à jour');
  await sauver();
  if (!premiere || dos.message) ajouterMessage(dos.message || 'Votre carnet a été mis à jour.');
}

async function apresOuverture(code) {
  D = completer(await C.chargerDonnees() || donneesVides());
  // Récupération des enregistrements interrompus (fermeture, mise en veille, plantage)
  let recup = 0;
  for (const e of [...D.enregistrements]) {
    if (e.statut === 'en cours') {
      const n = await C.compterMorceaux('aud:' + e.id);
      if (!n) D.enregistrements = D.enregistrements.filter(x => x !== e);
      else { e.statut = 'interrompu'; recup++; }
    }
  }
  journal('Ouverture du carnet');
  await sauver();
  if (recup) S.message = "Un enregistrement qui avait été interrompu a été récupéré. Vous le trouverez dans « Enregistrer mon rendez-vous ».";
  await synchroniserPartage(code);
  C.demanderStockagePersistant();
}

// ================= Accueil =================

function boutonsAccueil() {
  const r = prochainRdv();
  const b = [
    ['#/rdv', 'Mes rendez\u2011vous'], [r ? `#/rdvq/${r.id}` : '#/questions', 'Mes questions'],
    ['#/historique', 'Mon historique médical'], ['#/documents', 'Mes documents'],
    ['#/symptomes', 'Mes symptômes'], ['#/medicaments', 'Mes médicaments'],
    ['#/comptes-rendus', 'Mes comptes rendus'], ['#/proches', 'Mes proches']
  ];
  return `<a class="btn-principal btn-geant" href="#/enregistrer${r ? '?rdv=' + r.id : ''}">Enregistrer mon rendez&#8209;vous</a>
<nav class="grille" aria-label="Sections">${b.map(([h, l]) => `<a class="tuile" href="${h}">${esc(l)}</a>`).join('')}</nav>`;
}

function carteRdv(r, complet) {
  if (!r) return `<section class="carte"><h2>Prochain rendez-vous</h2><p>Aucun rendez-vous à venir.</p><a class="btn" href="#/modifier/rdv/nouveau">Ajouter un rendez-vous</a></section>`;
  const nq = questionsDe(r.id).filter(q => q.prioritaire).length;
  const docs = (r.documentsAApporter || []);
  return `<section class="carte carte-rdv" aria-labelledby="t-rdv"><h2 id="t-rdv">Prochain rendez-vous</h2>
<p class="gros">${esc(dateLongue(r.date))}</p>
${r.heure ? `<p class="gros">${esc(heureFr(r.heure))}${r.heureAConfirmer ? ' <span class="pastille">heure à confirmer</span>' : ''}</p>` : ''}
<p><strong>${esc(r.medecin)}</strong>${r.specialite ? ` — ${esc(r.specialite)}` : ''}</p>
${r.lieu ? `<p>${esc(r.lieu)}</p>` : ''}
${complet && r.motif ? `<p>${esc(r.motif)}</p>` : ''}
${docs.length ? `<h3>À apporter</h3><ul>${docs.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
<div class="rangee"><a class="btn" href="#/rdvq/${r.id}">Mes questions${nq ? ` (${nq})` : ''}</a><a class="btn btn-secondaire" href="#/rdv/${r.id}">Voir le rendez-vous</a></div></section>`;
}

function vueAccueil() {
  const r = prochainRdv();
  const prenom = D.patient.prenom;
  const cr = dernierCompteRendu();
  const taches = D.taches.filter(t => !t.fait && (!t.rdvId || (r && t.rdvId === r.id) || (cr && t.rdvId === cr.id))).slice(-4);
  const dernier = D.evenements.filter(e => ['Examen', 'Biopsie', 'Résultat'].includes(e.type)).sort((a, b) => b.date.localeCompare(a.date))[0];
  const nv = aVerifier().length;
  const extrait = cr ? cr.compteRendu.split('\n\n').filter(x => x && !/^D'après l'enregistrement/.test(x)).slice(0, 2) : [];
  const carteCR = cr ? `<section class="carte carte-rdv"><h2>Votre dernier rendez-vous</h2>
<p><strong>${esc(dateLongue(cr.date))}</strong> — ${esc(cr.medecin || '')}</p>
${extrait.map(x => `<p>${esc(x)}</p>`).join('')}
${cr.decisions ? `<h3>Décision</h3><p class="texte">${esc(cr.decisions)}</p>` : ''}
<a class="btn" href="#/rdv/${cr.id}">Lire le compte rendu complet</a></section>` : '';
  const corps = `${carteCR}${carteRdv(r, true)}
${boutonsAccueil()}
${taches.length ? `<section class="carte"><h2>Tâches à faire</h2><ul class="liste-simple">${taches.map(t => `<li>${esc(t.quoi)} — <em>${t.qui ? esc(t.qui) : 'à décider'}</em></li>`).join('')}</ul><a class="lien" href="#/proches">Organiser</a></section>` : ''}
${dernier ? `<section class="carte"><h2>Dernier résultat reçu</h2><p><strong>${esc(dateEvt(dernier))}</strong> — ${esc(dernier.titre)}</p>${dernier.resume ? `<p>${esc(dernier.resume)}</p>` : ''}<a class="lien" href="#/historique">Voir mon historique</a></section>` : ''}
${nv ? `<section class="carte si-detaille"><h2>Rappels</h2><p>${nv} information${nv > 1 ? 's' : ''} à vérifier avec l'équipe médicale.</p><a class="lien" href="#/verifier">Voir la liste</a></section>` : ''}
<p class="pied"><a class="lien" href="#/reglages">Réglages et sécurité</a> · <a class="lien" href="#/exports">Imprimer ou partager</a></p>`;
  return cadre('', `<h1 tabindex="-1" class="bonjour">Bonjour${prenom ? ' ' + esc(prenom) : ''}</h1>` + corps, { retour: null, sansTitre: true });
}

function vueDemarrage() {
  return cadre('Votre carnet est prêt', `<p>Votre carnet est créé et protégé par votre code.</p>
<section class="carte"><h2>Ajouter le dossier préparé</h2>
<p>Si un proche vous a remis le fichier du dossier initial, importez-le ici. Supprimez ensuite ce fichier de l'appareil : il n'est pas chiffré.</p>
<label class="btn-principal btn-fichier">Importer le dossier initial<input class="sr" type="file" accept=".json,application/json" data-change="importer-dossier"></label></section>
<a class="btn btn-secondaire" href="#/accueil">Commencer avec un carnet vide</a>`, { retour: null });
}

// ================= Rendez-vous =================

function vueListeRdv() {
  const a = aujourdhui();
  const futurs = D.rdv.filter(r => !rdvPasse(r)).sort(triRdv);
  const passes = D.rdv.filter(r => rdvPasse(r)).sort(triRdv).reverse();
  const item = r => `<li><a class="ligne" href="#/rdv/${r.id}"><strong>${esc(dateLongue(r.date))}${r.heure ? ', ' + esc(heureFr(r.heure)) : ''}</strong><span>${esc(r.medecin || '')}${r.lieu ? ' — ' + esc(r.lieu) : ''}</span></a></li>`;
  return cadre('Mes rendez-vous', `<a class="btn-principal" href="#/modifier/rdv/nouveau">Ajouter un rendez-vous</a>
<h2>À venir</h2>${futurs.length ? `<ul class="liste">${futurs.map(item).join('')}</ul>` : '<p>Aucun rendez-vous à venir.</p>'}
${passes.length ? `<h2>Passés</h2><ul class="liste">${passes.map(item).join('')}</ul>` : ''}`);
}

function blocTaches(r) {
  const t = tachesDe(r.id);
  const opts = personnes();
  return `<section class="carte"><h2>Organisation avec mes proches</h2>
${t.length ? `<ul class="liste-taches">${t.map(x => `<li class="${x.fait ? 'fait' : ''}">
<label class="case"><input type="checkbox" data-change="tache-fait" data-id="${x.id}" ${x.fait ? 'checked' : ''}><span>${esc(x.quoi)}</span></label>
<label class="petit" for="qui-${x.id}">Qui ?</label><select id="qui-${x.id}" data-change="tache-qui" data-id="${x.id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${x.qui === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
<a class="lien si-detaille" href="#/modifier/taches/${x.id}?retour=${encodeURIComponent(location.hash)}">Modifier</a></li>`).join('')}</ul>` : '<p>Aucune tâche.</p>'}
<a class="btn btn-secondaire" href="#/modifier/taches/nouveau?rdv=${r.id}&retour=${encodeURIComponent(location.hash)}">Ajouter une tâche</a></section>`;
}

function vueRdv(id) {
  const r = parId('rdv', id);
  if (!r) return cadre('Rendez-vous introuvable', '<p>Ce rendez-vous n\'existe plus.</p>', { retour: '#/rdv', lib: 'Mes rendez-vous' });
  const enrs = enrDe(r.id);
  const nq = questionsDe(r.id).length;
  const champ = (l, v) => v ? `<dt>${l}</dt><dd>${esc(v)}</dd>` : '';
  const cr = r.compteRendu || r.decisions || r.prochainesEtapes;
  return cadre(`Rendez-vous du ${dateCourte(r.date)}`, `
<section class="carte"><dl class="infos">
${champ('Date', dateLongue(r.date))}${champ('Heure', r.heure ? heureFr(r.heure) + (r.heureAConfirmer ? ' (à confirmer)' : '') : '')}
${champ('Médecin', r.medecin)}${champ('Spécialité', r.specialite)}${champ('Lieu', r.lieu)}${champ('Adresse', r.adresse)}
${champ('Motif', r.motif)}${champ('Accompagnée par', r.accompagnateur)}</dl>
<div class="rangee"><a class="btn" href="#/rdvq/${r.id}">Mes questions (${nq})</a><a class="btn" href="#/enregistrer?rdv=${r.id}">Enregistrer ce rendez-vous</a></div>
<div class="rangee"><a class="btn btn-secondaire" href="#/modifier/rdv/${r.id}">Modifier</a><button type="button" class="btn btn-secondaire" data-act="imprimer-fiche" data-id="${r.id}">Imprimer la fiche</button><button type="button" class="btn btn-secondaire" data-act="ics" data-id="${r.id}">Ajouter à mon calendrier</button></div></section>
${(r.documentsAApporter || []).length ? `<section class="carte"><h2>Documents à apporter</h2><ul>${r.documentsAApporter.map(d => `<li>${esc(d)}</li>`).join('')}</ul></section>` : ''}
${r.notesAvant ? `<section class="carte"><h2>Notes avant le rendez-vous</h2><p class="texte">${esc(r.notesAvant)}</p></section>` : ''}
${blocTaches(r)}
<section class="carte"><h2>Enregistrements</h2>${enrs.length ? `<ul class="liste">${enrs.map(e => `<li><a class="ligne" href="#/enr/${e.id}"><strong>${esc(e.titre || 'Enregistrement')}</strong><span>${esc(horodatage(e.debut))} · ${mmss(e.duree)}</span></a></li>`).join('')}</ul>` : '<p>Aucun enregistrement pour ce rendez-vous.</p>'}</section>
<section class="carte"><h2>Compte rendu</h2>
${cr ? `${r.compteRendu ? `<h3>Ce qui a été dit</h3><p class="texte">${esc(r.compteRendu)}</p>` : ''}${r.decisions ? `<h3>Décisions</h3><p class="texte">${esc(r.decisions)}</p>` : ''}${r.prochainesEtapes ? `<h3>Prochaines étapes</h3><p class="texte">${esc(r.prochainesEtapes)}</p>` : ''}` : '<p>Pas encore de compte rendu.</p>'}
<div class="rangee"><a class="btn btn-secondaire" href="#/modifier/rdv/${r.id}#f-compteRendu">Écrire le compte rendu</a>${cr ? `<button type="button" class="btn btn-secondaire" data-act="imprimer-cr" data-id="${r.id}">Imprimer le compte rendu</button>` : ''}</div>
<p class="aide si-detaille">Transcription et compte rendu automatiques : non configurés. Ils demandent un service externe et votre accord explicite avant tout envoi.</p></section>
<button type="button" class="btn-danger si-detaille" data-act="supprimer" data-col="rdv" data-id="${r.id}">Supprimer ce rendez-vous</button>`, { retour: '#/rdv', lib: 'Mes rendez-vous' });
}

// ================= Questions =================

function vueQuestionsRaccourci() {
  const r = prochainRdv();
  if (r) { setTimeout(() => aller(`#/rdvq/${r.id}`)); return cadre('Mes questions', '<p>Ouverture…</p>'); }
  return cadre('Mes questions', `<p>Aucun rendez-vous à venir. Choisissez un rendez-vous :</p><a class="btn" href="#/rdv">Mes rendez-vous</a>`);
}

function carteQuestion(q, r) {
  const enrs = enrDe(r.id);
  const enCours = S.rec && S.enrActif && S.enrActif.rdvId === r.id;
  return `<article class="question ${q.cochee ? 'posee' : ''}" id="q-${q.id}">
<label class="case grande-case"><input type="checkbox" data-change="q-cochee" data-id="${q.id}" ${q.cochee ? 'checked' : ''}><span>${esc(q.texte)}</span></label>
<details ${q.reponse || q.statut ? 'open' : ''}><summary>Réponse${q.statut ? ` — ${esc(libelle(STATUTS_Q, q.statut))}` : ''}</summary>
<label for="qs-${q.id}">Statut</label>
<select id="qs-${q.id}" data-change="q-statut" data-id="${q.id}">${STATUTS_Q.map(([v, l]) => `<option value="${v}" ${q.statut === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
<label for="qr-${q.id}">Réponse</label>
<textarea id="qr-${q.id}" rows="3" data-change="q-reponse" data-id="${q.id}">${esc(q.reponse)}</textarea>
<p class="aide">Pour dicter, touchez le micro du clavier.</p>
${enCours ? `<button type="button" class="btn btn-secondaire" data-act="q-moment" data-id="${q.id}">Noter ce moment de l'enregistrement</button>` : ''}
${!enCours && enrs.length ? `<label for="qm-${q.id}">Moment dans l'enregistrement (minutes:secondes)</label><input id="qm-${q.id}" inputmode="numeric" placeholder="ex. 12:30" value="${q.refAudio ? mmss(q.refAudio.t) : ''}" data-change="q-moment-texte" data-id="${q.id}" data-rdv="${r.id}">` : ''}
${q.refAudio && parId('enregistrements', q.refAudio.enrId) ? `<p><a class="lien" href="#/enr/${q.refAudio.enrId}?t=${Math.round(q.refAudio.t)}">▶ Écouter ce passage (${mmss(q.refAudio.t)})</a></p>` : ''}
<a class="lien si-detaille" href="#/modifier/questions/${q.id}?retour=${encodeURIComponent(location.hash)}">Modifier ou supprimer la question</a>
</details></article>`;
}

function vueQuestions(id) {
  const r = parId('rdv', id);
  if (!r) return cadre('Mes questions', '<p>Rendez-vous introuvable.</p>');
  const qs = questionsDe(r.id);
  const prio = qs.filter(q => q.prioritaire);
  const autres = qs.filter(q => !q.prioritaire);
  const ouvert = S.toutes[r.id];
  const parCat = CATEGORIES.map(c => [c, autres.filter(q => (q.categorie || 'Autres questions') === c)]).filter(([, l]) => l.length);
  const posees = qs.filter(q => q.cochee).length;
  return cadre('Mes questions', `<p class="sous-titre">${esc(r.medecin || '')} — ${esc(dateLongue(r.date))}</p>
<p class="aide">Cochez chaque question une fois posée. ${posees}/${qs.length} posées.</p>
${prio.length ? `<h2>Les plus importantes</h2>${prio.map(q => carteQuestion(q, r)).join('')}` : ''}
${autres.length ? `<button type="button" class="btn btn-secondaire" data-act="toutes-questions" data-id="${r.id}" aria-expanded="${ouvert ? 'true' : 'false'}">${ouvert ? 'Cacher les autres questions' : `Voir les autres questions (${autres.length})`}</button>` : ''}
${ouvert ? parCat.map(([c, l]) => `<h2>${esc(c)}</h2>${l.map(q => carteQuestion(q, r)).join('')}`).join('') : ''}
<div class="rangee"><a class="btn" href="#/modifier/questions/nouveau?rdv=${r.id}&retour=${encodeURIComponent(location.hash)}">Ajouter une question</a>
<button type="button" class="btn btn-secondaire" data-act="imprimer-fiche" data-id="${r.id}">Imprimer les questions</button></div>`, { retour: `#/rdv/${r.id}`, lib: 'Le rendez-vous' });
}

// ================= Enregistrement =================

function vueEnregistrer(q) {
  const sup = supportMicro();
  if (S.rec) {
    const e = S.enrActif;
    const r = parId('rdv', e.rdvId);
    S.apres.push(() => majChrono());
    return cadre('Enregistrement en cours', `<section class="carte enr-actif">
<p class="micro"><span class="point ${S.rec.etat === 'pause' ? 'pause' : ''}" aria-hidden="true"></span> ${S.rec.etat === 'pause' ? 'En pause — le micro n\'enregistre pas' : 'Le micro enregistre'}</p>
<p class="chrono" data-chrono aria-live="off">${mmss(S.rec.ecoule())}</p>
<div class="niveau" aria-hidden="true"><div class="niveau-barre" id="niveau"></div></div>
${r ? `<p>${esc(nomRdv(r))}</p>` : ''}
<button type="button" class="btn-principal" data-act="enr-marqueur">Marquer un moment important</button>
<div class="rangee"><button type="button" class="btn" data-act="enr-pause">${S.rec.etat === 'pause' ? 'Reprendre' : 'Pause'}</button>
<button type="button" class="btn-arret" data-act="enr-arreter">Arrêter l'enregistrement</button></div>
${r ? `<a class="btn btn-secondaire" href="#/rdvq/${r.id}">Voir mes questions (l'enregistrement continue)</a>` : ''}
<p class="aide">Sauvegarde automatique toutes les 4 secondes. Gardez l'écran allumé et l'application ouverte.</p>
${e.marqueurs.length ? `<h2>Moments marqués</h2><ul>${e.marqueurs.map(m => `<li>${mmss(m.t)} — ${esc(m.texte)}</li>`).join('')}</ul>` : ''}</section>`, { retour: '#/accueil' });
  }
  const choisi = q.get('rdv') || (prochainRdv() || {}).id || '';
  const options = [...D.rdv].sort(triRdv).reverse().map(r => `<option value="${r.id}" ${r.id === choisi ? 'selected' : ''}>${esc(nomRdv(r))}</option>`).join('');
  const liste = [...D.enregistrements].sort((a, b) => (b.debut || '').localeCompare(a.debut || ''));
  return cadre('Enregistrer mon rendez-vous', `
<label for="enr-rdv">Rendez-vous</label>
<select id="enr-rdv">${options}<option value="" ${!choisi ? 'selected' : ''}>Aucun rendez-vous en particulier</option></select>
${sup.ok ? `<section class="carte">
<p class="avis consentement">Avant de commencer, demandez l'accord du médecin et des personnes présentes. Cet enregistrement est destiné à votre suivi médical personnel.</p>
<label class="case grande-case"><input type="checkbox" id="accord" data-change="accord"><span>J'ai demandé et obtenu l'accord des personnes présentes.</span></label>
<button type="button" class="btn-principal btn-geant" data-act="enr-demarrer" id="btn-demarrer" disabled>Commencer l'enregistrement</button>
<p class="aide">Votre téléphone vous demandera la permission d'utiliser le micro. Le micro ne s'active jamais sans que vous touchiez ce bouton.</p>
<details class="replie"><summary>Conseils pour iPhone</summary><ul>
<li>Gardez l'écran allumé et l'application ouverte. L'application demande à l'écran de rester allumé, mais ce n'est pas garanti sur tous les modèles.</li>
<li>Si l'écran se verrouille, si vous changez d'application ou si un appel arrive, l'enregistrement peut s'arrêter. La partie déjà enregistrée est conservée.</li>
<li>Pour une longue consultation, l'application Dictaphone de l'iPhone est la plus fiable. Vous pourrez importer son fichier ici ensuite.</li></ul></details>
</section>` : `<div class="avis"><p>${esc(sup.raison)}</p><p>Vous pouvez enregistrer avec l'application Dictaphone de l'iPhone, puis importer le fichier ici.</p></div>`}
<section class="carte"><h2>Importer un enregistrement</h2>
<p>Dans Dictaphone : touchez l'enregistrement, puis « ••• » → « Enregistrer dans Fichiers ». Revenez ici et choisissez le fichier.</p>
<label class="btn btn-fichier">Choisir un fichier audio<input class="sr" type="file" accept="audio/*,.m4a,.mp3,.wav,.aac,.caf" data-change="importer-audio"></label>
<p id="etat-import" role="status" class="aide"></p></section>
${liste.length ? `<h2>Mes enregistrements</h2><ul class="liste">${liste.map(e => `<li><a class="ligne" href="#/enr/${e.id}"><strong>${esc(e.titre || 'Enregistrement')}</strong><span>${esc(horodatage(e.debut))} · ${mmss(e.duree)}${e.statut === 'interrompu' ? ' · interrompu, récupéré' : ''}</span></a></li>`).join('')}</ul>` : ''}`);
}

function majChrono() {
  if (!S.rec) return;
  const t = mmss(S.rec.ecoule());
  document.querySelectorAll('[data-chrono]').forEach(el => { el.textContent = t; });
}
setInterval(() => {
  majChrono();
  if (S.rec && S.enrActif) {
    S.tick = (S.tick || 0) + 1;
    if (S.tick % 30 === 0) { S.enrActif.duree = S.rec.ecoule(); sauver(); }
  }
}, 1000);

async function demarrerEnregistrement() {
  if (!document.getElementById('accord')?.checked) { alert("Cochez d'abord la case confirmant l'accord des personnes présentes."); return; }
  const rdvId = document.getElementById('enr-rdv')?.value || null;
  const r = parId('rdv', rdvId);
  const e = { id: uid(), rdvId, titre: r ? `Consultation — ${r.medecin || dateCourte(r.date)}` : 'Enregistrement', debut: new Date().toISOString(), duree: 0, mime: '', statut: 'en cours', marqueurs: [], source: 'application', consentement: new Date().toISOString(), notes: '' };
  let chaine = Promise.resolve();
  let erreurs = 0;
  const rec = new Enregistreur({
    surMorceau: (i, blob) => { chaine = chaine.then(() => C.ecrireMorceau('aud:' + e.id, i, blob)).catch(() => { erreurs++; }); },
    surNiveau: v => { const b = document.getElementById('niveau'); if (b) b.style.transform = `scaleX(${Math.max(0.02, v)})`; },
    surFin: async ({ duree, interrompu }) => {
      await chaine;
      e.duree = duree;
      e.statut = interrompu ? 'interrompu' : 'terminé';
      S.rec = null; S.enrActif = null;
      if (!C.estOuvert()) return;
      await sauver(interrompu ? 'Enregistrement interrompu' : 'Fin d\'un enregistrement');
      S.message = interrompu
        ? "L'enregistrement s'est arrêté à cause d'une interruption. La partie enregistrée a été conservée."
        : 'Enregistrement sauvegardé.';
      if (erreurs) S.message += ` Attention : ${erreurs} partie(s) n'ont pas pu être sauvegardées (espace insuffisant ?).`;
      if (S.verrouApresFin) { S.verrouApresFin = false; verrouiller(); return; }
      aller('#/enr/' + e.id);
    }
  });
  try { await rec.demarrer(); }
  catch (err) {
    alert(err && err.name === 'NotAllowedError'
      ? "L'accès au micro a été refusé. Pour l'autoriser : Réglages de l'iPhone → Safari (ou l'application) → Microphone."
      : "Le micro n'a pas pu être activé. Vous pouvez utiliser l'application Dictaphone, puis importer le fichier.");
    return;
  }
  e.mime = rec.mime;
  D.enregistrements.unshift(e);
  S.rec = rec; S.enrActif = e; S.tick = 0;
  await sauver('Début d\'un enregistrement (accord confirmé)');
  afficher();
}

async function importerAudio(fichier) {
  const etat = document.getElementById('etat-import');
  if (etat) etat.textContent = 'Importation et chiffrement en cours…';
  const rdvId = document.getElementById('enr-rdv')?.value || null;
  const e = { id: uid(), rdvId, titre: fichier.name.replace(/\.[^.]+$/, ''), debut: new Date(fichier.lastModified || Date.now()).toISOString(), duree: 0, mime: fichier.type || 'audio/mp4', statut: 'importé', marqueurs: [], source: 'importation', nomFichier: fichier.name, notes: '' };
  try { await C.ecrireFichier('aud:' + e.id, fichier); }
  catch { if (etat) etat.textContent = "L'importation a échoué (espace insuffisant ?)."; return; }
  D.enregistrements.unshift(e);
  await sauver('Importation d\'un enregistrement');
  S.message = 'Enregistrement importé.';
  aller('#/enr/' + e.id);
}

function vueEnr(id, q) {
  const e = parId('enregistrements', id);
  if (!e) return cadre('Enregistrement', '<p>Cet enregistrement n\'existe plus.</p>', { retour: '#/enregistrer', lib: 'Enregistrements' });
  const t = Number(q.get('t')) || 0;
  S.apres.push(async () => {
    const lecteur = document.getElementById('lecteur');
    const etat = document.getElementById('etat-lecture');
    try {
      const blob = await C.lireFichier('aud:' + e.id, e.mime);
      const url = URL.createObjectURL(blob); S.urls.push(url);
      lecteur.addEventListener('loadedmetadata', () => {
        if (lecteur.duration === Infinity) { // contournement pour les fichiers webm
          lecteur.currentTime = 1e7;
          lecteur.addEventListener('timeupdate', function f() { lecteur.removeEventListener('timeupdate', f); lecteur.currentTime = t; }, { once: true });
        } else {
          if (!e.duree && isFinite(lecteur.duration)) { e.duree = lecteur.duration; sauver(); }
          if (t) lecteur.currentTime = t;
        }
      }, { once: true });
      lecteur.src = url;
      if (etat) etat.textContent = '';
    } catch { if (etat) etat.textContent = "L'enregistrement n'a pas pu être lu."; }
  });
  const options = [...D.rdv].sort(triRdv).reverse().map(r => `<option value="${r.id}" ${r.id === e.rdvId ? 'selected' : ''}>${esc(nomRdv(r))}</option>`).join('');
  const refs = D.questions.filter(x => x.refAudio && x.refAudio.enrId === e.id);
  return cadre(e.titre || 'Enregistrement', `<p class="sous-titre">${esc(horodatage(e.debut))}${e.duree ? ' · ' + mmss(e.duree) : ''}${e.statut === 'interrompu' ? ' · interrompu, partie conservée' : ''}</p>
<audio id="lecteur" controls preload="metadata" class="lecteur"></audio><p id="etat-lecture" class="aide" role="status">Déchiffrement…</p>
<section class="carte"><h2>Moments marqués</h2>
${e.marqueurs.length ? `<ul class="liste-marqueurs">${e.marqueurs.map((m, i) => `<li><button type="button" class="btn btn-secondaire" data-act="aller-a" data-t="${m.t}">▶ ${mmss(m.t)}</button>
<label class="sr" for="m-${i}">Description du moment ${mmss(m.t)}</label><input id="m-${i}" value="${esc(m.texte)}" data-change="marqueur-texte" data-id="${e.id}" data-i="${i}"></li>`).join('')}</ul>` : '<p>Aucun moment marqué.</p>'}
<button type="button" class="btn btn-secondaire" data-act="marqueur-ici" data-id="${e.id}">Marquer le moment en cours de lecture</button></section>
${refs.length ? `<section class="carte"><h2>Questions liées</h2><ul>${refs.map(x => `<li><button type="button" class="lien-bouton" data-act="aller-a" data-t="${x.refAudio.t}">▶ ${mmss(x.refAudio.t)}</button> ${esc(x.texte)}</li>`).join('')}</ul></section>` : ''}
<section class="carte"><h2>Informations</h2>
<label for="e-titre">Titre</label><input id="e-titre" value="${esc(e.titre)}" data-change="enr-titre" data-id="${e.id}">
<label for="e-rdv">Rendez-vous associé</label><select id="e-rdv" data-change="enr-rdv" data-id="${e.id}"><option value="">Aucun</option>${options}</select>
<label for="e-notes">Notes ou transcription (à écrire ou corriger à la main)</label><textarea id="e-notes" rows="6" data-change="enr-notes" data-id="${e.id}">${esc(e.notes)}</textarea>
<p class="aide si-detaille">Transcription automatique : non configurée. Elle demande un service externe et votre accord explicite avant tout envoi.</p></section>
<div class="rangee"><button type="button" class="btn" data-act="enr-telecharger" data-id="${e.id}">Télécharger le fichier audio</button></div>
<button type="button" class="btn-danger" data-act="supprimer" data-col="enregistrements" data-id="${e.id}">Supprimer définitivement</button>`, { retour: e.rdvId ? `#/rdv/${e.rdvId}` : '#/enregistrer', lib: e.rdvId ? 'Le rendez-vous' : 'Enregistrements' });
}

// ================= Historique =================

function graphiqueSUV() {
  const pts = [...D.suv].filter(p => p.date && p.valeur != null).sort((a, b) => a.date.localeCompare(b.date));
  if (!pts.length) return '<p>Aucune valeur enregistrée.</p>';
  const mi = d => { const [y, m, j] = d.split('-').map(Number); return y * 12 + (m || 1) - 1 + ((j || 15) - 1) / 31; };
  const evts = D.evenements.filter(e => e.surGraphique && e.date).sort((a, b) => a.date.localeCompare(b.date));
  const xs = [...pts.map(p => mi(p.date)), ...evts.map(e => mi(e.date))];
  const x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 1;
  const W = 420, H = 270, g = 30, dr = 10, h0 = 30, b = 50;
  const ymax = Math.max(10, Math.ceil(Math.max(...pts.map(p => p.valeur))));
  const X = v => g + (v - x0) / (x1 - x0) * (W - g - dr);
  const Y = v => H - b - v / ymax * (H - b - h0);
  const lettres = 'ABCDEFGH';
  let s = `<svg viewBox="0 0 ${W} ${H}" class="graphique" role="img" aria-labelledby="suv-titre suv-desc"><title id="suv-titre">Évolution du SUVmax de L4</title><desc id="suv-desc">${pts.map(p => `${dateCourte(p.date)} : ${nombreFr(p.valeur)}`).join(' ; ')}</desc>`;
  for (let v = 0; v <= ymax; v += 5) s += `<line x1="${g}" x2="${W - dr}" y1="${Y(v)}" y2="${Y(v)}" class="grille-l"/><text x="${g - 6}" y="${Y(v) + 5}" class="axe" text-anchor="end">${v}</text>`;
  evts.forEach((e, i) => {
    const x = X(mi(e.date));
    s += `<line x1="${x}" x2="${x}" y1="${h0 - 8}" y2="${H - b}" class="evt-l"/><text x="${x}" y="${h0 - 12}" class="evt-t" text-anchor="middle">${lettres[i]}</text>`;
  });
  s += `<polyline points="${pts.map(p => `${X(mi(p.date))},${Y(p.valeur)}`).join(' ')}" class="courbe"/>`;
  pts.forEach(p => {
    const x = X(mi(p.date)), y = Y(p.valeur);
    s += `<circle cx="${x}" cy="${y}" r="5" class="pt"/><text x="${x}" y="${y - 11}" class="val" text-anchor="middle">${nombreFr(p.valeur)}</text><text x="${x}" y="${H - b + 20}" class="axe" text-anchor="middle">${esc(MOIS_ABR[Number(p.date.split('-')[1]) - 1])}</text><text x="${x}" y="${H - b + 38}" class="axe" text-anchor="middle">${p.date.slice(0, 4)}</text>`;
  });
  s += '</svg>';
  if (evts.length) s += `<ul class="legende">${evts.map((e, i) => `<li><strong>${lettres[i]}</strong> — ${esc(e.etiquetteGraphique || e.titre)} (${esc(dateEvt(e))})</li>`).join('')}</ul>`;
  return s;
}

function carteEvt(e) {
  const docs = D.documents.filter(d => d.evenementId === e.id);
  return `<article class="evt ${e.statut === 'contradictoire' ? 'evt-alerte' : ''}">
<p class="evt-date">${esc(dateEvt(e))}</p>
<p><span class="badge">${esc(e.type)}</span> ${e.statut ? `<span class="badge badge-${esc(e.statut)}">${esc(libelle(STATUTS_INFO, e.statut))}</span>` : ''}</p>
<h3>${esc(e.titre)}</h3>
${(e.details || []).length ? `<ul>${e.details.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
${e.important ? `<p class="important">${esc(e.important)}</p>` : ''}
<p class="aide">${[e.medecin, e.lieu].filter(Boolean).map(esc).join(' — ')}${e.source ? `<br>Source : ${esc(e.source)}` : ''}</p>
${docs.length ? `<p>Documents : ${docs.map(d => `<a class="lien" href="#/doc/${d.id}">${esc(d.titre)}</a>`).join(', ')}</p>` : ''}
<a class="lien si-detaille" href="#/modifier/evenements/${e.id}?retour=${encodeURIComponent('#/historique')}">Modifier</a></article>`;
}

function vueHistorique() {
  const f = S.filtres;
  const evts = [...D.evenements].sort((a, b) => b.date.localeCompare(a.date) || 0);
  const annees = [...new Set(evts.map(e => e.date.slice(0, 4)))].sort().reverse();
  const medecins = [...new Set(evts.map(e => e.medecin).filter(Boolean))].sort();
  const filtres = evts.filter(e => (!f.annee || e.date.startsWith(f.annee)) && (!f.type || e.type === f.type) && (!f.medecin || e.medecin === f.medecin) && (!f.theme || e.theme === f.theme));
  const sel = (n, l, opts) => `<div><label for="f-${n}">${l}</label><select id="f-${n}" data-change="filtre" data-f="${n}"><option value="">Tous</option>${opts.map(o => `<option ${f[n] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
  const nv = aVerifier().length;
  return cadre('Mon historique médical', `
${nv ? `<a class="carte carte-lien" href="#/verifier"><strong>Informations à vérifier (${nv})</strong><span>Points à confirmer avec l'équipe médicale</span></a>` : ''}
<section class="carte"><h2>Évolution du SUVmax de L4</h2>${graphiqueSUV()}
<p class="avertissement">Le SUV mesure l'activité métabolique. Il ne représente pas directement la quantité de cellules cancéreuses ni la gravité de la maladie. Son interprétation appartient à l'équipe médicale.</p>
<div class="si-detaille"><h3>Valeurs</h3><ul>${[...D.suv].sort((a, b) => a.date.localeCompare(b.date)).map(p => `<li>${esc(dateCourte(p.date))} : ${nombreFr(p.valeur)}${p.note ? ` — ${esc(p.note)}` : ''} <a class="lien" href="#/modifier/suv/${p.id}?retour=${encodeURIComponent('#/historique')}">Modifier</a></li>`).join('')}</ul>
<a class="lien" href="#/modifier/suv/nouveau?retour=${encodeURIComponent('#/historique')}">Ajouter une valeur</a></div></section>
<details class="replie" ${Object.values(f).some(Boolean) ? 'open' : ''}><summary>Filtrer</summary><div class="filtres">
${sel('annee', 'Année', annees)}${sel('type', 'Type', TYPES_EVT)}${sel('medecin', 'Médecin', medecins)}${sel('theme', 'Problème de santé', THEMES)}</div>
${Object.values(f).some(Boolean) ? '<button type="button" class="btn btn-secondaire" data-act="filtres-effacer">Tout afficher</button>' : ''}</details>
<div class="rangee"><a class="btn" href="#/modifier/evenements/nouveau?retour=${encodeURIComponent('#/historique')}">Ajouter un événement</a><a class="btn btn-secondaire" href="#/sante">Autres problèmes de santé et équipe</a></div>
<p class="aide">${filtres.length} événement${filtres.length > 1 ? 's' : ''}, du plus récent au plus ancien.</p>
<div class="chronologie">${filtres.map(carteEvt).join('')}</div>
<button type="button" class="btn btn-secondaire" data-act="imprimer-chrono">Imprimer la chronologie</button>`);
}

function vueVerifier() {
  const l = aVerifier();
  return cadre('Informations à vérifier', `<p>Ces points sont incomplets ou contradictoires. Ils peuvent être posés à l'équipe médicale.</p>
${l.length ? `<ul class="liste">${l.map(x => `<li><a class="ligne ${x.rouge ? 'ligne-alerte' : ''}" href="${x.h}"><strong>${esc(x.t)}</strong><span>${esc(x.s)}</span></a></li>`).join('')}</ul>` : '<p>Rien à vérifier pour le moment.</p>'}`, { retour: '#/historique', lib: 'Historique' });
}

function vueSante() {
  const p = D.patient;
  return cadre('Ma santé et mon équipe', `
<section class="carte"><h2>Mes renseignements</h2><dl class="infos">
${p.prenom || p.nom ? `<dt>Nom</dt><dd>${esc(p.prenom)} ${esc(p.nom)}</dd>` : ''}${p.naissance ? `<dt>Date de naissance</dt><dd>${esc(dateCourte(p.naissance))}</dd>` : ''}
${p.ville ? `<dt>Ville</dt><dd>${esc(p.ville)}</dd>` : ''}${p.langue ? `<dt>Langue</dt><dd>${esc(p.langue)}</dd>` : ''}${p.situation ? `<dt>Situation</dt><dd>${esc(p.situation)}</dd>` : ''}</dl>
<a class="btn btn-secondaire" href="#/modifier/patient/moi?retour=${encodeURIComponent('#/sante')}">Modifier</a></section>
<section class="carte"><h2>Autres problèmes de santé</h2>
<p class="aide">Les diagnostics, médicaments et doses sont à vérifier avec l'équipe médicale.</p>
<ul class="liste">${D.problemes.map(x => `<li><a class="ligne" href="#/modifier/problemes/${x.id}?retour=${encodeURIComponent('#/sante')}"><strong>${esc(x.titre)}</strong><span>${esc(libelle(STATUTS_PB, x.statut))}${x.details ? ' — ' + esc(x.details) : ''}</span></a></li>`).join('')}</ul>
<a class="btn btn-secondaire" href="#/modifier/problemes/nouveau?retour=${encodeURIComponent('#/sante')}">Ajouter</a></section>
<section class="carte"><h2>Mon équipe médicale</h2>
<ul class="liste">${D.contacts.map(c => `<li><a class="ligne" href="#/modifier/contacts/${c.id}?retour=${encodeURIComponent('#/sante')}"><strong>${esc(c.nom)}</strong><span>${esc(c.role)}${c.etablissement ? ' — ' + esc(c.etablissement) : ''}<br>${esc(c.coordonnees || 'Coordonnées à confirmer')}</span></a></li>`).join('')}</ul>
<a class="btn btn-secondaire" href="#/modifier/contacts/nouveau?retour=${encodeURIComponent('#/sante')}">Ajouter</a></section>
<section class="carte"><h2>Établissements</h2>
<ul class="liste">${D.etablissements.map(c => `<li><a class="ligne" href="#/modifier/etablissements/${c.id}?retour=${encodeURIComponent('#/sante')}"><strong>${esc(c.nom)}</strong><span>${esc(c.adresse || 'Adresse à confirmer')}</span></a></li>`).join('')}</ul>
<a class="btn btn-secondaire" href="#/modifier/etablissements/nouveau?retour=${encodeURIComponent('#/sante')}">Ajouter</a></section>`, { retour: '#/historique', lib: 'Historique' });
}

// ================= Documents =================

function vueDocuments() {
  const f = S.filtres.typeDoc || '';
  const docs = [...D.documents].filter(d => !f || d.type === f).sort((a, b) => (b.date || b.ajoute || '').localeCompare(a.date || a.ajoute || ''));
  return cadre('Mes documents', `<div class="rangee">
<label class="btn-principal btn-fichier">Photographier un document<input class="sr" type="file" accept="image/*" capture="environment" data-change="importer-doc"></label>
<label class="btn btn-fichier">Ajouter un fichier (PDF ou photo)<input class="sr" type="file" accept="application/pdf,image/*" data-change="importer-doc"></label></div>
<p id="etat-doc" role="status" class="aide">Les documents sont chiffrés sur cet appareil. L'original n'est jamais modifié.</p>
<label for="f-typedoc">Type</label><select id="f-typedoc" data-change="filtre-doc"><option value="">Tous</option>${TYPES_DOC.map(t => `<option ${t === f ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
${docs.length ? `<ul class="liste">${docs.map(d => `<li><a class="ligne" href="#/doc/${d.id}"><strong>${esc(d.titre)}</strong><span>${esc(d.type || '')}${d.date ? ' · ' + esc(dateCourte(d.date)) : ''}${d.medecin ? ' · ' + esc(d.medecin) : ''}</span></a></li>`).join('')}</ul>` : '<p>Aucun document pour le moment.</p>'}
<p class="aide si-detaille">Lecture automatique du texte (OCR) et résumé : non configurés dans cette version.</p>`);
}

async function importerDoc(fichier, extra = {}) {
  const etat = document.getElementById('etat-doc');
  if (etat) etat.textContent = 'Chiffrement en cours…';
  const d = { id: uid(), titre: fichier.name.replace(/\.[^.]+$/, '') || 'Document', type: fichier.type === 'application/pdf' ? 'Autre' : 'Autre', date: '', medecin: '', notes: '', evenementId: '', ajoute: new Date().toISOString(), fichier: { nom: fichier.name, mime: fichier.type || 'application/octet-stream', taille: fichier.size }, ...extra };
  try { await C.ecrireFichier('doc:' + d.id, fichier); }
  catch { if (etat) etat.textContent = "L'ajout a échoué (espace insuffisant ?)."; return null; }
  D.documents.push(d);
  await sauver('Ajout d\'un document');
  return d;
}

function vueDoc(id) {
  const d = parId('documents', id);
  if (!d) return cadre('Document', '<p>Ce document n\'existe plus.</p>', { retour: '#/documents', lib: 'Mes documents' });
  const evt = parId('evenements', d.evenementId);
  const estImage = /^image\//.test(d.fichier.mime);
  const estPdf = d.fichier.mime === 'application/pdf';
  S.apres.push(async () => {
    const zone = document.getElementById('apercu');
    try {
      const blob = await C.lireFichier('doc:' + d.id, d.fichier.mime);
      const url = URL.createObjectURL(blob); S.urls.push(url);
      S.urlDoc = url;
      if (estImage) zone.innerHTML = `<img src="${url}" alt="${esc(d.titre)}" class="apercu-img">`;
      else if (estPdf) zone.innerHTML = `<iframe src="${url}" title="${esc(d.titre)}" class="apercu-pdf"></iframe><a class="btn btn-secondaire" href="${url}" target="_blank" rel="noopener">Ouvrir en grand</a>`;
      else zone.innerHTML = '<p>Aperçu non disponible pour ce type de fichier. Utilisez « Télécharger ».</p>';
    } catch { zone.innerHTML = '<p>Le document n\'a pas pu être déchiffré.</p>'; }
  });
  return cadre(d.titre, `<p class="sous-titre">${esc(d.type || '')}${d.date ? ' · ' + esc(dateCourte(d.date)) : ''}${d.medecin ? ' · ' + esc(d.medecin) : ''}</p>
<div id="apercu" class="apercu"><p class="aide">Déchiffrement…</p></div>
${d.notes ? `<section class="carte"><h2>Notes</h2><p class="texte">${esc(d.notes)}</p></section>` : ''}
${evt ? `<p>Lié à : <a class="lien" href="#/historique">${esc(dateEvt(evt))} — ${esc(evt.titre)}</a></p>` : ''}
<p class="aide">Fichier original : ${esc(d.fichier.nom)} (${taille(d.fichier.taille)}), ajouté le ${esc(horodatage(d.ajoute))}.</p>
<div class="rangee"><a class="btn" href="#/modifier/documents/${d.id}?retour=${encodeURIComponent('#/doc/' + d.id)}">Modifier les informations</a>
<button type="button" class="btn btn-secondaire" data-act="doc-telecharger" data-id="${d.id}">Télécharger l'original</button></div>
<button type="button" class="btn-danger" data-act="supprimer" data-col="documents" data-id="${d.id}">Supprimer définitivement</button>`, { retour: '#/documents', lib: 'Mes documents' });
}

// ================= Symptômes =================

function graphiqueDouleur(jours) {
  const fin = aujourdhui();
  const dates = Array.from({ length: jours }, (_, i) => decalerJour(fin, i - jours + 1));
  const val = dates.map(d => { const l = D.symptomes.filter(s => s.date === d && s.douleur != null); return l.length ? Math.max(...l.map(s => s.douleur)) : null; });
  const W = 640, H = 240, g = 40, dr = 14, h0 = 16, b = 40;
  const X = i => g + i / Math.max(1, jours - 1) * (W - g - dr);
  const Y = v => H - b - v / 10 * (H - b - h0);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="graphique" role="img" aria-label="Douleur au dos sur ${jours} jours"><title>Douleur au dos, ${jours} derniers jours</title>`;
  for (const v of [0, 5, 10]) s += `<line x1="${g}" x2="${W - dr}" y1="${Y(v)}" y2="${Y(v)}" class="grille-l"/><text x="${g - 8}" y="${Y(v) + 5}" class="axe" text-anchor="end">${v}</text>`;
  let seg = [];
  const segs = [];
  val.forEach((v, i) => { if (v == null) { if (seg.length) segs.push(seg); seg = []; } else seg.push(`${X(i)},${Y(v)}`); });
  if (seg.length) segs.push(seg);
  segs.forEach(p => { s += `<polyline points="${p.join(' ')}" class="courbe"/>`; });
  val.forEach((v, i) => { if (v != null) s += `<circle cx="${X(i)}" cy="${Y(v)}" r="5" class="pt"><title>${dateCourte(dates[i])} : ${v}/10</title></circle>`; });
  const pas = jours <= 7 ? 1 : 7;
  dates.forEach((d, i) => { if (i % pas === 0 || i === jours - 1) { const [, m, j] = d.split('-').map(Number); s += `<text x="${X(i)}" y="${H - b + 22}" class="axe" text-anchor="middle">${j}/${m}</text>`; } });
  return s + '</svg>';
}

function vueSymptomes() {
  const ech = ECHELLES.map(([n, l, o]) => `<fieldset class="echelle"><legend>${l}</legend><div class="segments">${o.map((x, i) => `<label><input type="radio" name="${n}" value="${i}"><span>${esc(x)}</span></label>`).join('')}</div></fieldset>`).join('');
  const recents = [...D.symptomes].sort((a, b) => (b.date + b.heure).localeCompare(a.date + a.heure)).slice(0, 10);
  return cadre('Mes symptômes', `<p class="urgence-ligne">En cas d'urgence : <a href="tel:911">911</a> · Info-Santé : <a href="tel:811">811</a></p>
<form data-form="symptome" class="carte">
<h2>Comment vous sentez-vous aujourd'hui ?</h2>
<fieldset class="echelle"><legend>Douleur au dos (0 = aucune, 10 = la pire)</legend><div class="douleur">${Array.from({ length: 11 }, (_, i) => `<label><input type="radio" name="douleur" value="${i}"><span>${i}</span></label>`).join('')}</div></fieldset>
<fieldset class="echelle"><legend>La douleur est présente…</legend><div class="segments">${[['repos', 'Au repos'], ['mouvement', 'En bougeant'], ['nuit', 'La nuit']].map(([v, l]) => `<label><input type="checkbox" name="contexte" value="${v}"><span>${l}</span></label>`).join('')}</div></fieldset>
<label for="s-loc">Où ? (facultatif)</label><input id="s-loc" name="localisation" placeholder="ex. bas du dos, côté gauche">
<fieldset class="echelle"><legend>Chute depuis hier ?</legend><div class="segments"><label><input type="radio" name="chute" value="non"><span>Non</span></label><label><input type="radio" name="chute" value="oui"><span>Oui</span></label></div></fieldset>
<details class="replie"><summary>Fatigue, sommeil, appétit, équilibre…</summary>${ech}</details>
<details class="replie"><summary>Symptômes inhabituels</summary>
<p class="aide">Cochez si vous avez remarqué l'un de ces changements :</p>
${SIGNES_URGENTS.map(([v, l]) => `<label class="case"><input type="checkbox" name="urgent" value="${v}"><span>${esc(l)}</span></label>`).join('')}</details>
<label for="s-notes">Autre chose à noter ?</label><textarea id="s-notes" name="notes" rows="2"></textarea>
<p class="aide">Pour dicter, touchez le micro du clavier.</p>
<button class="btn-principal">Enregistrer</button></form>
<section class="carte"><h2>Ma douleur au dos</h2>
<div class="rangee"><button type="button" class="btn ${S.periode === 7 ? '' : 'btn-secondaire'}" data-act="periode" data-n="7" aria-pressed="${S.periode === 7}">7 jours</button><button type="button" class="btn ${S.periode === 30 ? '' : 'btn-secondaire'}" data-act="periode" data-n="30" aria-pressed="${S.periode === 30}">30 jours</button></div>
${graphiqueDouleur(S.periode)}</section>
${recents.length ? `<section class="carte"><h2>Dernières entrées</h2><ul class="liste-simple">${recents.map(s => `<li><strong>${esc(dateCourte(s.date))}</strong>${s.douleur != null ? ` — douleur ${s.douleur}/10` : ''}${s.chute === 'oui' ? ' — chute' : ''}${(s.urgents || []).length ? ' — <span class="important">symptôme inhabituel signalé</span>' : ''}${s.notes ? `<br>${esc(s.notes)}` : ''} <button type="button" class="lien-bouton si-detaille" data-act="supprimer" data-col="symptomes" data-id="${s.id}">Supprimer</button></li>`).join('')}</ul></section>` : ''}
<button type="button" class="btn btn-secondaire" data-act="imprimer-symptomes">Résumé pour le médecin (30 jours)</button>`);
}

function vueAlerte() {
  return cadre('À faire évaluer rapidement', `<div class="alerte" role="alert">
<p><strong>Vous avez signalé un symptôme qui doit être évalué rapidement par un professionnel de la santé.</strong></p>
<p>Si le symptôme est soudain, grave, ou si vous êtes inquiète : appelez le <strong>911</strong>.</p>
<a class="btn-urgence" href="tel:911">Appeler le 911</a>
<p>Sinon, appelez aujourd'hui votre équipe d'oncologie ou Info-Santé au 811.</p>
<a class="btn" href="tel:811">Appeler Info-Santé 811</a>
<p class="aide">Cette application ne peut pas juger de la gravité d'un symptôme. En cas de doute, demandez de l'aide.</p></div>`, { retour: '#/symptomes', lib: 'Mes symptômes' });
}

// ================= Médicaments =================

function vueMedicaments() {
  const champ = (l, v) => v ? `<dt>${l}</dt><dd>${esc(v)}</dd>` : '';
  return cadre('Mes médicaments', `<p class="avis">Ne modifiez ou n'arrêtez jamais un médicament sans en parler à votre médecin ou à votre pharmacien. Les doses ci-dessous doivent être vérifiées.</p>
${D.medicaments.map(m => {
    const photos = D.documents.filter(d => d.medicamentId === m.id);
    return `<article class="carte"><h2>${esc(m.nom)} ${m.statut && m.statut !== 'confirme' ? `<span class="pastille">${esc(libelle(STATUTS_MED, m.statut))}</span>` : ''}</h2>
<dl class="infos">${champ('Dose', m.dosage)}${champ('Fréquence', m.frequence)}${champ('Raison', m.raison)}${champ('Prescrit par', m.prescripteur)}${champ('Début', m.debut ? dateCourte(m.debut) : '')}${champ('Fin', m.fin ? dateCourte(m.fin) : '')}${champ('Effets secondaires', m.effets)}${champ('Notes', m.notes)}</dl>
${photos.length ? `<p>Photos : ${photos.map(p => `<a class="lien" href="#/doc/${p.id}">${esc(p.titre)}</a>`).join(', ')}</p>` : ''}
<div class="rangee"><a class="btn btn-secondaire" href="#/modifier/medicaments/${m.id}">Modifier</a>
<label class="btn btn-secondaire btn-fichier">Photographier le contenant<input class="sr" type="file" accept="image/*" capture="environment" data-change="photo-med" data-id="${m.id}"></label></div></article>`;
  }).join('') || '<p>Aucun médicament inscrit.</p>'}
<p id="etat-doc" role="status" class="aide"></p>
<div class="rangee"><a class="btn" href="#/modifier/medicaments/nouveau">Ajouter un médicament</a><button type="button" class="btn btn-secondaire" data-act="imprimer-meds">Imprimer la liste</button></div>
<p class="aide si-detaille">Rappels de prise : pas encore disponibles dans cette version.</p>`);
}

// ================= Comptes rendus =================

function vueComptesRendus() {
  const liste = [...D.rdv].sort(triRdv).reverse().filter(r => r.compteRendu || r.decisions || r.prochainesEtapes || enrDe(r.id).length || r.date <= aujourdhui());
  return cadre('Mes comptes rendus', `<p>Après chaque rendez-vous, écrivez ou dictez ce que le médecin a dit, les décisions et les prochaines étapes.</p>
${liste.length ? `<ul class="liste">${liste.map(r => `<li><a class="ligne" href="#/rdv/${r.id}"><strong>${esc(dateLongue(r.date))} — ${esc(r.medecin || '')}</strong><span>${r.compteRendu ? esc(r.compteRendu.slice(0, 140)) + (r.compteRendu.length > 140 ? '…' : '') : 'Pas encore de compte rendu'}${enrDe(r.id).length ? ` · ${enrDe(r.id).length} enregistrement(s)` : ''}</span></a></li>`).join('')}</ul>` : '<p>Aucun compte rendu pour le moment. Ils apparaîtront ici après vos rendez-vous.</p>'}
<p class="aide si-detaille">Transcription et compte rendu automatiques : non configurés. Voir la liste des limites dans le guide.</p>`);
}

// ================= Proches =================

function vueProches() {
  const r = prochainRdv() || [...D.rdv].sort(triRdv).reverse()[0] || null;
  return cadre('Mes proches', `<ul class="liste">${D.proches.map(p => `<li><div class="ligne"><strong>${esc(p.nom)}</strong><span>${esc(p.lien || '')}${p.telephone ? ` · <a href="tel:${esc(p.telephone.replace(/[^\d+]/g, ''))}">${esc(p.telephone)}</a>` : ''}${p.notes ? `<br>${esc(p.notes)}` : ''}</span><a class="lien" href="#/modifier/proches/${p.id}?retour=${encodeURIComponent('#/proches')}">Modifier</a></div></li>`).join('')}</ul>
<a class="btn btn-secondaire" href="#/modifier/proches/nouveau?retour=${encodeURIComponent('#/proches')}">Ajouter un proche</a>
${r ? blocTaches(r).replace('<h2>Organisation avec mes proches</h2>', `<h2>${rdvPasse(r) ? 'Suivi du rendez-vous' : 'Organisation'} du ${esc(dateCourte(r.date))}</h2>`) : ''}
<section class="carte"><h2>Partager avec un proche</h2>
<p>Rien n'est partagé automatiquement. Pour donner une information à un proche, imprimez ou enregistrez en PDF la fiche voulue, puis remettez-la vous-même.</p>
<a class="btn" href="#/exports">Choisir quoi partager</a>
<p class="aide si-detaille">Des comptes séparés pour les proches, avec permissions que vous pouvez retirer, demandent un serveur sécurisé. Cette version n'en a pas : le carnet reste uniquement sur cet appareil.</p></section>`);
}

// ================= Formulaires génériques =================

const optsRdv = () => [['', 'Aucun'], ...[...D.rdv].sort(triRdv).reverse().map(r => [r.id, nomRdv(r)])];
const optsEvt = () => [['', 'Aucun'], ...[...D.evenements].sort((a, b) => b.date.localeCompare(a.date)).map(e => [e.id, `${dateEvt(e)} — ${e.titre}`])];
const simple = l => l.map(x => [x, x]);

const SCHEMAS = {
  rdv: { titre: 'le rendez-vous', retour: id => `#/rdv/${id}`, champs: [
    { n: 'date', l: 'Date', t: 'date', requis: true }, { n: 'heure', l: 'Heure', t: 'time' }, { n: 'heureAConfirmer', l: 'Heure à confirmer', t: 'case' },
    { n: 'medecin', l: 'Médecin' }, { n: 'specialite', l: 'Spécialité' }, { n: 'lieu', l: 'Lieu' }, { n: 'adresse', l: 'Adresse' },
    { n: 'motif', l: 'Motif', t: 'zone' }, { n: 'accompagnateur', l: 'Personne qui m\'accompagne' },
    { n: 'documentsAApporter', l: 'Documents à apporter (un par ligne)', t: 'liste' }, { n: 'notesAvant', l: 'Notes avant le rendez-vous', t: 'zone' },
    { n: 'compteRendu', l: 'Compte rendu : ce que le médecin a dit', t: 'zone', aide: 'Pour dicter, touchez le micro du clavier.' },
    { n: 'decisions', l: 'Décisions', t: 'zone' }, { n: 'prochainesEtapes', l: 'Prochaines étapes', t: 'zone' }] },
  questions: { titre: 'la question', retour: (id, o) => o.rdvId ? `#/rdvq/${o.rdvId}` : '#/rdv', champs: [
    { n: 'texte', l: 'Question', t: 'zone', requis: true }, { n: 'categorie', l: 'Catégorie', t: 'choix', o: () => simple(CATEGORIES) },
    { n: 'prioritaire', l: 'Question prioritaire (affichée en premier)', t: 'case' }, { n: 'rdvId', l: 'Rendez-vous', t: 'choix', o: optsRdv }] },
  taches: { titre: 'la tâche', retour: (id, o) => o.rdvId ? `#/rdv/${o.rdvId}` : '#/proches', champs: [
    { n: 'quoi', l: 'Tâche', requis: true }, { n: 'qui', l: 'Qui s\'en occupe ?', t: 'choix', o: personnes }, { n: 'fait', l: 'Fait', t: 'case' }, { n: 'rdvId', l: 'Rendez-vous', t: 'choix', o: optsRdv }] },
  evenements: { titre: 'l\'événement', retour: () => '#/historique', champs: [
    { n: 'date', l: 'Date', requis: true, aide: 'Format AAAA-MM-JJ, ou AAAA-MM si le jour est inconnu, ou AAAA.' },
    { n: 'dateLibelle', l: 'Date affichée (facultatif)', aide: 'Ex. « Automne 2026 » si la date exacte est inconnue.' },
    { n: 'type', l: 'Type', t: 'choix', o: () => simple(TYPES_EVT) }, { n: 'titre', l: 'Titre', requis: true },
    { n: 'details', l: 'Détails (un par ligne)', t: 'liste' }, { n: 'important', l: 'Mise en garde', t: 'zone' },
    { n: 'medecin', l: 'Médecin' }, { n: 'lieu', l: 'Lieu' }, { n: 'theme', l: 'Problème de santé', t: 'choix', o: () => [['', '—'], ...simple(THEMES)] },
    { n: 'statut', l: 'Fiabilité de l\'information', t: 'choix', o: () => STATUTS_INFO }, { n: 'source', l: 'Source' },
    { n: 'surGraphique', l: 'Afficher sur le graphique du SUV', t: 'case' }, { n: 'etiquetteGraphique', l: 'Étiquette sur le graphique' }] },
  suv: { titre: 'la valeur de SUVmax', retour: () => '#/historique', champs: [
    { n: 'date', l: 'Date de l\'examen', requis: true, aide: 'Format AAAA-MM-JJ ou AAAA-MM.' }, { n: 'valeur', l: 'SUVmax de L4', t: 'nombre', requis: true }, { n: 'note', l: 'Note' }] },
  problemes: { titre: 'le problème de santé', retour: () => '#/sante', champs: [
    { n: 'titre', l: 'Problème', requis: true }, { n: 'details', l: 'Détails', t: 'zone' }, { n: 'statut', l: 'Statut', t: 'choix', o: () => STATUTS_PB }] },
  medicaments: { titre: 'le médicament', retour: () => '#/medicaments', champs: [
    { n: 'nom', l: 'Nom', requis: true }, { n: 'dosage', l: 'Dose' }, { n: 'frequence', l: 'Fréquence' }, { n: 'raison', l: 'Raison' },
    { n: 'prescripteur', l: 'Médecin prescripteur' }, { n: 'debut', l: 'Date de début', t: 'date' }, { n: 'fin', l: 'Date de fin', t: 'date' },
    { n: 'effets', l: 'Effets secondaires remarqués', t: 'zone' }, { n: 'notes', l: 'Notes', t: 'zone' }, { n: 'statut', l: 'Statut', t: 'choix', o: () => STATUTS_MED }] },
  documents: { titre: 'le document', retour: id => `#/doc/${id}`, champs: [
    { n: 'titre', l: 'Titre', requis: true }, { n: 'type', l: 'Type', t: 'choix', o: () => simple(TYPES_DOC) }, { n: 'date', l: 'Date du document', t: 'date' },
    { n: 'medecin', l: 'Médecin' }, { n: 'evenementId', l: 'Lier à un événement de l\'historique', t: 'choix', o: optsEvt }, { n: 'notes', l: 'Notes et conclusions principales', t: 'zone' }] },
  contacts: { titre: 'le membre de l\'équipe', retour: () => '#/sante', champs: [
    { n: 'nom', l: 'Nom', requis: true }, { n: 'role', l: 'Rôle ou spécialité' }, { n: 'etablissement', l: 'Établissement' }, { n: 'coordonnees', l: 'Coordonnées', t: 'zone' }, { n: 'notes', l: 'Notes', t: 'zone' }] },
  etablissements: { titre: 'l\'établissement', retour: () => '#/sante', champs: [
    { n: 'nom', l: 'Nom', requis: true }, { n: 'adresse', l: 'Adresse', t: 'zone' }, { n: 'notes', l: 'Notes', t: 'zone' }] },
  proches: { titre: 'le proche', retour: () => '#/proches', champs: [
    { n: 'nom', l: 'Nom', requis: true }, { n: 'lien', l: 'Lien (ex. fils)' }, { n: 'telephone', l: 'Téléphone', t: 'tel' }, { n: 'courriel', l: 'Courriel', t: 'email' }, { n: 'notes', l: 'Notes', t: 'zone' }] },
  patient: { titre: 'mes renseignements', retour: () => '#/sante', champs: [
    { n: 'prenom', l: 'Prénom' }, { n: 'nom', l: 'Nom' }, { n: 'naissance', l: 'Date de naissance', t: 'date' }, { n: 'ville', l: 'Ville' }, { n: 'langue', l: 'Langue' },
    { n: 'situation', l: 'Situation (ex. vit seule)' }, { n: 'resume', l: 'Résumé médical (pour la fiche d\'une page)', t: 'zone' }] }
};

function champHTML(c, v) {
  const id = 'f-' + c.n;
  const aide = c.aide ? `<p class="aide" id="${id}-aide">${esc(c.aide)}</p>` : '';
  const ad = c.aide ? ` aria-describedby="${id}-aide"` : '';
  const req = c.requis ? ' required' : '';
  const lab = `<label for="${id}">${esc(c.l)}${c.requis ? ' <span aria-hidden="true">*</span>' : ''}</label>`;
  switch (c.t) {
    case 'zone': return `${lab}<textarea id="${id}" name="${c.n}" rows="4"${req}${ad}>${esc(v)}</textarea>${aide}`;
    case 'liste': return `${lab}<textarea id="${id}" name="${c.n}" rows="4"${ad}>${esc((v || []).join('\n'))}</textarea>${aide}`;
    case 'case': return `<label class="case"><input type="checkbox" id="${id}" name="${c.n}" ${v ? 'checked' : ''}><span>${esc(c.l)}</span></label>${aide}`;
    case 'choix': return `${lab}<select id="${id}" name="${c.n}"${ad}>${c.o().map(([k, l]) => `<option value="${esc(k)}" ${String(v ?? '') === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${aide}`;
    case 'nombre': return `${lab}<input id="${id}" name="${c.n}" inputmode="decimal" value="${v == null ? '' : esc(String(v).replace('.', ','))}"${req}${ad}>${aide}`;
    default: return `${lab}<input id="${id}" name="${c.n}" type="${c.t || 'text'}" value="${esc(v)}"${req}${ad}>${aide}`;
  }
}

function vueModifier(col, id, q) {
  const sc = SCHEMAS[col];
  if (!sc) return cadre('Introuvable', '');
  const nouveau = id === 'nouveau';
  let o;
  if (col === 'patient') o = D.patient;
  else if (nouveau) o = { rdvId: q.get('rdv') || '', categorie: 'Autres questions', statut: col === 'medicaments' ? 'verifier' : (col === 'evenements' ? 'documente' : (col === 'problemes' ? 'rapporte' : '')), type: col === 'evenements' ? 'Examen' : '' };
  else o = parId(col, id);
  if (!o) return cadre('Introuvable', '<p>Cet élément n\'existe plus.</p>');
  const retour = q.get('retour') || (nouveau ? (col === 'rdv' ? '#/rdv' : sc.retour('', o)) : sc.retour(id, o));
  const supprimable = !nouveau && col !== 'patient';
  return cadre(`${nouveau ? 'Ajouter' : 'Modifier'} ${sc.titre}`, `<form data-form="modifier" data-col="${col}" data-id="${esc(id)}" data-retour="${esc(retour)}" class="pile formulaire">
${sc.champs.map(c => champHTML(c, o[c.n])).join('')}
<button class="btn-principal">Enregistrer</button>
<a class="btn btn-secondaire" href="${esc(retour)}">Annuler</a></form>
${supprimable ? `<button type="button" class="btn-danger" data-act="supprimer" data-col="${col}" data-id="${esc(id)}" data-retour="${esc(retour)}">Supprimer</button>` : ''}`, { retour, lib: 'Retour' });
}

async function soumettreModif(form) {
  const { col, id, retour } = form.dataset;
  const sc = SCHEMAS[col];
  const fd = new FormData(form);
  const v = {};
  for (const c of sc.champs) {
    if (c.t === 'case') v[c.n] = fd.has(c.n);
    else if (c.t === 'liste') v[c.n] = String(fd.get(c.n) || '').split('\n').map(x => x.trim()).filter(Boolean);
    else if (c.t === 'nombre') { const x = parseFloat(String(fd.get(c.n) || '').replace(',', '.')); v[c.n] = isNaN(x) ? null : x; }
    else v[c.n] = String(fd.get(c.n) || '').trim();
  }
  if (col === 'evenements' || col === 'suv') {
    if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(v.date)) { alert('La date doit avoir la forme AAAA-MM-JJ, AAAA-MM ou AAAA (ex. 2026-12-01).'); return; }
  }
  let o;
  if (col === 'patient') { Object.assign(D.patient, v); }
  else if (id === 'nouveau') { o = { id: uid(), ...v }; if (col === 'documents') o.ajoute = new Date().toISOString(); D[col].push(o); }
  else { o = parId(col, id); Object.assign(o, v); }
  await sauver(`${id === 'nouveau' ? 'Ajout' : 'Modification'} : ${sc.titre}`);
  S.message = 'Enregistré.';
  const cible = (id === 'nouveau' && col === 'rdv') ? `#/rdv/${o.id}` : retour;
  aller(cible);
}

async function supprimer(col, id, retour) {
  const o = parId(col, id);
  if (!o) return;
  const textes = {
    enregistrements: 'Supprimer définitivement cet enregistrement ? Il ne pourra pas être récupéré.',
    documents: 'Supprimer définitivement ce document ? Il ne pourra pas être récupéré.',
    rdv: 'Supprimer ce rendez-vous, ses questions et ses tâches ? Les enregistrements sont conservés.'
  };
  if (!confirm(textes[col] || 'Supprimer cet élément ?')) return;
  if (col === 'enregistrements') { await C.effacerFichier('aud:' + id); D.questions.forEach(q => { if (q.refAudio && q.refAudio.enrId === id) q.refAudio = null; }); }
  if (col === 'documents') await C.effacerFichier('doc:' + id);
  if (col === 'rdv') { D.questions = D.questions.filter(q => q.rdvId !== id); D.taches = D.taches.filter(t => t.rdvId !== id); D.enregistrements.forEach(e => { if (e.rdvId === id) e.rdvId = null; }); }
  if (col === 'evenements') D.documents.forEach(d => { if (d.evenementId === id) d.evenementId = ''; });
  D[col] = D[col].filter(x => x.id !== id);
  await sauver(`Suppression : ${(SCHEMAS[col] || {}).titre || col}`);
  S.message = 'Supprimé.';
  const defaut = { enregistrements: '#/enregistrer', documents: '#/documents', rdv: '#/rdv', symptomes: '#/symptomes' };
  aller(retour || defaut[col] || '#/accueil');
}

// ================= Réglages =================

function vueReglages() {
  const r = D.reglages;
  const radio = (n, v, l) => `<label><input type="radio" name="${n}" value="${v}" data-change="reglage" ${String(r[n]) === String(v) ? 'checked' : ''}><span>${l}</span></label>`;
  S.apres.push(async () => {
    const z = document.getElementById('stockage');
    const e = await C.estimationStockage();
    let persist = false; try { persist = await navigator.storage.persisted(); } catch { /* rien */ }
    if (z) z.textContent = `${e ? `Espace utilisé : ${taille(e.usage)}. ` : ''}${persist ? 'Stockage protégé contre l\'effacement automatique.' : 'Le navigateur pourrait effacer les données s\'il manque d\'espace : faites des sauvegardes régulières.'}`;
  });
  return cadre('Réglages et sécurité', `
<section class="carte"><h2>Affichage</h2>
<fieldset class="echelle"><legend>Taille du texte</legend><div class="segments">${radio('taille', 1, 'Normal')}${radio('taille', 2, 'Grand')}${radio('taille', 3, 'Très grand')}</div></fieldset>
<fieldset class="echelle"><legend>Affichage</legend><div class="segments">${radio('mode', 'simple', 'Simplifié')}${radio('mode', 'detaille', 'Détaillé')}</div></fieldset></section>
<section class="carte"><h2>Verrouillage automatique</h2>
<label for="r-verrou">Verrouiller après une inactivité de</label>
<select id="r-verrou" data-change="reglage-verrou">${[2, 5, 10, 15].map(m => `<option value="${m}" ${r.verrou === m ? 'selected' : ''}>${m} minutes</option>`).join('')}</select>
<p class="aide">Pendant un enregistrement, le carnet ne se verrouille pas tout seul.</p></section>
<section class="carte"><h2>Changer mon code</h2>
<form data-form="changer-code" class="pile">
<label for="cc-1">Code actuel</label><input id="cc-1" type="password" name="ancien" autocomplete="current-password" required>
<label for="cc-2">Nouveau code (au moins 6 caractères)</label><input id="cc-2" type="password" name="nouveau" autocomplete="new-password" minlength="6" required>
<label for="cc-3">Retapez le nouveau code</label><input id="cc-3" type="password" name="nouveau2" autocomplete="new-password" minlength="6" required>
<button class="btn">Changer le code</button><p id="etat-code" role="status" class="aide"></p></form></section>
<section class="carte"><h2>Sauvegarde</h2>
<p>La sauvegarde contient tout le carnet, y compris les enregistrements et les documents. Elle reste chiffrée : il faut le code d'accès (celui en vigueur au moment de la sauvegarde) pour la restaurer.</p>
<button type="button" class="btn" data-act="sauvegarde">Télécharger une sauvegarde chiffrée</button>
<p id="etat-sauvegarde" role="status" class="aide"></p>
<details class="replie"><summary>Restaurer une sauvegarde</summary><form data-form="restaurer" class="pile">
<label for="rr-f">Fichier de sauvegarde</label><input id="rr-f" type="file" name="fichier" accept=".json,application/json" required>
<label for="rr-c">Code d'accès de cette sauvegarde</label><input id="rr-c" type="password" name="code" autocomplete="current-password" required>
<button class="btn">Restaurer (remplace le carnet actuel)</button></form></details>
<details class="replie"><summary>Importer un dossier préparé</summary>
<p>Remplace l'historique, les rendez-vous, les questions et l'équipe par ceux du fichier. Les enregistrements, documents et symptômes sont conservés.</p>
<label class="btn btn-fichier">Choisir le fichier du dossier<input class="sr" type="file" accept=".json,application/json" data-change="importer-dossier"></label></details>
<p id="stockage" class="aide"></p></section>
<section class="carte"><h2>Dossier partagé</h2>
<p>${D.versionPartagee ? `Dernière version reçue : ${esc(horodatage(D.versionPartagee))}.` : 'Aucune version partagée reçue sur cet appareil.'}</p>
<p class="aide">À chaque ouverture, le carnet vérifie s'il existe une version plus récente et l'ajoute. Ce que vous ajoutez sur cet appareil reste sur cet appareil.</p></section>
<section class="carte"><h2>Comment vos données sont protégées</h2><ul>
<li>Tout le carnet est chiffré sur cet appareil (AES-256). Sans le code, le contenu est illisible.</li>
<li>Rien n'est envoyé sur Internet : pas de serveur, pas de publicité, pas de suivi.</li>
<li>Le carnet se verrouille automatiquement après une période d'inactivité.</li>
<li>Gardez aussi un code de verrouillage sur le téléphone lui-même.</li></ul></section>
<details class="replie si-detaille"><summary>Journal des accès et modifications</summary><ul class="journal">${D.journal.slice(0, 80).map(j => `<li>${esc(horodatage(j.quand))} — ${esc(j.action)}</li>`).join('')}</ul></details>
<button type="button" class="btn-danger" data-act="tout-effacer">Effacer toutes les données de cet appareil</button>`);
}

// ================= Impression / export =================

function confirmerPartage() {
  return confirm('Ce document contient des renseignements médicaux personnels. Continuer vers l\'impression ou l\'enregistrement en PDF ?');
}

function imprimer(titre, html) {
  if (!confirmerPartage()) return;
  journal(`Impression ou export : ${titre}`);
  sauver();
  const zone = document.getElementById('print');
  const p = D.patient;
  zone.innerHTML = `<div class="imp-entete"><strong>${esc([p.prenom, p.nom].filter(Boolean).join(' '))}</strong>${p.naissance ? ` — née le ${esc(dateCourte(p.naissance))}` : ''}<span>Imprimé le ${esc(dateCourte(aujourdhui()))}</span></div><h1>${esc(titre)}</h1>${html}`;
  const ancien = document.title;
  document.title = titre;
  window.print();
  setTimeout(() => { document.title = ancien; zone.innerHTML = ''; }, 1000);
}

function htmlFiche(r) {
  const qs = questionsDe(r.id);
  const bloc = l => `<ul class="imp-q">${l.map(q => `<li><span class="boite">${q.cochee ? '☑' : '☐'}</span> ${esc(q.texte)}${q.reponse ? `<div class="imp-rep">${esc(q.reponse)}</div>` : '<div class="imp-ligne"></div>'}</li>`).join('')}</ul>`;
  const prio = qs.filter(q => q.prioritaire);
  const cats = CATEGORIES.map(c => [c, qs.filter(q => !q.prioritaire && (q.categorie || 'Autres questions') === c)]).filter(([, l]) => l.length);
  return `<table class="imp-t"><tr><th>Date</th><td>${esc(dateLongue(r.date))}${r.heure ? ', ' + esc(heureFr(r.heure)) + (r.heureAConfirmer ? ' (à confirmer)' : '') : ''}</td></tr>
<tr><th>Médecin</th><td>${esc(r.medecin)}${r.specialite ? ' — ' + esc(r.specialite) : ''}</td></tr><tr><th>Lieu</th><td>${esc(r.lieu)} ${esc(r.adresse || '')}</td></tr>
<tr><th>Motif</th><td>${esc(r.motif)}</td></tr><tr><th>Accompagnée par</th><td>${esc(r.accompagnateur)}</td></tr>
${(r.documentsAApporter || []).length ? `<tr><th>À apporter</th><td>${r.documentsAApporter.map(esc).join(' · ')}</td></tr>` : ''}</table>
${prio.length ? `<h2>Questions prioritaires</h2>${bloc(prio)}` : ''}${cats.map(([c, l]) => `<h2>${esc(c)}</h2>${bloc(l)}`).join('')}`;
}

function htmlResume() {
  const p = D.patient;
  const r = prochainRdv();
  const recents = [...D.evenements].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const ver = D.evenements.filter(e => e.statut === 'contradictoire');
  return `<table class="imp-t"><tr><th>Nom</th><td>${esc(p.prenom)} ${esc(p.nom)}</td></tr><tr><th>Date de naissance</th><td>${esc(dateCourte(p.naissance))}</td></tr><tr><th>Langue</th><td>${esc(p.langue)}</td></tr><tr><th>Ville</th><td>${esc(p.ville)}</td></tr>${p.situation ? `<tr><th>Situation</th><td>${esc(p.situation)}</td></tr>` : ''}</table>
${p.resume ? `<h2>Résumé</h2><p>${esc(p.resume).replace(/\n/g, '<br>')}</p>` : ''}
${ver.length ? `<h2>À vérifier</h2><ul>${ver.map(e => `<li><strong>${esc(e.titre)}</strong> ${esc((e.details || []).join(' '))}</li>`).join('')}</ul>` : ''}
<h2>Événements récents</h2><ul>${recents.map(e => `<li><strong>${esc(dateEvt(e))}</strong> — ${esc(e.titre)}${e.statut ? ` <em>(${esc(libelle(STATUTS_INFO, e.statut))})</em>` : ''}</li>`).join('')}</ul>
<h2>Autres problèmes de santé</h2><ul>${D.problemes.map(x => `<li>${esc(x.titre)} <em>(${esc(libelle(STATUTS_PB, x.statut))})</em></li>`).join('')}</ul>
<h2>Médicaments</h2><ul>${D.medicaments.map(m => `<li>${esc(m.nom)} — ${esc(m.dosage || 'dose ?')} — ${esc(m.frequence || 'fréquence ?')} <em>(${esc(libelle(STATUTS_MED, m.statut))})</em></li>`).join('') || '<li>Aucun inscrit</li>'}</ul>
<h2>Équipe médicale</h2><ul>${D.contacts.map(c => `<li>${esc(c.nom)} — ${esc(c.role)}</li>`).join('')}</ul>
${r ? `<h2>Prochain rendez-vous</h2><p>${esc(dateLongue(r.date))} — ${esc(r.medecin)} — ${esc(r.lieu)}</p>` : ''}
<p class="imp-note">Document préparé par la patiente et ses proches à partir de rapports et d'informations rapportées. Il ne remplace pas le dossier médical officiel.</p>`;
}

function htmlChrono(detail) {
  return [...D.evenements].sort((a, b) => a.date.localeCompare(b.date)).map(e => `<div class="imp-evt"><strong>${esc(dateEvt(e))} — ${esc(e.titre)}</strong> <em>(${esc(e.type)}${e.statut ? ', ' + esc(libelle(STATUTS_INFO, e.statut)) : ''})</em>
${(e.details || []).length ? `<ul>${e.details.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}${e.important ? `<p><strong>${esc(e.important)}</strong></p>` : ''}${detail && (e.medecin || e.source) ? `<p class="imp-note">${esc([e.medecin, e.lieu, e.source].filter(Boolean).join(' — '))}</p>` : ''}</div>`).join('');
}

function htmlMeds() {
  return `<table class="imp-t imp-grille"><tr><th>Médicament</th><th>Dose</th><th>Fréquence</th><th>Raison</th><th>Prescripteur</th><th>Statut</th></tr>
${D.medicaments.map(m => `<tr><td>${esc(m.nom)}</td><td>${esc(m.dosage)}</td><td>${esc(m.frequence)}</td><td>${esc(m.raison)}</td><td>${esc(m.prescripteur)}</td><td>${esc(libelle(STATUTS_MED, m.statut))}</td></tr>`).join('')}</table>`;
}

function htmlSymptomes() {
  const debut = decalerJour(aujourdhui(), -29);
  const l = D.symptomes.filter(s => s.date >= debut).sort((a, b) => (a.date + a.heure).localeCompare(b.date + b.heure));
  const d = l.filter(s => s.douleur != null).map(s => s.douleur);
  const ech = n => { const e = ECHELLES.find(x => x[0] === n); return v => v == null ? '' : e[2][v]; };
  return `<p>Du ${esc(dateCourte(debut))} au ${esc(dateCourte(aujourdhui()))} : ${l.length} entrée(s).${d.length ? ` Douleur au dos : moyenne ${nombreFr(d.reduce((a, b) => a + b, 0) / d.length)}/10, maximum ${Math.max(...d)}/10.` : ''} Chutes signalées : ${l.filter(s => s.chute === 'oui').length}.</p>
<table class="imp-t imp-grille"><tr><th>Date</th><th>Douleur</th><th>Quand</th><th>Fatigue</th><th>Sommeil</th><th>Équilibre</th><th>Chute</th><th>Notes et signes inhabituels</th></tr>
${l.map(s => `<tr><td>${esc(dateCourte(s.date))}</td><td>${s.douleur ?? ''}</td><td>${esc((s.contextes || []).join(', '))}</td><td>${esc(ech('fatigue')(s.fatigue))}</td><td>${esc(ech('sommeil')(s.sommeil))}</td><td>${esc(ech('equilibre')(s.equilibre))}</td><td>${s.chute === 'oui' ? 'Oui' : ''}</td><td>${esc(s.notes)}${(s.urgents || []).length ? ' — ' + esc(s.urgents.map(u => libelle(SIGNES_URGENTS, u)).join(', ')) : ''}</td></tr>`).join('')}</table>`;
}

function htmlCR(r) {
  return `<p><strong>${esc(dateLongue(r.date))}</strong> — ${esc(r.medecin)} — ${esc(r.lieu)}</p>
${r.compteRendu ? `<h2>Ce qui a été dit</h2><p>${esc(r.compteRendu).replace(/\n/g, '<br>')}</p>` : ''}
${r.decisions ? `<h2>Décisions</h2><p>${esc(r.decisions).replace(/\n/g, '<br>')}</p>` : ''}
${r.prochainesEtapes ? `<h2>Prochaines étapes</h2><p>${esc(r.prochainesEtapes).replace(/\n/g, '<br>')}</p>` : ''}
${questionsDe(r.id).filter(q => q.reponse || q.statut).length ? `<h2>Réponses aux questions</h2><ul>${questionsDe(r.id).filter(q => q.reponse || q.statut).map(q => `<li><strong>${esc(q.texte)}</strong> <em>(${esc(libelle(STATUTS_Q, q.statut))})</em><br>${esc(q.reponse)}</li>`).join('')}</ul>` : ''}
${questionsDe(r.id).filter(q => !q.cochee).length ? `<h2>Questions non posées</h2><ul>${questionsDe(r.id).filter(q => !q.cochee).map(q => `<li>${esc(q.texte)}</li>`).join('')}</ul>` : ''}`;
}

function vueExports() {
  const r = prochainRdv();
  return cadre('Imprimer ou partager', `<p>Chaque document s'ouvre dans la fenêtre d'impression. Pour obtenir un PDF : sur ordinateur, choisissez « Enregistrer au format PDF » ; sur iPhone, touchez le bouton Partager en haut de l'écran d'impression.</p>
<div class="pile">
<button type="button" class="btn" data-act="imprimer-resume">Résumé médical d'une page</button>
${r ? `<button type="button" class="btn" data-act="imprimer-fiche" data-id="${r.id}">Fiche du prochain rendez-vous</button>` : ''}
<button type="button" class="btn" data-act="imprimer-meds">Liste des médicaments</button>
<button type="button" class="btn" data-act="imprimer-chrono">Chronologie médicale</button>
<button type="button" class="btn" data-act="imprimer-symptomes">Rapport de symptômes (30 jours)</button>
<button type="button" class="btn" data-act="imprimer-dossier">Dossier détaillé</button></div>
<p class="aide">Les comptes rendus s'impriment à partir de chaque rendez-vous. La sauvegarde complète (avec enregistrements et documents) se trouve dans les réglages.</p>`);
}

function ics(r) {
  const e = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const d = r.date.replace(/-/g, '');
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const l = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mon carnet sante//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${r.id}@mon-carnet-sante`, `DTSTAMP:${now}`];
  if (r.heure) {
    const [H, M] = r.heure.split(':').map(Number);
    const f = H + 1;
    l.push(`DTSTART;TZID=America/Toronto:${d}T${pad2(H)}${pad2(M)}00`, `DTEND;TZID=America/Toronto:${d}T${pad2(f)}${pad2(M)}00`);
  } else {
    l.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${decalerJour(r.date, 1).replace(/-/g, '')}`);
  }
  l.push('SUMMARY:Rendez-vous médical', `LOCATION:${e(r.lieu)}`, `DESCRIPTION:${e(`Avec ${r.medecin || ''}${r.heureAConfirmer ? '\nHeure à confirmer' : ''}`)}`);
  for (const t of ['-P7D', '-P1D', '-PT2H']) l.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Rendez-vous médical', `TRIGGER:${t}`, 'END:VALARM');
  l.push('END:VEVENT', 'END:VCALENDAR');
  return l.join('\r\n');
}

// ================= Actions =================

async function verrouiller(auto) {
  if (S.rec) {
    if (!confirm("Un enregistrement est en cours. L'arrêter et verrouiller le carnet ?")) return;
    S.verrouApresFin = true;
    S.rec.arreter();
    return;
  }
  C.fermer();
  D = null;
  liberer();
  document.getElementById('print').innerHTML = '';
  S.filtres = {}; S.toutes = {};
  S.message = auto ? 'Le carnet s\'est verrouillé automatiquement.' : null;
  history.replaceState(null, '', '#/accueil');
  if (auto) { try { sessionStorage.setItem('verrou-auto', '1'); } catch { /* rien */ } }
  location.reload();
}

const actions = {
  verrouiller: () => verrouiller(false),
  'sans-install': () => { S.sansInstall = true; afficher(); },
  'toutes-questions': b => { S.toutes[b.dataset.id] = !S.toutes[b.dataset.id]; afficher(); },
  'enr-demarrer': () => demarrerEnregistrement(),
  'enr-pause': () => { if (!S.rec) return; if (S.rec.etat === 'pause') S.rec.reprendre(); else S.rec.pause(); afficher(); },
  'enr-arreter': b => { if (!S.rec) return; b.disabled = true; b.textContent = 'Sauvegarde…'; S.rec.arreter(); },
  'enr-marqueur': async () => {
    if (!S.rec) return;
    const t = S.rec.ecoule();
    S.enrActif.marqueurs.push({ t, texte: `Moment important ${S.enrActif.marqueurs.length + 1}` });
    await sauver();
    annoncer(`Moment marqué à ${mmss(t)}`);
    afficher();
  },
  'q-moment': async b => {
    const q = parId('questions', b.dataset.id);
    if (!S.rec || !q) return;
    q.refAudio = { enrId: S.enrActif.id, t: S.rec.ecoule() };
    S.enrActif.marqueurs.push({ t: q.refAudio.t, texte: q.texte.slice(0, 80) });
    await sauver();
    annoncer('Moment noté');
    afficher();
  },
  'aller-a': b => { const l = document.getElementById('lecteur'); if (l) { l.currentTime = Number(b.dataset.t); l.play().catch(() => {}); } },
  'marqueur-ici': async b => {
    const e = parId('enregistrements', b.dataset.id); const l = document.getElementById('lecteur');
    if (!e || !l) return;
    e.marqueurs.push({ t: l.currentTime, texte: `Moment ${e.marqueurs.length + 1}` });
    e.marqueurs.sort((a, c) => a.t - c.t);
    await sauver(); afficher();
  },
  'enr-telecharger': async b => {
    const e = parId('enregistrements', b.dataset.id);
    if (!e || !confirm('Le fichier audio téléchargé ne sera pas chiffré. Continuer ?')) return;
    const blob = await C.lireFichier('aud:' + e.id, e.mime);
    journal('Téléchargement d\'un enregistrement'); sauver();
    telecharger(blob, (e.nomFichier || `${(e.titre || 'enregistrement').replace(/[^\p{L}\p{N} _-]/gu, '').trim()}.${extension(e.mime)}`));
  },
  'doc-telecharger': async b => {
    const d = parId('documents', b.dataset.id);
    if (!d || !confirm('Le fichier téléchargé ne sera pas chiffré. Continuer ?')) return;
    const blob = await C.lireFichier('doc:' + d.id, d.fichier.mime);
    journal('Téléchargement d\'un document'); sauver();
    telecharger(blob, d.fichier.nom || 'document');
  },
  supprimer: b => supprimer(b.dataset.col, b.dataset.id, b.dataset.retour),
  'filtres-effacer': () => { S.filtres = { typeDoc: S.filtres.typeDoc }; afficher(); },
  periode: b => { S.periode = Number(b.dataset.n); afficher(); },
  ics: b => { const r = parId('rdv', b.dataset.id); if (r) telecharger(new Blob([ics(r)], { type: 'text/calendar' }), `rendez-vous-${r.date}.ics`); },
  'imprimer-fiche': b => { const r = parId('rdv', b.dataset.id); if (r) imprimer(`Rendez-vous du ${dateCourte(r.date)}`, htmlFiche(r)); },
  'imprimer-cr': b => { const r = parId('rdv', b.dataset.id); if (r) imprimer(`Compte rendu — ${dateCourte(r.date)}`, htmlCR(r)); },
  'imprimer-resume': () => imprimer('Résumé médical', htmlResume()),
  'imprimer-chrono': () => imprimer('Chronologie médicale', htmlChrono(false)),
  'imprimer-meds': () => imprimer('Liste des médicaments', htmlMeds()),
  'imprimer-symptomes': () => imprimer('Rapport de symptômes — 30 derniers jours', htmlSymptomes()),
  'imprimer-dossier': () => imprimer('Dossier médical détaillé', htmlResume() + '<h2>Chronologie complète</h2>' + htmlChrono(true) + '<h2>Médicaments</h2>' + htmlMeds() + '<h2>Rapport de symptômes</h2>' + htmlSymptomes()),
  sauvegarde: async () => {
    const z = document.getElementById('etat-sauvegarde');
    if (z) z.textContent = 'Préparation de la sauvegarde…';
    const blob = await C.exporterSauvegarde();
    journal('Sauvegarde chiffrée téléchargée'); await sauver();
    telecharger(blob, `carnet-sauvegarde-${aujourdhui()}.json`);
    if (z) z.textContent = `Sauvegarde prête (${taille(blob.size)}). Rangez-la dans un endroit sûr, par exemple sur une clé USB ou dans iCloud Drive.`;
  },
  'tout-effacer': async () => {
    if (!confirm('Effacer TOUT le carnet de cet appareil : historique, enregistrements, documents ? Cette action est définitive.')) return;
    if (!confirm('Dernière confirmation : sans sauvegarde, rien ne pourra être récupéré. Effacer ?')) return;
    if (S.rec) { S.rec.arretVolontaire = true; try { S.rec.mr.stop(); } catch { /* rien */ } S.rec = null; }
    await C.toutEffacer();
    D = null;
    S.message = 'Le carnet a été effacé de cet appareil.';
    history.replaceState(null, '', '#/accueil');
    afficher();
  }
};

const changements = {
  'fichier-choisi': el => { const z = document.getElementById('r-nom'); if (z) z.textContent = el.files[0] ? `Fichier choisi : ${el.files[0].name}` : 'Aucun fichier choisi.'; },
  accord: el => { const b = document.getElementById('btn-demarrer'); if (b) b.disabled = !el.checked; },
  'q-cochee': async el => { const q = parId('questions', el.dataset.id); q.cochee = el.checked; el.closest('.question').classList.toggle('posee', el.checked); await sauver(); },
  'q-statut': async el => { const q = parId('questions', el.dataset.id); q.statut = el.value; const s = el.closest('details').querySelector('summary'); s.textContent = 'Réponse' + (q.statut ? ' — ' + libelle(STATUTS_Q, q.statut) : ''); await sauver(); },
  'q-reponse': async el => { const q = parId('questions', el.dataset.id); if (q.reponse === el.value) return; q.reponse = el.value; await sauver(); },
  'q-moment-texte': async el => {
    const q = parId('questions', el.dataset.id);
    const t = lireMmss(el.value);
    const e = enrDe(el.dataset.rdv)[0];
    if (!el.value.trim()) q.refAudio = null;
    else if (t == null || !e) return;
    else q.refAudio = { enrId: e.id, t };
    await sauver();
  },
  'tache-fait': async el => { const t = parId('taches', el.dataset.id); t.fait = el.checked; el.closest('li').classList.toggle('fait', el.checked); await sauver(); },
  'tache-qui': async el => { const t = parId('taches', el.dataset.id); t.qui = el.value; await sauver(); },
  'marqueur-texte': async el => { const e = parId('enregistrements', el.dataset.id); e.marqueurs[Number(el.dataset.i)].texte = el.value; await sauver(); },
  'enr-titre': async el => { const e = parId('enregistrements', el.dataset.id); e.titre = el.value; await sauver(); },
  'enr-notes': async el => { const e = parId('enregistrements', el.dataset.id); if (e.notes === el.value) return; e.notes = el.value; await sauver(); },
  'enr-rdv': async el => { const e = parId('enregistrements', el.dataset.id); e.rdvId = el.value || null; await sauver(); },
  filtre: el => { S.filtres[el.dataset.f] = el.value; afficher(); },
  'filtre-doc': el => { S.filtres.typeDoc = el.value; afficher(); },
  reglage: async el => {
    D.reglages[el.name] = el.name === 'taille' ? Number(el.value) : el.value;
    if (el.name === 'taille') localStorage.setItem('taille', el.value);
    appliquerReglages(); await sauver();
  },
  'reglage-verrou': async el => { D.reglages.verrou = Number(el.value); await sauver(); },
  'importer-audio': async el => { const f = el.files[0]; if (f) await importerAudio(f); },
  'importer-doc': async el => {
    const f = el.files[0]; if (!f) return;
    const d = await importerDoc(f, /^image\//.test(f.type) && el.hasAttribute('capture') ? { titre: `Photo du ${dateCourte(aujourdhui())}` } : {});
    if (d) { S.message = 'Document ajouté. Complétez ses informations.'; aller(`#/modifier/documents/${d.id}?retour=${encodeURIComponent('#/doc/' + d.id)}`); }
  },
  'photo-med': async el => {
    const f = el.files[0]; const m = parId('medicaments', el.dataset.id); if (!f || !m) return;
    const d = await importerDoc(f, { titre: `${m.nom} — photo du ${dateCourte(aujourdhui())}`, type: 'Photo de médicament', medicamentId: m.id });
    if (d) { S.message = 'Photo ajoutée.'; afficher(); }
  },
  'importer-dossier': async el => {
    const f = el.files[0]; if (!f) return;
    let dos;
    try { dos = JSON.parse(await f.text()); } catch { alert('Ce fichier n\'est pas un dossier valide.'); return; }
    if (dos.format !== 'carnet-sante-dossier' || !dos.donnees) { alert('Ce fichier n\'est pas un dossier préparé pour ce carnet.'); return; }
    if ((D.rdv.length || D.evenements.length) && !confirm('Remplacer l\'historique, les rendez-vous, les questions et l\'équipe actuels par ceux du fichier ?')) return;
    const n = completer({ ...donneesVides(), ...dos.donnees });
    n.documents = D.documents; n.enregistrements = D.enregistrements; n.reglages = D.reglages; n.journal = D.journal;
    if (D.symptomes.length) n.symptomes = D.symptomes;
    D = n;
    await sauver('Importation du dossier préparé');
    S.message = 'Dossier importé et chiffré. Vous pouvez maintenant supprimer le fichier d\'origine de l\'appareil : il n\'est pas protégé.';
    aller('#/accueil');
  }
};

const formulaires = {
  premier: async f => {
    const code = String(new FormData(f).get('code')).trim();
    const etat = document.getElementById('etat-p');
    const btn = f.querySelector('button');
    btn.disabled = true; etat.textContent = 'Ouverture de votre carnet…';
    let paquet = null;
    try { const r = await fetch('recu/carnet.json', { cache: 'no-store' }); if (r.ok) paquet = await r.json(); } catch { /* hors ligne */ }
    if (!paquet) { btn.disabled = false; etat.textContent = "Impossible de récupérer le carnet. Vérifiez la connexion Internet et réessayez."; return; }
    let dos;
    try {
      dos = await dechiffrerPaquet(paquet, code);
    } catch {
      btn.disabled = false; f.reset();
      etat.textContent = 'Code incorrect. Réessayez.';
      f.querySelector('input').focus();
      return;
    }
    D = completer({ ...donneesVides(), ...dos.donnees });
    marquerPartage(D);
    D.versionPartagee = paquet.version || null;
    journal('Première ouverture du carnet');
    await C.creer(code, D);
    history.replaceState(null, '', '#/accueil');
    await apresOuverture(code);
    afficher();
  },
  creer: async f => {
    const fd = new FormData(f);
    const code = String(fd.get('code')), code2 = String(fd.get('code2'));
    if (code.length < 6) { alert('Le code doit avoir au moins 6 caractères.'); return; }
    if (code !== code2) { alert('Les deux codes ne sont pas identiques.'); return; }
    document.getElementById('etat').textContent = 'Création du carnet chiffré…';
    f.querySelector('button').disabled = true;
    D = donneesVides();
    journal('Création du carnet');
    await C.creer(code, D);
    C.demanderStockagePersistant();
    aller('#/demarrage');
  },
  ouvrir: async f => {
    const code = String(new FormData(f).get('code'));
    const etat = document.getElementById('etat');
    const btn = f.querySelector('button');
    btn.disabled = true; etat.textContent = 'Ouverture…';
    const r = await C.ouvrir(code);
    btn.disabled = false;
    if (!r.ok) {
      f.reset();
      etat.textContent = r.attente ? `Code incorrect. Trop d'essais : attendez ${r.attente} secondes avant de réessayer.` : 'Code incorrect. Réessayez.';
      f.querySelector('input').focus();
      return;
    }
    await apresOuverture(code);
    S.activite = Date.now();
    if (!location.hash || location.hash === '#/') history.replaceState(null, '', '#/accueil');
    afficher();
  },
  'changer-code': async f => {
    const fd = new FormData(f);
    const z = document.getElementById('etat-code');
    if (String(fd.get('nouveau')) !== String(fd.get('nouveau2'))) { z.textContent = 'Les deux nouveaux codes ne sont pas identiques.'; return; }
    if (String(fd.get('nouveau')).length < 6) { z.textContent = 'Le nouveau code doit avoir au moins 6 caractères.'; return; }
    z.textContent = 'Changement en cours…';
    const ok = await C.changerCode(String(fd.get('ancien')), String(fd.get('nouveau')));
    f.reset();
    if (!ok) { z.textContent = 'Le code actuel est incorrect.'; return; }
    await sauver('Changement du code d\'accès');
    z.textContent = 'Code changé. Les anciennes sauvegardes gardent l\'ancien code : faites une nouvelle sauvegarde.';
  },
  restaurer: async f => {
    const fd = new FormData(f);
    const fichier = fd.get('fichier');
    if (!fichier || !fichier.size) return;
    let ver;
    try { ver = await C.verifierSauvegarde(await fichier.text(), String(fd.get('code'))); }
    catch { alert('Ce fichier n\'est pas une sauvegarde valide.'); return; }
    if (!ver) { alert('Le code ne correspond pas à cette sauvegarde.'); return; }
    if (S.rec) { alert('Arrêtez d\'abord l\'enregistrement en cours.'); return; }
    if (await C.existe() && !confirm('Remplacer tout le carnet de cet appareil par cette sauvegarde ?')) return;
    const etat = document.getElementById('etat-r'); if (etat) etat.textContent = 'Ouverture…';
    await C.restaurerSauvegarde(ver);
    D = null;
    const r = await C.ouvrir(String(fd.get('code')));
    history.replaceState(null, '', '#/accueil');
    if (r.ok) { await apresOuverture(String(fd.get('code'))); C.demanderStockagePersistant(); S.message = 'Votre carnet est prêt.'; }
    else S.message = 'Carnet restauré. Tapez votre code pour l\'ouvrir.';
    afficher();
  },
  modifier: f => soumettreModif(f),
  symptome: async f => {
    const fd = new FormData(f);
    const num = n => fd.get(n) == null ? null : Number(fd.get(n));
    const s = { id: uid(), date: aujourdhui(), heure: new Date().toTimeString().slice(0, 5), douleur: num('douleur'), contextes: fd.getAll('contexte').map(v => ({ repos: 'au repos', mouvement: 'en bougeant', nuit: 'la nuit' })[v]), localisation: String(fd.get('localisation') || '').trim(), chute: fd.get('chute') || '', notes: String(fd.get('notes') || '').trim(), urgents: fd.getAll('urgent') };
    for (const [n] of ECHELLES) s[n] = num(n);
    if (s.douleur == null && !s.notes && !s.urgents.length && !s.chute && ECHELLES.every(([n]) => s[n] == null)) { alert('Rien n\'a été rempli.'); return; }
    D.symptomes.push(s);
    await sauver('Ajout d\'une entrée de symptômes');
    if (s.urgents.length) { aller('#/alerte'); return; }
    S.message = s.chute === 'oui' ? 'Enregistré. Signalez cette chute à votre équipe médicale.' : 'Enregistré. Merci.';
    afficher();
  }
};

// ================= Écouteurs =================

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  e.preventDefault();
  const f = actions[b.dataset.act];
  if (f) Promise.resolve(f(b, e)).catch(err => { console.error(err); alert('Une erreur est survenue. Réessayez.'); });
});

const minuteries = new WeakMap();
document.addEventListener('change', e => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  clearTimeout(minuteries.get(el));
  const f = changements[el.dataset.change];
  if (f) Promise.resolve(f(el, e)).catch(err => { console.error(err); });
});
document.addEventListener('input', e => {
  const el = e.target;
  if (!el.dataset || !el.dataset.change || !(el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && (!el.type || el.type === 'text')))) return;
  clearTimeout(minuteries.get(el));
  minuteries.set(el, setTimeout(() => { const f = changements[el.dataset.change]; if (f) f(el); }, 800));
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const h = formulaires[f.dataset.form];
  if (h) Promise.resolve(h(f)).catch(err => { console.error(err); alert('Une erreur est survenue. Réessayez.'); const b = f.querySelector('button'); if (b) b.disabled = false; });
});

for (const ev of ['pointerdown', 'keydown', 'touchstart', 'input', 'scroll']) document.addEventListener(ev, () => { S.activite = Date.now(); }, { passive: true });
setInterval(() => {
  if (C.estOuvert() && D && !S.rec && Date.now() - S.activite > D.reglages.verrou * 60000) verrouiller(true);
}, 10000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { S.cacheA = Date.now(); return; }
  if (C.estOuvert() && D && !S.rec && S.cacheA && Date.now() - S.cacheA > D.reglages.verrou * 60000) verrouiller(true);
  if (S.rec || S.enrActif) majChrono();
});
window.addEventListener('beforeunload', e => { if (S.rec) { e.preventDefault(); e.returnValue = ''; } });

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

afficher();

