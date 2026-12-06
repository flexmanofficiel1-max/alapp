const rpc = (fn, body) => withAuth(t => sb("/rest/v1/rpc/" + fn, {method:"POST", body:JSON.stringify(body || {})}, t));
async function attachOrig(list){
  list = list || [];
  const ids = [...new Set(list.filter(x => x.repost_de).map(x => x.repost_de))];
  if(ids.length){
    try{
      const o = await withAuth(t => sb("/rest/v1/statuts?id=in.(" + ids.join(",") + ")&select=id,auteur,texte,media_url,media_type,medias,profiles!statuts_auteur_fkey(nom,pseudo,niveau,filiere)", {}, t));
      const m = {}; (o || []).forEach(y => { m[y.id] = y; });
      list.forEach(x => { if(x.repost_de) x.original = m[x.repost_de] || null; });
    }catch(e){}
  }
  const cids = [...new Set(list.filter(x => x.repost_club).map(x => x.repost_club))];
  if(cids.length){
    try{
      const o = await rpc("club_posts_par_ids", {p_ids:cids});
      const m = {}; (o || []).forEach(y => { m[y.id] = y; });
      list.forEach(x => { if(x.repost_club) x.clubOrig = m[x.repost_club] || null; });
    }catch(e){}
  }
  return list;
}
let myFollows = new Set(), ftab = null, clubFeed = [];
async function loadFollows(){
  try{ const r = await withAuth(t => sb("/rest/v1/abonnements?suiveur=eq." + session.id + "&select=suivi", {}, t)); myFollows = new Set((r || []).map(x => x.suivi)); }catch(e){}
  if(!ftab) ftab = store.get("ftab") || (myFollows.size ? "abo" : "dec");
}
const feedFilter = () => { const ids = [session.id, ...myFollows].join(","); return ftab === "abo" ? "&auteur=in.(" + ids + ")" : "&auteur=not.in.(" + ids + ")"; };
const fsegHtml = () => '<div class="wseg" style="margin:6px 0 4px"><button data-ft="dec" class="' + (ftab === "dec" ? "on" : "") + '">Découverte</button><button data-ft="abo" class="' + (ftab === "abo" ? "on" : "") + '">Abonnements</button></div>';
async function loadPosts(){
  validerPartage();
  await loadFollows();
  if(clubShared){ const cid = clubShared; clubShared = null; openClub(cid); return; }
  if(groupShared){ const gc = groupShared; groupShared = null; try{ history.replaceState(null, "", location.pathname); }catch(e){} joinGroupFlow(gc); }
  if(DEMO || !session) return;
  loadStories();
  try{
    try{ posts = await withAuth(t => sb("/rest/v1/statuts?select=*,profiles!statuts_auteur_fkey(nom,pseudo,niveau,filiere),likes(membre),commentaires(count)&order=created_at.desc&limit=50" + feedFilter(), {}, t)); }
    catch(e){ posts = await withAuth(t => sb("/rest/v1/statuts?select=*,profiles!statuts_auteur_fkey(nom,pseudo)&order=created_at.desc&limit=50" + feedFilter(), {}, t)); }
    await attachOrig(posts);
    try{ clubFeed = ftab === "abo" ? ((await rpc("fil_clubs_abonnes", {p_limite:8})) || []) : []; }catch(e){ clubFeed = []; }
    feedMsg = "";
    const pin = solo || sharedId;
    if(pin){
      let one = posts.find(x => x.id === pin);
      if(!one){ try{ const r1 = await withAuth(t => sb("/rest/v1/statuts?id=eq." + pin + "&select=*,profiles!statuts_auteur_fkey(nom,pseudo,niveau,filiere),likes(membre),commentaires(count)", {}, t)); one = r1 && r1[0]; if(one) await attachOrig([one]); }catch(e){} }
      if(solo) posts = one ? [one] : []; else if(one) posts = [one, ...posts.filter(x => x.id !== pin)];
    }
  }catch(e){ feedMsg = "Impossible de charger le fil : " + e.message; }
  soloBusy = false;
  render();
}
function ago(t){
  const s = (Date.now() - new Date(t)) / 1000;
  if(s < 60) return "à l’instant";
  if(s < 3600) return Math.floor(s / 60) + " min";
  if(s < 86400) return Math.floor(s / 3600) + " h";
  return new Date(t).toLocaleDateString("fr-FR");
}
// ----- publication instantanée : le post s'affiche tout de suite, l'envoi se fait en arrière-plan -----
let pendingPosts = [];
function pendHtml(){
  const nm = esc((profile && (profile.nom || profile.pseudo)) || "Toi");
  return pendingPosts.map(p => '<div class="card post"><div class="ph">' + avh(session.id, (profile && (profile.nom || profile.pseudo)) || "Toi", "s") + '<div><b>' + nm + '</b><div class="pt">Envoi en cours…</div></div></div>' +
    (p.texte ? '<p>' + esc(p.texte) + '</p>' : '') +
    (p.previews.length > 1 ? '<div class="pg">' + p.previews.map(u => '<img src="' + esc(u) + '" alt="" loading="lazy" decoding="async">').join("") + '</div>' : p.previews.length ? (p.isVideo ? '<video src="' + esc(p.previews[0]) + '" preload="metadata" muted playsinline></video>' : '<img src="' + esc(p.previews[0]) + '" alt="" loading="lazy" decoding="async">') : '') + '</div>').join("");
}
async function publish(){
  const texte = draft.trim();
  if(!texte && !pfiles.length){ feedMsg = "Écris quelque chose ou ajoute un média."; return render(); }
  const files = pfiles.slice(), vis = pvis;
  const item = {texte, previews: files.map(f => URL.createObjectURL(f)), isVideo: !!files.length && (files[0].type || "").startsWith("video")};
  pendingPosts.unshift(item);
  draft = ""; file = null; pfiles = []; pvis = "tous"; feedMsg = ""; tab = "feed"; render();
  const fin = () => { pendingPosts = pendingPosts.filter(p => p !== item); item.previews.forEach(u => { try{ URL.revokeObjectURL(u); }catch(e){} }); };
  try{
    const res = await withAuth(async t => {
      const ups = await Promise.all(files.map(async f0 => {
        const f = await shrink(f0);
        const ext = (f.name.split(".").pop() || "bin").replace(/[^a-z0-9]/gi, "").toLowerCase();
        const path = session.id + "/" + crypto.randomUUID() + "." + ext;
        const r = await fetchUp(SUPABASE_URL + "/storage/v1/object/medias/" + path, {method:"POST", headers:{apikey:SUPABASE_KEY, Authorization:"Bearer " + t, "Content-Type":f.type || "application/octet-stream"}, body:f});
        if(!r.ok){ let d = null; try{ d = await r.json(); }catch(e){} throw new Error((d && (d.message || d.error)) || "Envoi du média impossible"); }
        return {url:SUPABASE_URL + "/storage/v1/object/public/medias/" + path, type:(f.type || "").startsWith("video") ? "video" : "image"};
      }));
      const urls = ups.map(u => u.url), media_type = ups.length ? ups[0].type : null;
      const body = {auteur:session.id, texte, media_url:urls[0] || null, media_type};
      if(urls.length > 1) body.medias = urls;
      if(vis === "universite") body.visibilite = "universite";
      return await sb("/rest/v1/statuts", {method:"POST", headers:{Prefer:"return=representation"}, body:JSON.stringify(body)}, t);
    });
    const row = res && res[0];
    if(row){
      const pf = profile || {};
      row.profiles = {nom:pf.nom, pseudo:pf.pseudo, niveau:pf.niveau, filiere:pf.filiere};
      row.likes = []; row.commentaires = [{count:0}];
      if(ftab !== "abo"){ ftab = "abo"; store.set("ftab", ftab); posts = []; }
      posts = [row, ...posts.filter(x => x.id !== row.id)];
      fin(); render();
      loadPosts();
    }else{ await loadPosts(); fin(); render(); }
  }catch(e){
    fin(); draft = texte; pfiles = files; pvis = vis; feedMsg = "Publication non envoyée (" + e.message + "). Ton texte est conservé dans « Nouvelle publication ».";
    render();
  }
}
function clubFeedHtml(){
  if(ftab !== "abo" || !clubFeed.length) return "";
  return '<div class="sec">Actualités de tes clubs</div>' + clubFeed.map(p => {
    const med = p.medias && p.medias.length > 1 ? '<div class="pg">' + p.medias.map(u => '<img src="' + esc(u) + '" alt="" loading="lazy" decoding="async">').join("") + '</div>' : p.media_url ? (p.media_type === "video" ? '<video preload="metadata" src="' + esc(p.media_url) + '" controls playsinline></video>' : '<img src="' + esc(p.media_url) + '" alt="" loading="lazy" decoding="async">') : '';
    return '<div class="card post"><div class="ph">' + clubAv(p.club_photo, p.club_nom, "s") + '<div><b class="un" data-co="' + p.club + '">' + esc(p.club_nom) + '</b><div class="pt">Club · ' + ago(p.created_at) + '</div></div></div>' + (p.texte ? '<p>' + esc(p.texte) + '</p>' : '') + med + '</div>';
  }).join("");
}
function renderFeedOne(demo){
  if(DEMO){ app.innerHTML = demo + '<div class="card"><h2>Fil de statuts</h2><p class="s">Connecte Supabase pour utiliser le fil.</p><button class="t" id="pf">Mon profil</button></div>'; $("#pf").onclick = () => { tab = "profile"; render(); }; return; }
  const items = posts.filter(x => !blocked.has(x.auteur) && !(x.repost_de && (!x.original || blocked.has(x.original.auteur))) && !(x.repost_club && !x.clubOrig)).map(x => {
    const co = x.clubOrig, src = x.original || (co ? {id:co.id, auteur:null, texte:co.texte, media_url:co.media_url, media_type:co.media_type, medias:co.medias, profiles:{nom:co.club_nom}, isClub:true, club:co.club, club_photo:co.club_photo} : x), a = src.profiles || {}, rp = x.profiles || {}, mine = x.auteur === session.id, ini = (a.nom || a.pseudo || "?").charAt(0).toUpperCase(), ls = x.likes || [], liked = ls.some(l => l.membre === session.id), nl = ls.length, nc = fopen === x.id ? fcoms.length : (x.commentaires && x.commentaires[0] ? x.commentaires[0].count : 0);
    return '<div class="card post' + (x.id === sharedId ? ' shared' : '') + '">' + ((x.repost_de || x.repost_club) ? '<div class="pt" style="margin-bottom:8px">' + REPOST_SVG + '<b>' + (mine ? "Tu as" : esc(rp.nom || rp.pseudo || "Un étudiant") + " a") + ' republié</b></div>' : '') + '<div class="ph">' + (src.isClub ? clubAv(src.club_photo, a.nom, "s") : avh(src.auteur, a.nom || a.pseudo, "s")) + '<div><b class="un" ' + (src.isClub ? 'data-co="' + src.club + '"' : 'data-u="' + src.auteur + '"') + '>' + esc(a.nom || "Étudiant") + (src.isClub ? "" : badge(src.auteur)) + '</b><div class="pt">' + esc(src.isClub ? "Club" : ([a.niveau, a.filiere].filter(Boolean).join(" · ") || "@" + (a.pseudo || ""))) + ' · ' + ago(x.created_at) + '</div></div></div>' +
      (src.texte ? '<p>' + esc(src.texte) + '</p>' : '') +
      (src.medias && src.medias.length > 1 ? '<div class="pg">' + src.medias.map(u => '<img src="' + esc(u) + '" alt="" loading="lazy" decoding="async">').join("") + '</div>' : src.media_url ? (src.media_type === "video" ? '<video preload="metadata" src="' + esc(src.media_url) + '" controls playsinline></video>' : '<img src="' + esc(src.media_url) + '" alt="" loading="lazy" decoding="async">') : '') +
      '<div class="ac ai"><button class="t' + (liked ? " lk" : "") + '" data-l="' + x.id + '" aria-label="J’aime" title="J’aime">' + pico(PIC.heart, liked) + (nl ? '<span>' + nl + '</span>' : '') + '</button><button class="t" data-fc="' + x.id + '" aria-label="Commentaires" title="Commentaires">' + pico(PIC.comment) + (nc ? '<span>' + nc + '</span>' : '') + '</button><button class="t" data-sh="' + x.id + '" aria-label="Partager" title="Partager">' + pico(PIC.share) + '</button>' + (src.isClub ? '<button class="t" data-rbc="' + x.repost_club + '" aria-label="Republier" title="Republier">' + pico(PIC.repost) + '</button>' : src.auteur !== session.id ? '<button class="t" data-rb="' + (x.repost_de || x.id) + '" aria-label="Republier" title="Republier">' + pico(PIC.repost) + '</button>' : '') + (mine ? ((x.repost_de || x.repost_club) ? '' : '<button class="t" data-e="' + x.id + '" aria-label="Modifier" title="Modifier">' + pico(PIC.edit) + '</button>') + '<button class="t" data-d="' + x.id + '" aria-label="Supprimer" title="Supprimer">' + pico(PIC.trash) + '</button>' : '<button class="t" data-rp="publication:' + x.id + '" aria-label="Signaler" title="Signaler">' + pico(PIC.flag) + '</button>') + '</div>' + (fopen === x.id ? fcomHtml(x) : '') + '</div>';
  }).join("");
  app.innerHTML = (solo ? '<div class="nav"><button class="t" id="sob">← Retour</button></div>' : storiesHtml() + brainCard() + fsegHtml()) + (feedMsg ? '<div class="msg">' + esc(feedMsg) + '</div>' : '') +
    (solo ? "" : pendHtml() + clubFeedHtml()) + (items || (solo ? '<p class="pt c">' + (soloBusy ? "Chargement…" : "Publication introuvable (supprimée ?).") + '</p>' : '<p class="pt c">' + (ftab === "abo" ? "Tu ne vois pas encore de publications ici. Abonne-toi à des étudiants depuis l’onglet Découverte." : "Aucune nouvelle publication à découvrir pour l’instant. Reviens bientôt !") + '</p>'));
  document.querySelectorAll("[data-u]").forEach(b => b.onclick = () => openUser(b.dataset.u));
  document.querySelectorAll("[data-co]").forEach(b => b.onclick = () => openClub(b.dataset.co));
  document.querySelectorAll("[data-rbc]").forEach(b => b.onclick = async () => { b.disabled = true; await repostClub(b.dataset.rbc); });
  if(!solo) bindStories();
  document.querySelectorAll("[data-ft]").forEach(b => b.onclick = () => { ftab = b.dataset.ft; store.set("ftab", ftab); loadPosts(); render(); });
  const bcd = $("#brc"); if(bcd) bcd.onclick = () => go("brain");
  const sob = $("#sob"); if(sob) sob.onclick = () => { solo = null; if(soloBack && soloBack.t === "user"){ tab = "profile"; openUser(soloBack.id); } else go("profile"); };
  document.querySelectorAll("[data-l]").forEach(b => b.onclick = () => { const x = posts.find(y => y.id === b.dataset.l), liked = (x.likes || []).some(l => l.membre === session.id); fdo(t => liked ? sb("/rest/v1/likes?statut=eq." + x.id + "&membre=eq." + session.id, {method:"DELETE", headers:{Prefer:"return=minimal"}}, t) : sb("/rest/v1/likes", {method:"POST", headers:{Prefer:"return=minimal"}, body:JSON.stringify({statut:x.id})}, t), loadPosts); });
  document.querySelectorAll("[data-fc]").forEach(b => b.onclick = () => { noterActivite(); if(fopen === b.dataset.fc){ fopen = null; render(); } else { fopen = b.dataset.fc; fcoms = []; fcd = ""; render(); loadFcoms(); } });
  document.querySelectorAll("[data-rb]").forEach(b => b.onclick = async () => {
    b.disabled = true; let m = "";
    try{ await withAuth(t => sb("/rest/v1/statuts", {method:"POST", headers:{Prefer:"return=minimal"}, body:JSON.stringify({repost_de:b.dataset.rb})}, t)); m = "Publication republiée ✓"; }
    catch(e){ m = /duplicate|23505|unique/i.test(e.message) ? "Tu as déjà republié cette publication." : /propre/i.test(e.message) ? "Tu ne peux pas republier ta propre publication." : "Impossible de republier : " + e.message; }
    await loadPosts(); feedMsg = m; render(); setTimeout(() => { if(feedMsg === m){ feedMsg = ""; render(); } }, 3000);
  });
  document.querySelectorAll("[data-sh]").forEach(b => b.onclick = async () => {
    const x = posts.find(y => y.id === b.dataset.sh); if(!x) return;
    const rc = await rpc("partage_creer", {p_type:"publication", p_cible:x.id}).catch(() => null), url = location.origin + location.pathname + "#p=" + x.id + (rc ? "&r=" + rc : "");
    const txt = ((x.texte || "").slice(0, 100) + ((x.texte || "").length > 100 ? "…" : "")).trim();
    const text = (txt ? "« " + txt + " » " : "") + "Une publication sur ALapp";
    if(navigator.share){ try{ await navigator.share({title:"ALapp", text, url}); return; }catch(e){ if(e && e.name === "AbortError") return; } }
    try{ await navigator.clipboard.writeText(url); feedMsg = "Lien copié ✓"; }catch(e){ feedMsg = "Copie ce lien : " + url; }
    render(); setTimeout(() => { if(feedMsg.startsWith("Lien copié")){ feedMsg = ""; render(); } }, 2500);
  });
  const fci = $("#fci"); if(fci) fci.oninput = e => { fcd = e.target.value; };
  const fall = async () => { await loadFcoms(); await loadPosts(); };
  document.querySelectorAll("[data-fcs]").forEach(b => b.onclick = () => { const texte = fcd.trim(); if(!texte) return; fcd = ""; fdo(t => sb("/rest/v1/commentaires", {method:"POST", headers:{Prefer:"return=minimal"}, body:JSON.stringify({statut:b.dataset.fcs, texte})}, t), fall); });
  document.querySelectorAll("[data-fe]").forEach(b => b.onclick = () => { const c = fcoms.find(y => y.id === b.dataset.fe), n = prompt("Modifier le commentaire", c.texte); if(n === null || !n.trim()) return; fdo(t => sb("/rest/v1/commentaires?id=eq." + c.id, {method:"PATCH", headers:{Prefer:"return=minimal"}, body:JSON.stringify({texte:n.trim(), modifie:true})}, t), fall); });
  document.querySelectorAll("[data-fd]").forEach(b => b.onclick = () => { if(confirm("Supprimer ce commentaire ?")) fdo(t => sb("/rest/v1/commentaires?id=eq." + b.dataset.fd, {method:"DELETE", headers:{Prefer:"return=minimal"}}, t), fall); });
  document.querySelectorAll("[data-e]").forEach(b => b.onclick = async () => {
    const x = posts.find(y => y.id === b.dataset.e); const n = prompt("Modifier le statut", x.texte || ""); if(n === null) return;
    try{ await withAuth(t => sb("/rest/v1/statuts?id=eq." + x.id, {method:"PATCH", headers:{Prefer:"return=minimal"}, body:JSON.stringify({texte:n.trim()})}, t)); await loadPosts(); }catch(e){ feedMsg = e.message; render(); }
  });
  document.querySelectorAll("[data-d]").forEach(b => b.onclick = async () => {
    if(!confirm("Supprimer ce statut ?")) return;
    try{ await withAuth(t => sb("/rest/v1/statuts?id=eq." + b.dataset.d, {method:"DELETE", headers:{Prefer:"return=minimal"}}, t)); await loadPosts(); }catch(e){ feedMsg = e.message; render(); }
  });
}


/* ===== Affichage PC : colonne de droite sur l'accueil ===== */
let asideD = {t:0, ev:[], sug:[], busy:false};
function renderFeed(demo){
  renderFeedOne(demo);
  if(isDesk() && !DEMO && !solo) wrapFeedDesk();
}
function wrapFeedDesk(){
  const M = document.createElement("div"); M.className = "hmain";
  while(app.firstChild) M.appendChild(app.firstChild);
  const S = document.createElement("aside"); S.className = "hside"; S.innerHTML = asideHtml(); bindAside(S);
  const W = document.createElement("div"); W.className = "hsplit"; W.appendChild(M); W.appendChild(S);
  app.appendChild(W);
  if(Date.now() - asideD.t > 60000 && !asideD.busy) loadAside();
}
function asideHtml(){
  const p = profile || {};
  const evs = asideD.ev.map(e => { const d = new Date(e.date_debut); return '<div class="asr" data-ae="1"><div class="asd"><b>' + d.getDate() + '</b><span>' + esc(d.toLocaleDateString("fr-FR", {month:"short"}).replace(".", "")) + '</span></div><div class="asi"><b>' + esc(e.titre) + '</b><small>' + esc(e.lieu || "") + '</small></div></div>'; }).join("");
  const sug = asideD.sug.map(u => '<div class="asr" data-au="' + esc(u.id) + '">' + avh(u.id, u.nom || u.pseudo, "s") + '<div class="asi"><b>' + esc(u.nom || "Étudiant") + '</b><small>' + esc([u.niveau, u.filiere].filter(Boolean).join(" · ") || "@" + (u.pseudo || "")) + '</small></div></div>').join("");
  return '<div class="card"><div class="asr" data-ap="1">' + avh(session.id, p.nom || p.pseudo, "s") + '<div class="asi"><b>' + esc(p.nom || p.pseudo || "Mon profil") + '</b><small>' + esc(String(myPts || 0)) + ' points</small></div></div><button class="more" data-ak="1">Voir mes points</button></div>' +
    '<div class="card"><h3>Événements à venir</h3>' + (evs || '<small class="pt">Aucun événement pour l’instant.</small>') + '<button class="more" data-am="1">Voir la Communauté</button></div>' +
    (sug ? '<div class="card"><h3>Étudiants à découvrir</h3>' + sug + '</div>' : '');
}
function bindAside(S){
  S.querySelectorAll("[data-ap]").forEach(b => b.onclick = () => go("profile"));
  S.querySelectorAll("[data-ak]").forEach(b => b.onclick = () => go("points"));
  S.querySelectorAll("[data-ae],[data-am]").forEach(b => b.onclick = () => { cf = "ev"; go("com"); });
  S.querySelectorAll("[data-au]").forEach(b => b.onclick = () => openUser(b.dataset.au));
}
async function loadAside(){
  if(!session) return;
  asideD.busy = true;
  const g = path => withAuth(t => sb(path, {}, t)).catch(() => null);
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const [ev, fl, pr] = await Promise.all([
    g("/rest/v1/evenements?select=id,titre,lieu,date_debut&date_debut=gte." + encodeURIComponent(d.toISOString()) + "&order=date_debut.asc&limit=3"),
    g("/rest/v1/abonnements?suiveur=eq." + session.id + "&select=suivi"),
    g("/rest/v1/profiles?select=id,nom,pseudo,niveau,filiere&id=neq." + session.id + "&limit=30")
  ]);
  const fo = new Set((fl || []).map(x => x.suivi));
  asideD = {t:Date.now(), busy:false, ev:ev || [], sug:(pr || []).filter(u => !fo.has(u.id) && !blocked.has(u.id)).slice(0, 4)};
  const S = document.querySelector(".hside");
  if(S && tab === "feed"){ S.innerHTML = asideHtml(); bindAside(S); }
}
