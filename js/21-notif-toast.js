// ----- notifications in-app : bannière (toast) + son quand un message arrive
// Indépendant de l'écran affiché : tourne en tâche de fond tant qu'on est connecté.
(() => {
  const POLL_MS = 4000;
  let owner = null, lastDm = null, grpSeen = null, busy = false, audioCtx = null, toastTm = null, unreadTitle = 0;
  const nameCache = {};
  const baseTitle = document.title;

  // ---- son (Web Audio, aucun fichier à charger) ----
  function unlockAudio(){
    try{
      if(!audioCtx){ const AC = window.AudioContext || window.webkitAudioContext; if(!AC) return; audioCtx = new AC(); }
      if(audioCtx.state === "suspended") audioCtx.resume();
    }catch(e){}
  }
  ["pointerdown", "touchstart", "keydown"].forEach(ev => window.addEventListener(ev, unlockAudio, {passive:true}));

  function ding(){
    try{
      const c = audioCtx;
      if(c && c.state === "running"){
        const t0 = c.currentTime;
        [[880, 0], [1318.5, 0.13]].forEach(([f, d]) => {
          const o = c.createOscillator(), g = c.createGain();
          o.type = "sine"; o.frequency.value = f;
          g.gain.setValueAtTime(0.0001, t0 + d);
          g.gain.exponentialRampToValueAtTime(0.25, t0 + d + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.4);
          o.connect(g); g.connect(c.destination);
          o.start(t0 + d); o.stop(t0 + d + 0.45);
        });
      }
    }catch(e){}
    try{ if(navigator.vibrate) navigator.vibrate([80, 40, 80]); }catch(e){}
  }

  // ---- bannière ----
  function showToast(o){
    const old = document.getElementById("ntoast"); if(old) old.remove();
    const el = document.createElement("div");
    el.id = "ntoast"; el.setAttribute("role", "status");
    el.innerHTML = o.avatar + '<div class="nt-m"><b>' + esc(o.title) + '</b><span>' + esc(o.body) + '</span></div><button class="nt-x" aria-label="Fermer">✕</button>';
    document.body.appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("on")));
    const close = () => { el.classList.remove("on"); setTimeout(() => el.remove(), 300); };
    el.onclick = e => { close(); if(!e.target.closest(".nt-x") && o.onClick) o.onClick(); };
    clearTimeout(toastTm); toastTm = setTimeout(close, 5000);
  }

  // ---- utilitaires ----
  const chatOpen = id => tab === "msg" && peer && peer.id === id && !document.hidden;
  function preview(x){
    if(x.texte) return x.texte.length > 90 ? x.texte.slice(0, 90) + "…" : x.texte;
    return x.media_type ? msgPreview(x.media_type) : "Nouveau message";
  }
  async function senderProfile(id){
    if(nameCache[id]) return nameCache[id];
    const r = await withAuth(t => sb("/rest/v1/profiles?id=eq." + id + "&select=id,nom,pseudo", {}, t)).catch(() => null);
    if(r && r[0]){ nameCache[id] = r[0]; return r[0]; }
    return {id, nom:"Étudiant", pseudo:""};
  }

  // ---- messages privés : on récupère ce qui est arrivé depuis le dernier passage ----
  async function pollDm(){
    const g = p => withAuth(t => sb(p, {}, t)).catch(() => null);
    if(lastDm === null){
      const r = await g("/rest/v1/messages?destinataire=eq." + session.id + "&select=created_at&order=created_at.desc&limit=1");
      if(r === null) return [];
      lastDm = r[0] ? r[0].created_at : "1970-01-01T00:00:00Z";
      return [];
    }
    const r = await g("/rest/v1/messages?destinataire=eq." + session.id + "&created_at=gt." + encodeURIComponent(lastDm) + "&select=id,expediteur,texte,media_type,created_at,supprime&order=created_at.asc&limit=20");
    if(!r || !r.length) return [];
    lastDm = r[r.length - 1].created_at;
    return r;
  }
  async function handleDm(list){
    if(!list.length || (profile && profile.notif_messages === false)) return false;
    let last = null;
    for(const x of list){
      if(x.supprime || blocked.has(x.expediteur) || chatOpen(x.expediteur)) continue;
      try{ if(!visible(x)) continue; }catch(e){}
      last = x;
    }
    if(!last) return false;
    const p = await senderProfile(last.expediteur);
    const ephOn = !!(ephAll[p.id] && ephAll[p.id].actif);
    showToast({
      avatar: avh(p.id, p.nom, "s"),
      title: p.nom || p.pseudo || "Étudiant",
      body: ephOn ? "🔒 Message éphémère" : preview(last),
      onClick: () => { go("msg"); openChat(p); }
    });
    return true;
  }

  // ---- groupes : on compare la date du dernier message de chaque groupe ----
  async function pollGroups(){
    const r = await withAuth(t => sb("/rest/v1/groupes_vue?select=*", {}, t)).catch(() => null);
    if(!r) return [];
    const first = grpSeen === null; if(first) grpSeen = {};
    const fresh = [];
    r.forEach(g => {
      const prev = grpSeen[g.id], cur = g.dernier_at ? new Date(g.dernier_at).getTime() : 0;
      grpSeen[g.id] = cur;
      if(!first && prev !== undefined && cur > prev && !g.dernier_moi && !g.dernier_supprime) fresh.push(g);
    });
    return fresh;
  }
  async function handleGroups(list){
    if(!list.length || (profile && profile.notif_messages === false)) return false;
    const l = list.filter(g => !chatOpen(g.id));
    if(!l.length) return false;
    const g = l[l.length - 1];
    const av = g.photo_url ? '<div class="av s" style="background-image:url(' + esc(g.photo_url) + ')"></div>' : '<div class="av s">' + (g.anonyme ? "🎭" : "👥") + '</div>';
    showToast({
      avatar: av,
      title: g.nom || "Groupe",
      body: g.dernier_texte ? preview({texte:g.dernier_texte}) : (g.dernier_media_type ? msgPreview(g.dernier_media_type) : "Nouveau message"),
      onClick: () => { go("msg"); openGChat({id:g.id, nom:g.nom, pseudo:"", grp:true, anonyme:g.anonyme, nb:g.nb, photo:g.photo_url, admin:g.est_admin}); }
    });
    return true;
  }

  // ---- boucle principale ----
  async function tick(){
    if(busy) return;
    if(!session || !profile || DEMO){ owner = null; lastDm = null; grpSeen = null; return; }
    if(owner !== session.id){ owner = session.id; lastDm = null; grpSeen = null; }
    busy = true;
    try{
      const [dms, grps] = await Promise.all([pollDm(), pollGroups()]);
      const a = await handleDm(dms), b = await handleGroups(grps);
      if(a || b){
        ding();
        if(document.hidden){ unreadTitle++; document.title = "(" + unreadTitle + ") " + baseTitle; }
      }
    }catch(e){}
    finally{ busy = false; }
  }
  document.addEventListener("visibilitychange", () => {
    if(!document.hidden){ unreadTitle = 0; document.title = baseTitle; tick(); }
  });
  setTimeout(tick, 1500);
  setInterval(tick, POLL_MS);
})();