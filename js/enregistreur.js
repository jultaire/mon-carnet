// Enregistrement audio : getUserMedia + MediaRecorder, morceaux de 4 s sauvegardés au fur et à mesure.

export function support() {
  if (!window.isSecureContext) return { ok: false, raison: "L'application doit être ouverte par une adresse sécurisée (https) pour utiliser le micro." };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return { ok: false, raison: "Ce navigateur ne permet pas d'utiliser le micro." };
  if (!window.MediaRecorder) return { ok: false, raison: "Ce navigateur ne permet pas d'enregistrer le son." };
  return { ok: true };
}

export function choisirFormat() {
  const candidats = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  for (const t of candidats) {
    try { if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t; } catch { /* rien */ }
  }
  return '';
}

export function extension(mime) {
  if (!mime) return 'audio';
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  return 'audio';
}

export class Enregistreur {
  constructor({ surMorceau, surNiveau, surFin }) {
    this.surMorceau = surMorceau;
    this.surNiveau = surNiveau || (() => {});
    this.surFin = surFin || (() => {});
    this.etat = 'inactif';
    this.cumul = 0;
    this.depuis = 0;
    this.arretVolontaire = false;
  }

  async demarrer() {
    this.flux = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    const format = choisirFormat();
    const options = format ? { mimeType: format, audioBitsPerSecond: 64000 } : undefined;
    try { this.mr = new MediaRecorder(this.flux, options); } catch { this.mr = new MediaRecorder(this.flux); }
    this.mime = this.mr.mimeType || format || 'audio/webm';
    this.index = 0;
    this.mr.ondataavailable = e => { if (e.data && e.data.size) this.surMorceau(this.index++, e.data); };
    this.mr.onstop = () => this._terminer();
    this.mr.onerror = () => { try { this.mr.stop(); } catch { this._terminer(); } };
    for (const piste of this.flux.getAudioTracks()) {
      piste.onended = () => { if (this.mr && this.mr.state !== 'inactive') { try { this.mr.stop(); } catch { /* rien */ } } };
    }
    this.mr.start(4000);
    this.etat = 'actif';
    this.cumul = 0;
    this.depuis = performance.now();
    this._niveau();
    await this._garderEcran();
    this._visibilite = () => { if (document.visibilityState === 'visible' && this.etat !== 'inactif') this._garderEcran(); };
    document.addEventListener('visibilitychange', this._visibilite);
  }

  ecoule() {
    if (this.etat === 'actif') return this.cumul + (performance.now() - this.depuis) / 1000;
    return this.cumul;
  }

  pause() {
    if (this.etat !== 'actif') return;
    this.mr.pause();
    this.cumul += (performance.now() - this.depuis) / 1000;
    this.etat = 'pause';
  }

  reprendre() {
    if (this.etat !== 'pause') return;
    this.mr.resume();
    this.depuis = performance.now();
    this.etat = 'actif';
  }

  arreter() {
    this.arretVolontaire = true;
    if (this.mr && this.mr.state !== 'inactive') {
      this.mr.stop();
    } else {
      this._terminer();
    }
  }

  _terminer() {
    if (this.etat === 'inactif' && this._fini) return;
    const duree = this.ecoule();
    this.etat = 'inactif';
    this._fini = true;
    clearInterval(this._minuterieNiveau);
    try { this.ctx && this.ctx.close(); } catch { /* rien */ }
    if (this.flux) this.flux.getTracks().forEach(t => t.stop());
    if (this.verrouEcran) { this.verrouEcran.release().catch(() => {}); this.verrouEcran = null; }
    document.removeEventListener('visibilitychange', this._visibilite);
    this.surFin({ duree, interrompu: !this.arretVolontaire });
  }

  _niveau() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      const source = this.ctx.createMediaStreamSource(this.flux);
      const an = this.ctx.createAnalyser();
      an.fftSize = 512;
      source.connect(an);
      const tampon = new Uint8Array(an.fftSize);
      this._minuterieNiveau = setInterval(() => {
        if (this.etat !== 'actif') { this.surNiveau(0); return; }
        an.getByteTimeDomainData(tampon);
        let somme = 0;
        for (let i = 0; i < tampon.length; i++) { const v = (tampon[i] - 128) / 128; somme += v * v; }
        this.surNiveau(Math.min(1, Math.sqrt(somme / tampon.length) * 4));
      }, 150);
    } catch { /* indicateur de niveau indisponible */ }
  }

  async _garderEcran() {
    try {
      if ('wakeLock' in navigator && !this.verrouEcran) {
        this.verrouEcran = await navigator.wakeLock.request('screen');
        this.verrouEcran.addEventListener('release', () => { this.verrouEcran = null; });
      }
    } catch { /* non supporté */ }
  }
}
