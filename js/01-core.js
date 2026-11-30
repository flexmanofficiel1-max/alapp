// === À REMPLIR avec tes accès Supabase (Project Settings > API) ===
const SUPABASE_URL = "https://tylnzfckkierwalomjuy.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR5bG56ZmNra2llcndhbG9tanV5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2OTAxNzQsImV4cCI6MjEwODI2NjE3NH0.N4P3YBIDu9mnaYqwMxYFY2tmDsn8GXyJZdXCngVb_Zg";
// ================================================================
const DEMO = !SUPABASE_URL || !SUPABASE_KEY;
const NIVEAUX = ["BTS 1","BTS 2","Licence 1","Licence 2","Licence 3","Master 1","Master 2","Doctorat"];
// Liste des établissements proposés à l'inscription et dans la modification du profil (l'option « Autre » reste possible)
const UNIVERSITES = ["CERAP","ESBTP","ESC","ESMA","ETIC","Grand U","Groupe CSI","Groupe Loko","HEGES","IFSM","IIPEA","ISFOP Z-4","ITA","IUA","LPMME","UCAO-UUA","UIPA","Université Abdou Moumouni de Niamey","Université Félix Houphouët-Boigny","Université Nangui Abrogoua","Université Nord-Sud","Université Peleforo Gon Coulibaly","UPS","UVCI"].sort((a, b) => a.localeCompare(b, "fr", {sensitivity:"base"}));
const uniNorm = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
function uniFieldHtml(val){
  val = String(val || "").trim();
  const hit = UNIVERSITES.find(u => uniNorm(u) === uniNorm(val));
  const autre = !!val && !hit;
  return '<label>Établissement</label><select id="unis"><option value="">— Choisis ton établissement —</option>' + UNIVERSITES.map(u => '<option' + (u === hit ? " selected" : "") + '>' + esc(u) + '</option>').join("") + '<option value="__autre"' + (autre ? " selected" : "") + '>Autre (écrire mon établissement)</option></select><input id="uni" placeholder="Nom de ton établissement" value="' + esc(autre ? val : (hit || "")) + '"' + (autre ? "" : " hidden") + '>';
}
function bindUniField(){
  const s = $("#unis"), i = $("#uni"); if(!s || !i) return;
  const sync = () => {
    if(s.value === "__autre"){ if(UNIVERSITES.includes(i.value)) i.value = ""; i.hidden = false; }
    else { i.hidden = true; i.value = s.value; }
  };
  s.onchange = sync; sync();
}
const $ = s => document.querySelector(s);
const app = $("#app");
const DESKMQ = window.matchMedia("(min-width:900px)");
function isDesk(){ return DESKMQ.matches; }
let mode = "splash", msg = "", ok = false, busy = false, session = null, profile = null, editing = false, tab = "feed", posts = [], draft = "", file = null, feedMsg = "", loading = false, msgs = [], convs = [], peer = null, sres = [], poll = null, mdraft = "", mfile = null, msgMsg = "", dk = "", sending = false, prefs = {}, eph = null, ephAll = {}, sel = null, chatLoaded = false;

const store = {
  get(k){ try{ return JSON.parse(localStorage.getItem(k)); }catch(e){ return null; } },
  set(k,v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} }
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

async function sb(path, opts = {}, token){
  const r = await fetch(SUPABASE_URL + path, {...opts, headers:{apikey:SUPABASE_KEY, "Content-Type":"application/json", Authorization:"Bearer " + (token || SUPABASE_KEY), ...(opts.headers||{})}});
  const t = await r.text(); let d = null; try{ d = t ? JSON.parse(t) : null; }catch(e){}
  if(!r.ok){
    let m = (d && (d.msg || d.message || d.error_description || d.error)) || "Erreur " + r.status;
    if(/profiles_pseudo_unique/.test(String(m))) m = "Ce pseudo est déjà pris.";
    throw new Error(m);
  }
  return d;
}

