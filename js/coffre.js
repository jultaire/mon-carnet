// Coffre chiffré local : IndexedDB + WebCrypto.
// Schéma de clés :
//   - Le code d'accès est transformé (PBKDF2-SHA-256, 600 000 itérations) en clé de chiffrement de clé (KEK).
//   - Une clé de données aléatoire (DEK, AES-GCM 256 bits) chiffre tout le contenu.
//   - La DEK est conservée uniquement sous forme chiffrée par la KEK.
//   - Changer de code = rechiffrer la DEK seulement (opération atomique).
// Rien n'est jamais écrit en clair dans le stockage du navigateur.

const NOM_BD = 'carnet-sante';
const VERSION_BD = 1;
const ITERATIONS = 600000;
const TAILLE_MORCEAU = 2 * 1024 * 1024;

const enc = new TextEncoder();
const dec = new TextDecoder();

let bd = null;
let cle = null; // DEK non extractible, en mémoire seulement pendant la session

function ouvrirBD() {
  if (bd) return Promise.resolve(bd);
  return new Promise((resoudre, rejeter) => {
    const r = indexedDB.open(NOM_BD, VERSION_BD);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of ['meta', 'coffre', 'fichiers']) {
        if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
      }
    };
    r.onsuccess = () => { bd = r.result; resoudre(bd); };
    r.onerror = () => rejeter(r.error);
  });
}

function requete(store, mode, fn) {
  return ouvrirBD().then(d => new Promise((resoudre, rejeter) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let resultat;
    const r = fn(s);
    if (r) r.onsuccess = () => { resultat = r.result; };
    t.oncomplete = () => resoudre(resultat);
    t.onerror = () => rejeter(t.error);
    t.onabort = () => rejeter(t.error || new Error('Transaction annulée'));
  }));
}

const lire = (store, k) => requete(store, 'readonly', s => s.get(k));
const ecrire = (store, k, v) => requete(store, 'readwrite', s => s.put(v, k));
const effacer = (store, k) => requete(store, 'readwrite', s => s.delete(k));
const plage = p => IDBKeyRange.bound(p + ':', p + ':\uffff');

function cles(store, range) {
  return requete(store, 'readonly', s => s.getAllKeys(range));
}

// ---------- Cryptographie ----------

async function deriverKEK(code, sel, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(code.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: sel, iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

async function deballerDEK(kek, config, extractible) {
  return crypto.subtle.unwrapKey('raw', config.dekChiffree, kek,
    { name: 'AES-GCM', iv: config.dekIv, additionalData: enc.encode('dek') },
    { name: 'AES-GCM' }, extractible, ['encrypt', 'decrypt']);
}

async function sceller(octets, etiquette) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(etiquette) }, cle, octets);
  return { iv, ct: new Uint8Array(ct) };
}

async function desceller(rec, etiquette) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv, additionalData: enc.encode(etiquette) }, cle, rec.ct);
  return new Uint8Array(pt);
}

// ---------- API publique ----------

export async function existe() {
  return !!(await lire('meta', 'config'));
}

export function estOuvert() { return !!cle; }

export async function creer(code, donneesInitiales) {
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const kek = await deriverKEK(code, sel, ITERATIONS);
  const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const dekIv = crypto.getRandomValues(new Uint8Array(12));
  const dekChiffree = new Uint8Array(await crypto.subtle.wrapKey('raw', dek, kek,
    { name: 'AES-GCM', iv: dekIv, additionalData: enc.encode('dek') }));
  const config = { version: 1, sel, iterations: ITERATIONS, dekIv, dekChiffree, echecs: 0, bloqueJusqua: 0, cree: new Date().toISOString() };
  await ecrire('meta', 'config', config);
  cle = await deballerDEK(kek, config, false);
  await sauverDonnees(donneesInitiales);
}

// Retourne { ok: true } ou { ok: false, attente: secondes }
export async function ouvrir(code) {
  const config = await lire('meta', 'config');
  if (!config) throw new Error('Aucun carnet');
  const maintenant = Date.now();
  if (config.bloqueJusqua && config.bloqueJusqua > maintenant) {
    return { ok: false, attente: Math.ceil((config.bloqueJusqua - maintenant) / 1000) };
  }
  const kek = await deriverKEK(code, config.sel, config.iterations);
  try {
    cle = await deballerDEK(kek, config, false);
  } catch {
    config.echecs = (config.echecs || 0) + 1;
    let attente = 0;
    if (config.echecs >= 5) {
      attente = Math.min(900, 30 * Math.pow(2, config.echecs - 5));
      config.bloqueJusqua = maintenant + attente * 1000;
    }
    await ecrire('meta', 'config', config);
    return { ok: false, attente, echecs: config.echecs };
  }
  if (config.echecs) { config.echecs = 0; config.bloqueJusqua = 0; await ecrire('meta', 'config', config); }
  return { ok: true };
}

export function fermer() { cle = null; }

export async function changerCode(ancien, nouveau) {
  const config = await lire('meta', 'config');
  const ancienneKEK = await deriverKEK(ancien, config.sel, config.iterations);
  let dek;
  try { dek = await deballerDEK(ancienneKEK, config, true); } catch { return false; }
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const kek = await deriverKEK(nouveau, sel, ITERATIONS);
  const dekIv = crypto.getRandomValues(new Uint8Array(12));
  const dekChiffree = new Uint8Array(await crypto.subtle.wrapKey('raw', dek, kek,
    { name: 'AES-GCM', iv: dekIv, additionalData: enc.encode('dek') }));
  const nouvelle = { ...config, sel, iterations: ITERATIONS, dekIv, dekChiffree, echecs: 0, bloqueJusqua: 0 };
  await ecrire('meta', 'config', nouvelle);
  cle = await deballerDEK(kek, nouvelle, false);
  return true;
}

export async function chargerDonnees() {
  const rec = await lire('coffre', 'donnees');
  if (!rec) return null;
  return JSON.parse(dec.decode(await desceller(rec, 'donnees')));
}

export async function sauverDonnees(obj) {
  if (!cle) throw new Error('Carnet verrouillé');
  const rec = await sceller(enc.encode(JSON.stringify(obj)), 'donnees');
  await ecrire('coffre', 'donnees', rec);
}

const pad = i => String(i).padStart(6, '0');

export async function ecrireMorceau(prefixe, index, blob) {
  if (!cle) throw new Error('Carnet verrouillé');
  const k = `${prefixe}:${pad(index)}`;
  const octets = new Uint8Array(await blob.arrayBuffer());
  await ecrire('fichiers', k, await sceller(octets, k));
}

export async function ecrireFichier(prefixe, blob) {
  let n = 0;
  for (let debut = 0; debut < blob.size || n === 0; debut += TAILLE_MORCEAU) {
    await ecrireMorceau(prefixe, n++, blob.slice(debut, debut + TAILLE_MORCEAU));
    if (blob.size === 0) break;
  }
  return n;
}

export async function lireFichier(prefixe, type) {
  const liste = (await cles('fichiers', plage(prefixe))).sort();
  const parties = [];
  for (const k of liste) {
    const rec = await lire('fichiers', k);
    parties.push(await desceller(rec, k));
  }
  return new Blob(parties, { type: type || 'application/octet-stream' });
}

export async function compterMorceaux(prefixe) {
  return (await cles('fichiers', plage(prefixe))).length;
}

export async function effacerFichier(prefixe) {
  await requete('fichiers', 'readwrite', s => s.delete(plage(prefixe)));
}

export async function toutEffacer() {
  cle = null;
  for (const s of ['meta', 'coffre', 'fichiers']) await requete(s, 'readwrite', st => st.clear());
}

export async function demanderStockagePersistant() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* ignoré */ }
  return false;
}

export async function estimationStockage() {
  try { return await navigator.storage.estimate(); } catch { return null; }
}

// ---------- Sauvegarde chiffrée (tout reste chiffré dans le fichier) ----------

function enB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function deB64(b) {
  const s = atob(b);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
const recB64 = r => ({ iv: enB64(r.iv), ct: enB64(r.ct) });
const recU8 = r => ({ iv: deB64(r.iv), ct: deB64(r.ct) });

export async function exporterSauvegarde() {
  const config = await lire('meta', 'config');
  const coffre = await lire('coffre', 'donnees');
  const parties = ['{"format":"carnet-sante-sauvegarde-chiffree","version":1,"cree":', JSON.stringify(new Date().toISOString()),
    ',"config":', JSON.stringify({ version: config.version, sel: enB64(config.sel), iterations: config.iterations, dekIv: enB64(config.dekIv), dekChiffree: enB64(config.dekChiffree), cree: config.cree }),
    ',"donnees":', JSON.stringify(recB64(coffre)), ',"fichiers":['];
  const liste = await cles('fichiers');
  liste.forEach((k, i) => { parties.push((i ? ',' : '') + '{"k":' + JSON.stringify(k) + ',"r":'); parties.push(null); });
  // remplissage séquentiel pour limiter la mémoire
  let j = 0;
  for (let i = 0; i < parties.length; i++) {
    if (parties[i] === null) {
      const rec = await lire('fichiers', liste[j++]);
      parties[i] = JSON.stringify(recB64(rec)) + '}';
    }
  }
  parties.push(']}');
  return new Blob(parties, { type: 'application/json' });
}

// Vérifie le code contre la sauvegarde, puis remplace tout le contenu local.
export async function verifierSauvegarde(texte, code) {
  const s = JSON.parse(texte);
  if (s.format !== 'carnet-sante-sauvegarde-chiffree') throw new Error('format');
  const config = { version: s.config.version, sel: deB64(s.config.sel), iterations: s.config.iterations, dekIv: deB64(s.config.dekIv), dekChiffree: deB64(s.config.dekChiffree), cree: s.config.cree, echecs: 0, bloqueJusqua: 0 };
  const kek = await deriverKEK(code, config.sel, config.iterations);
  try { await deballerDEK(kek, config, false); } catch { return null; }
  return { s, config };
}

export async function restaurerSauvegarde({ s, config }) {
  cle = null;
  for (const st of ['meta', 'coffre', 'fichiers']) await requete(st, 'readwrite', x => x.clear());
  await ecrire('coffre', 'donnees', recU8(s.donnees));
  for (const f of s.fichiers) await ecrire('fichiers', f.k, recU8(f.r));
  await ecrire('meta', 'config', config);
}
