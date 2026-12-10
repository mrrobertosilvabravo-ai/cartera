/* =====================================================================
 * Panel de mi cartera.
 * Lee de Supabase lo que descargan las funciones (historial, precios, velas,
 * eventos, estado de las alertas y tu registro) y calcula con el mismo modelo
 * que las alertas de Telegram (compartido/modelo.js), así ambos coinciden.
 * Lo que cambia respecto de la versión de Apps Script está marcado con
 * "Supabase" o en las secciones nuevas al final del archivo.
 * ===================================================================== */
import { MODEL } from "./compartido/modelo.js";
import { seriesConVivo, vivoAlCierre } from "./compartido/series.js";
import { FONDOS, leerMonto, validarCapital, capitalHoy, repartirAporte, desvios } from "./compartido/capital.js";
import { validarAjustes } from "./compartido/ajustes.js";
import { SUPABASE_URL, SUPABASE_CLAVE } from "./config.js";

var configurado=/^https?:\/\/[^\s]+$/.test(SUPABASE_URL)&&!/TU-PROYECTO/.test(SUPABASE_URL)&&!!SUPABASE_CLAVE&&!/TU-CLAVE/.test(SUPABASE_CLAVE);
var sb=configurado?window.supabase.createClient(SUPABASE_URL,SUPABASE_CLAVE,{auth:{persistSession:true,autoRefreshToken:true,storageKey:"pc_sesion"}}):null;

var EVENTS=null; /* se cargan solos desde el calendario semanal */
/* Tus ETF en XTB. "ref" = ETF de EE.UU. equivalente usado para el cálculo. Horario en hora local de cada bolsa. */
var MIS_ETF=[
  {xtb:"QQQM.US",simbolo:"QQQM",bolsa:"EEUU",ref:"QQQ",nombre:"NASDAQ 100",zona:"America/New_York",abre:"09:30",cierra:"16:00",mon:"USD"},
  {xtb:"EIMI.UK",simbolo:"EIMI",bolsa:"LSE",ref:"EEM",nombre:"Emergentes",zona:"Europe/London",abre:"08:00",cierra:"16:30",mon:"USD"},
  {xtb:"SMH.US",simbolo:"SMH",bolsa:"EEUU",ref:"SMH",nombre:"Semiconductores",zona:"America/New_York",abre:"09:30",cierra:"16:00",mon:"USD"}
];
var ASSETS=MIS_ETF.map(function(e){return {sym:e.ref,name:e.nombre,fund:e.xtb,etf:e,vol:e.ref==="SMH"?.02:e.ref==="EEM"?.011:.013,mu:e.ref==="SMH"?.0007:e.ref==="EEM"?.0002:.0005};});
var FEATS=[{sym:"HYG",vol:.004,mu:.0001},{sym:"IEF",vol:.004,mu:0},{sym:"RSP",vol:.011,mu:.0003},{sym:"SPY",vol:.011,mu:.0003}];
var MACRO=[{sym:"UUP",name:"Dólar (UUP)",vol:.004,mu:0},{sym:"BNO",name:"Petróleo Brent (BNO)",vol:.02,mu:.0001},{sym:"EWY",name:"Corea / Kospi (EWY)",vol:.015,mu:.0002}];
var BATCH_A=["QQQ","EEM","SMH","HYG","IEF","RSP","SPY"],BATCH_B=["UUP","BNO","EWY"],SLOW=["HYG","IEF","RSP","SPY","UUP","BNO","EWY"];
var ALL=BATCH_A.concat(BATCH_B);
var $=function(id){return document.getElementById(id);};
var LS={get:function(k,d){try{var v=localStorage.getItem("pc_"+k);return v?JSON.parse(v):d}catch(e){return d}},set:function(k,v){try{localStorage.setItem("pc_"+k,JSON.stringify(v))}catch(e){}}};
var cfg=LS.get("cfg",{mu:7.8,w:{QQQ:55,EEM:25,SMH:20}}),AJ=LS.get("ajustes",null);
var hist=LS.get("hist3",{}),live=LS.get("live",{}),EST=LS.get("estado",{}),REG=LS.get("registro",[]),ultimaCarga=LS.get("ultimaCarga",0),sinConexion=false;
var demo=false,tick=0,timer=null,lastErr="",busy=false;
var cache={key:"",res:null,F:null,cal:null};

function fmt(v,d){d=d==null?2:d;return v==null||!isFinite(v)?"–":v.toLocaleString("es-CL",{minimumFractionDigits:d,maximumFractionDigits:d});}
function pct(v,d){return (v>0?"+":"")+fmt(v,d==null?1:d)+"%";}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function ny(){var p=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour12:false,weekday:"short",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).formatToParts(new Date());var g=function(t){return (p.find(function(x){return x.type===t;})||{}).value;};var h=(+g("hour"))%24,m=+g("minute"),wd=g("weekday");return {date:g("year")+"-"+g("month")+"-"+g("day"),min:h*60+m,open:["Sat","Sun"].indexOf(wd)<0&&h*60+m>=570&&h*60+m<960};}
function tzNow(tz){var p=new Intl.DateTimeFormat("en-US",{timeZone:tz,hour12:false,weekday:"short",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).formatToParts(new Date());var g=function(t){return (p.find(function(x){return x.type===t;})||{}).value;};return {date:g("year")+"-"+g("month")+"-"+g("day"),min:((+g("hour"))%24)*60+(+g("minute")),wd:["Sat","Sun"].indexOf(g("weekday"))<0};}
function hm(x){var q=x.split(":");return (+q[0])*60+(+q[1]);}
function etfOpen(e){var t=tzNow(e.zona);return t.wd&&t.min>=hm(e.abre)&&t.min<hm(e.cierra);}
function toChile(e,x){var d=tzNow("America/Santiago").min-tzNow(e.zona).min,m=((hm(x)+d)%1440+1440)%1440;return ("0"+Math.floor(m/60)).slice(-2)+":"+("0"+m%60).slice(-2);}
function bolsas(){var seen={},out=[];MIS_ETF.forEach(function(e){if(seen[e.bolsa])return;seen[e.bolsa]=1;out.push({n:e.bolsa==="LSE"?"Londres":e.bolsa==="XETR"?"Fráncfort":e.bolsa==="EEUU"?"Nueva York":e.bolsa,e:e,open:etfOpen(e),a:toChile(e,e.abre),c:toChile(e,e.cierra)});});return out;}
var xtbLive=LS.get("xtb",{});
var CAP=LS.get("capital",null),CAP_FALTA=false;   // última copia de tu capital en XTB (tabla "capital", script 3)
/* ---------- datos (desde Supabase) ---------- */
var INTRA=LS.get("intra",{});   // velas de 5 minutos (EE.UU.) para decidir el momento de compra dentro del día
function intraSyms(){var o={};MIS_ETF.forEach(function(e){o[e.bolsa==="EEUU"?e.simbolo:e.ref]=+cfg.w[e.ref]||0;});return o;}
function q(r){if(r.error)throw new Error(r.error.message);return r.data;}
async function cargarDatos(){
  // Ajustes (pesos, retorno esperado y umbrales de las alertas)
  var aj=q(await sb.from("ajustes").select("*").eq("id",1).maybeSingle());
  if(aj){AJ=aj;cfg={mu:+aj.retorno_esperado,w:{QQQ:+aj.pesos.QQQ,EEM:+aj.pesos.EEM,SMH:+aj.pesos.SMH}};LS.set("cfg",cfg);LS.set("ajustes",AJ);}
  // Historial diario: solo se descarga lo que cambió (1 vez al día)
  var idx=q(await sb.from("historial").select("simbolo,dia,actualizado"));
  var cambio=idx.filter(function(r){return !hist[r.simbolo]||hist[r.simbolo].v!==r.actualizado;}).map(function(r){return r.simbolo;});
  if(cambio.length){q(await sb.from("historial").select("simbolo,dia,d,c,actualizado").in("simbolo",cambio)).forEach(function(r){hist[r.simbolo]={f:r.dia,v:r.actualizado,d:r.d,c:r.c};});LS.set("hist3",hist);}
  // Últimos precios: EE.UU. (Twelve Data) y Londres (tu hoja de Google)
  var vv=q(await sb.from("vivo").select("*"));live={};xtbLive={};
  vv.forEach(function(r){var t=Date.parse(r.t);if(r.fuente==="google_finance")xtbLive[r.simbolo]={p:r.p,pc:r.pc,cur:r.moneda,tt:r.hora_precio||"",t:t,date:r.fecha};else live[r.simbolo]={p:r.p,pc:r.pc,t:t,date:r.fecha};});
  LS.set("live",live);LS.set("xtb",xtbLive);
  var vl=q(await sb.from("velas").select("simbolo,t,c"));INTRA={};vl.forEach(function(r){INTRA[r.simbolo]={t:r.t,c:r.c};});LS.set("intra",INTRA);
  var ev=q(await sb.from("eventos").select("lista").eq("id",1).maybeSingle());EVENTS=ev?ev.lista:[];LS.set("events",EVENTS);
  var es=q(await sb.from("estado").select("clave,valor").or("clave.in.(decision,revisado,decision_hora,decision_ts,creditos),clave.like.salud_*"));
  EST={};es.forEach(function(r){EST[r.clave]=r.valor;});LS.set("estado",EST);
  REG=q(await sb.from("decisiones").select("*").order("fecha",{ascending:false}).limit(104));LS.set("registro",REG);
  var cp=await sb.from("capital").select("fecha,total,posiciones,precios").order("fecha",{ascending:false}).limit(1);
  CAP_FALTA=!!cp.error;CAP=cp.error?null:(cp.data[0]||null);if(CAP)CAP.total=+CAP.total;LS.set("capital",CAP);
  ultimaCarga=Date.now();LS.set("ultimaCarga",ultimaCarga);cache.key="";
}
function alerta(){if(!EST.decision)return null;return {dec:EST.decision,hora:EST.revisado||EST.decision_hora||"",desde:EST.decision_hora||"",ts:+(EST.decision_ts||0)||null};}

// Solo cierres: el precio de hoy cuenta recién a las 16:15 de Nueva York. Misma regla que las alertas
// (compartido/series.js), así la recomendación cambia a lo más una vez al día. Los precios en vivo se
// muestran aparte (tabla de fondos y "¿Cuándo comprar hoy?").
function seriesAll(){var n=ny();return seriesConVivo(hist,demo?{}:vivoAlCierre(live,n.date,n.min),ALL);}

/* ---------- render ---------- */
var SHORT={QQQ:"Nasdaq",EEM:"Emergentes",SMH:"Semis"};
function mini(a){var k=Math.min(60,a.c.length),c=a.c.slice(-k),mn=Math.min.apply(null,c),mx=Math.max.apply(null,c),W=110,H=34;
  var p=c.map(function(v,i){return (i/(k-1)*(W-4)+2).toFixed(1)+","+(H-3-(v-mn)/(mx-mn||1)*(H-6)).toFixed(1);}).join(" ");
  return '<svg class="mini" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" aria-hidden="true"><polyline points="'+p+'" fill="none" stroke="'+(c[k-1]>=c[0]?"var(--good)":"var(--bad)")+'" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>';}
function spark(a){
  var k=Math.min(180,a.c.length),c=a.c.slice(-k),m5=a.m50.slice(-k),m2=a.m200.slice(-k),vals=c.concat(m5,m2).filter(function(x){return x!=null;});
  var mn=Math.min.apply(null,vals),mx=Math.max.apply(null,vals),W=320,H=84;var x=function(i){return i/(k-1)*(W-8)+4;},y=function(v){return H-6-(v-mn)/(mx-mn||1)*(H-12);};
  var pts=function(arr){return arr.map(function(v,i){return v==null?"":x(i)+","+y(v);}).filter(Boolean).join(" ");};
  var area='<polygon fill="var(--accent)" fill-opacity=".08" points="'+x(0)+','+H+' '+pts(c)+' '+x(k-1)+','+H+'"/>';
  return '<svg class="spark" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" role="img" aria-label="Precio de los últimos '+k+' días con sus medias de 50 y 200 días">'+area+
    '<polyline fill="none" stroke="var(--muted)" stroke-width="1.3" stroke-dasharray="4 3" points="'+pts(m2)+'"/><polyline fill="none" stroke="var(--warn)" stroke-width="1.3" points="'+pts(m5)+'"/><polyline fill="none" stroke="var(--accent)" stroke-width="2" points="'+pts(c)+'"/><circle cx="'+x(k-1)+'" cy="'+y(c[k-1])+'" r="3.5" fill="var(--accent)"/></svg>'+
    '<div class="legend"><span style="--c:var(--accent)">Precio (ref. EE.UU.)</span><span style="--c:var(--warn)">Media 50 días</span><span style="--c:var(--muted)">Media 200 días</span></div>';
}
function cellFor(s){
  var v=s.v;
  if(s.k==="m200"||s.k==="m50")return s.s>0?["Al alza","t-good","sobre su media"]:["A la baja","t-bad","bajo su media"];
  if(s.k==="macd")return s.s>0?["Acelerando","t-good","MACD positivo"]:["Frenando","t-bad","MACD negativo"];
  if(s.k==="mom")return s.s>0?["Subió "+pct(v),"t-good","en 4 semanas"]:s.s<0?["Cayó "+pct(v).replace("-",""),"t-bad","en 4 semanas"]:["Sin cambio","t-na",pct(v)+" en 4 semanas"];
  if(s.k==="rsi")return v<30?["Sobrevendido","t-good","RSI "+fmt(v,0)]:v>70?["Sobrecomprado","t-bad","RSI "+fmt(v,0)]:["Normal","t-na","RSI "+fmt(v,0)];
  return s.s<0?["Alta","t-bad",fmt(v*100,0)+"% anual"]:s.s>0?["Baja","t-good",fmt(v*100,0)+"% anual"]:["Normal","t-na",fmt(v*100,0)+"% anual"];
}
function compass(D){
  var S=300,c=150,R=118,X=function(f){return c+f*R*.72;},Y=function(s){return c-s*R*.72;};
  var q=function(x,y,w,h,cls,t1,t2,tx,ty,anchor){return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="var(--tone-bg)" class="'+cls+'"><title>'+t2+'</title></rect><text x="'+tx+'" y="'+ty+'" text-anchor="'+anchor+'" font-size="11.5" font-weight="700" fill="var(--tone)" class="'+cls+'">'+t1+'</text>';};
  var s='<svg viewBox="0 0 '+S+' '+(S+26)+'" role="img" aria-label="Mapa de la tendencia: fondo frente a corto plazo. Diagnóstico: '+esc(D.label)+'">';
  s+=q(c,c-R-12,R+12,R+12,"t-good","Alza confirmada","fondo y corto plazo ↑",c+R+6,c-R+4,"end");
  s+=q(c-R-12,c-R-12,R+12,R+12,"t-warn","Pausa en alza","fondo ↑, corto plazo ↓",c-R-6,c-R+4,"start");
  s+=q(c,c,R+12,R+12,"t-warn","Rebote frágil","fondo ↓, corto plazo ↑",c+R+6,c+R+4,"end");
  s+=q(c-R-12,c,R+12,R+12,"t-bad","Tendencia bajista","fondo y corto plazo ↓",c-R-6,c+R+4,"start");
  s+='<circle cx="'+c+'" cy="'+c+'" r="'+(R*.72*.25)+'" fill="var(--surface)" stroke="var(--line)" stroke-dasharray="3 3"/><text x="'+c+'" y="'+(c+R*.72*.25+13)+'" text-anchor="middle" font-size="10.5" fill="var(--muted)">lateral</text>';
  s+='<line x1="'+(c-R-12)+'" x2="'+(c+R+12)+'" y1="'+c+'" y2="'+c+'" stroke="var(--line)"/><line x1="'+c+'" x2="'+c+'" y1="'+(c-R-12)+'" y2="'+(c+R+12)+'" stroke="var(--line)"/>';
  var groups={};D.items.forEach(function(it){var k=it.fast+"|"+it.slow;(groups[k]=groups[k]||{f:it.fast,s:it.slow,n:[]}).n.push(it.name);});
  Object.keys(groups).forEach(function(k){var g=groups[k],x=X(g.f),y=Y(g.s),left=x>c+R*.5;
    s+='<circle cx="'+x+'" cy="'+y+'" r="5" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.5"><title>'+esc(g.n.join(", "))+'</title></circle>';
    g.n.forEach(function(n,i){s+='<text x="'+(left?x-9:x+9)+'" y="'+(y+4+(i-(g.n.length-1)/2)*13)+'" text-anchor="'+(left?"end":"start")+'" font-size="11.5" font-weight="600" fill="var(--ink)">'+esc(n)+'</text>';});});
  var px=X(D.fast),py=Y(D.slow);
  s+='<circle cx="'+px+'" cy="'+py+'" r="11" fill="var(--accent)" fill-opacity=".18"/><circle cx="'+px+'" cy="'+py+'" r="6.5" fill="var(--accent)"><title>Tu cartera</title></circle>';
  s+='<text x="'+c+'" y="'+(S+18)+'" text-anchor="middle" font-size="11.5" fill="var(--muted)">← corto plazo baja · corto plazo sube →</text>';
  s+='<text transform="translate(10 '+c+') rotate(-90)" text-anchor="middle" font-size="11.5" fill="var(--muted)">fondo ↓ · fondo ↑</text>';
  return s+'</svg><div class="legend" style="justify-content:center;margin-top:4px"><span style="--c:var(--accent)">Tu cartera</span><span style="--c:var(--ink)">Cada fondo</span></div>';
}
function evWhen(e){var d=e[2]?new Date(e[2]):new Date(e[0]+"T12:00:00");var f=d.toLocaleDateString("es-CL",{timeZone:"America/Santiago",weekday:"short",day:"numeric",month:"short"});if(!e[2])return f;
  var h=d.toLocaleTimeString("es-CL",{timeZone:"America/Santiago",hour:"2-digit",minute:"2-digit",hour12:false}),m=hm(h);
  var closed=MIS_ETF.filter(function(x){return hm(toChile(x,x.cierra))<=m;}).map(function(x){return x.xtb;});
  return f+" · "+h+(closed.length===MIS_ETF.length?" · tus ETF ya cerraron: efecto al abrir el día siguiente":closed.length?" · "+closed.join(" y ")+(closed.length>1?" ya cerraron":" ya cerró"):"");}
function daysTo(d){var t=ny().date;return Math.round((Date.parse(d)-Date.parse(t))/864e5);}
var FNAME={credito:"Crédito (HYG/IEF)",amplitud:"Amplitud (RSP/SPY)",chips:"Chips vs Nasdaq (SMH/QQQ)",mes:"Mes del año"};
var MES=["","enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];

var HZ=[{k:"1w",t:"1 semana",d:5},{k:"1m",t:"1 mes",d:21},{k:"3m",t:"3 meses",d:63},{k:"1y",t:"1 año",d:252},{k:"5y",t:"5 años",y:5},{k:"15y",t:"15 años",y:15},{k:"20y",t:"20 años",y:20}];
var MESES=["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
function fechaEn(dias){var t=new Date(Date.now()+dias*864e5);return t.getDate()+" "+MESES[t.getMonth()];}
var ALERTA=null;   // última recomendación enviada por tus alertas (tabla "estado")
function habiles(n){var t=new Date(),k=0;while(k<n){t.setDate(t.getDate()+1);if(t.getDay()%6)k++;}return t.getDate()+" "+MESES[t.getMonth()];}
function nyOff(){var t=tzNow("America/New_York"),d=new Date();var loc=Date.UTC(+t.date.slice(0,4),+t.date.slice(5,7)-1,+t.date.slice(8,10),Math.floor(t.min/60),t.min%60);return Math.round((loc-d.getTime())/9e5)*9e5;}
function nyEpoch(s){return Date.UTC(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8,10),+s.slice(11,13),+s.slice(14,16))-nyOff();}
function hhmm(ms){return new Date(ms).toLocaleTimeString("es-CL",{hour:"2-digit",minute:"2-digit",hour12:false});}
function chip(l,v,t){return '<span class="chip '+t+'"><span class="dot"></span>'+l+': '+v+'</span>';}
function renderWhen(C,dec,evSoon,up){
  var I=null;try{I=MODEL.intraday(INTRA,intraSyms());}catch(e){I=null;}
  var al=$("w-alert"),alTxt="";
  if(ALERTA&&ALERTA.dec){alTxt="Tu alerta ("+ALERTA.hora+"): \""+ALERTA.dec+"\""+(dec[0]==="–"?"":ALERTA.dec===dec[0]?" · coincide con el panel.":" · el panel calcula \""+dec[0]+"\" con el cierre más reciente; tus alertas la actualizan en el resumen del cierre.");
    if(I&&ALERTA.ts){var k=-1;for(var q=0;q<I.t.length;q++)if(nyEpoch(I.t[q])>=ALERTA.ts){k=q;break;}
      if(k>0){var ch=(I.c[I.c.length-1]/I.c[k-1]-1)*100;alTxt+=" Desde que cambió a esa recomendación ("+hhmm(ALERTA.ts)+"), tu cartera va "+pct(ch)+".";}}}
  al.hidden=!alTxt;al.textContent=alTxt;
  // Solo en semanas de adelantar importa el momento del día (para el tramo extra).
  if(dec[0]!=="–"&&dec[0]!=="Buena semana para adelantar"){
    var us0=MIS_ETF.filter(function(e){return e.bolsa==="EEUU";})[0]||{zona:"America/New_York",abre:"09:30"};
    $("w-head").textContent="¿Cuándo comprar hoy?";$("w-when").className="when-v t-na";$("w-when").textContent="Cuando quieras";
    $("w-why").textContent="Esta semana no hay tramo extra que esperar: haz tu aporte a cualquier hora. En Nueva York, si puedes, evita los primeros 30 minutos tras la apertura ("+toChile(us0,us0.abre)+" a "+toChile(us0,"10:00")+" en Chile): suelen ser los más volátiles.";
    $("w-chips").innerHTML=I?[I.dayChg!=null?chip("Hoy",pct(I.dayChg),I.dayChg>=0?"t-good":"t-bad"):"",I.h1Chg!=null?chip("Última hora",pct(I.h1Chg),I.h1Chg>=0?"t-good":"t-bad"):""].join(""):"";
    return;
  }
  if(I){
    $("w-head").textContent="¿Cuándo comprar hoy? · velas de 5 min";
    var open=ny().open,M=MODEL.intradayMsg(I),txt=M[0],tone=M[1],why=M[2],X=I.ind;
    if(open&&I.est&&I.est.min<=I.toClose&&/~/.test(txt))txt+=" (cerca de las "+hhmm(Date.now()+I.est.min*6e4)+")";
    if(!open){var us=MIS_ETF.filter(function(e){return e.bolsa==="EEUU";})[0]||{zona:"America/New_York",abre:"09:30"};txt="Mercado de EE.UU. cerrado · abre a las "+toChile(us,us.abre);tone="t-na";why="Al último cierre: "+M[0].toLowerCase()+". Al abrir, espera unos 30 minutos: es el tramo más volátil del día.";}
    else if(I.ahora!==I.st)why+=" (Las últimas velas apuntan a otro estado; cambia si se mantiene 15 minutos.)";
    if(evSoon&&up&&up[0]&&tone!=="t-bad")why+=" Evento importante el "+up[0][0].slice(8,10)+"/"+up[0][0].slice(5,7)+".";
    $("w-when").className="when-v "+tone;$("w-when").textContent=txt;$("w-why").textContent=why;
    var pbT=X.pb>1?"sobre banda alta":X.pb<0?"bajo banda baja":X.pb>.5?"mitad alta":"mitad baja",D=C.ST;
    $("w-chips").innerHTML=[I.dayChg!=null?chip("Hoy",pct(I.dayChg),I.dayChg>=0?"t-good":"t-bad"):"",I.h1Chg!=null?chip("Última hora",pct(I.h1Chg),I.h1Chg>=0?"t-good":"t-bad"):"",
      chip("EMA 9/21",X.tend>0?"al alza":"a la baja",X.tend>0?"t-good":"t-bad"),chip("MACD",X.imp>0?"subiendo":"bajando",X.imp>0?"t-good":"t-bad"),
      chip("RSI",fmt(X.rsi,0),X.rsi>70?"t-warn":X.rsi<30?"t-good":"t-na")].join("");
    return;
  }
  var T=C.ST;if(!T){$("w-when").textContent="–";return;}
  $("w-head").textContent="Mejor momento para el tramo extra · velas diarias";
  var I=T.ind,dd=T.est?T.est.d:null,cuando=dd?" ~"+dd+" día"+(dd>1?"s":"")+" hábil"+(dd>1?"es":"")+" (cerca del "+habiles(dd)+")":"";
  var M={sobrecompra:["Esperar un retroceso"+cuando,"t-warn","Subió rápido: RSI "+fmt(I.rsi,0)+" y precio "+fmt(I.dist,1)+"% sobre su media de 20 días. En el pasado tardó"+(dd?" ~"+dd+" días":" unos días")+" en volver a esa media."],
    bajista:["Esperar a que gire"+cuando,"t-bad","Tendencia corta a la baja (EMA 9 bajo EMA 21) y el impulso (MACD) sigue cayendo."+(dd?" En el pasado el giro tardó ~"+dd+" días.":"")],
    girando:["Puedes entrar de a poco","t-warn","La tendencia corta aún es bajista, pero el impulso (MACD) ya está subiendo."],
    cruce:["Ahora: la tendencia corta giró al alza","t-good","La EMA 9 cruzó sobre la EMA 21 en los últimos días."],
    retroceso:["Ahora: buen punto de entrada","t-good","Tendencia corta al alza y el precio cerca de su media de 20 días: es un retroceso dentro del alza."],
    alza:["Ahora o en tu día habitual","t-na","Tendencia corta al alza, sin exceso. No hay ventaja clara en esperar."]}[T.st];
  var txt=M[0],tone=M[1],why=M[2];
  if(dec[0].indexOf("Riesgo alto")===0)why+=" Riesgo de caída alto: espera movimientos bruscos, pero mantén tu aporte habitual.";
  if(evSoon&&up&&up[0]&&tone!=="t-bad")why+=" Evento importante el "+up[0][0].slice(8,10)+"/"+up[0][0].slice(5,7)+": mejor después.";
  $("w-when").className="when-v "+tone;$("w-when").textContent=txt;$("w-why").textContent=why;
  var pbT=I.pb>1?"sobre banda alta":I.pb<0?"bajo banda baja":I.pb>.5?"mitad alta":"mitad baja";
  $("w-chips").innerHTML=[["EMA 9/21",I.tend>0?"al alza":"a la baja",I.tend>0?"t-good":"t-bad"],["MACD",I.imp>0?"subiendo":"bajando",I.imp>0?"t-good":"t-bad"],
    ["RSI",fmt(I.rsi,0),I.rsi>70?"t-warn":I.rsi<30?"t-good":"t-na"],["Bollinger",pbT,I.pb>1?"t-warn":I.pb<0?"t-good":"t-na"]]
    .map(function(x){return '<span class="chip '+x[2]+'"><span class="dot"></span>'+x[0]+': '+x[1]+'</span>';}).join("");
}
function compute(){
  var S=seriesAll(),key=JSON.stringify(cfg.w)+cfg.mu+"|"+Object.keys(S).map(function(s){return s+S[s].c.length+S[s].c[S[s].c.length-1];}).join(",");
  if(cache.key===key)return cache;
  var F=MODEL.features(S);S.PORT=MODEL.portfolioSeries(S,cfg.w);
  var res=ASSETS.map(function(a){return {a:a,r:MODEL.analyze(a.sym,S,21,F),w:MODEL.analyze(a.sym,S,5,F)};});
  var H={};
  if(S.PORT)HZ.forEach(function(h){
    if(h.d){var r=MODEL.analyze("PORT",S,h.d,F);if(r)H[h.k]={p:r.p,base:r.base,usaSenal:r.usaSenal,moves:r.moves,cal:r.calib,r:r,method:"Historial"};}
    else{var l=MODEL.longTerm(S.PORT,h.y,(+cfg.mu||7.8)/100);H[h.k]={p:l.p,base:null,moves:l.moves,cal:null,method:"Modelo",vol:l.vol};}
  });
  var R5=S.PORT?MODEL.riskAnalyze("PORT",S,5,-.03,F):null,R21=S.PORT?MODEL.riskAnalyze("PORT",S,21,-.05,F):null;
  var BT=(S.PORT&&H["1w"]&&H["1m"]&&R21)?MODEL.backtest(S.PORT,H["1w"].r.cal,H["1m"].r.cal,R21.cal,H["1w"].usaSenal||H["1m"].usaSenal):null;
  if(BT)BT.usaDir=H["1w"].usaSenal||H["1m"].usaSenal;
  var D=MODEL.diagnose(res.map(function(x){return {name:SHORT[x.a.sym]||x.a.name,w:+cfg.w[x.a.sym]||0,r:x.r};}));
  var ST=S.PORT?MODEL.shortTerm("PORT",S):null;
  cache={key:key,res:res,F:F,S:S,H:H,D:D,R5:R5,R21:R21,BT:BT,ST:ST};
  return cache;
}
// Precisión frente al promedio y confianza de que la ventaja sea real (bootstrap por bloques)
function skillTxt(c){if(!c)return ["No medible","t-na"];var s=c.skill*100;return c.conf>=MODEL.CONF_MIN?["Supera al promedio","t-good"]:s>0?["Ventaja no confirmada","t-warn"]:["No supera al promedio","t-bad"];}
function precTxt(c,ref){return (c.skill>=0?"+":"")+fmt(c.skill*100,1)+"% frente a usar siempre "+ref+"; confianza de que la ventaja sea real: "+fmt(c.conf*100,0)+"%";}
function mv(x,big){if(x==null||!isFinite(x))return "–";return pct(x*100,big?0:1);}
function hzChart(H){
  var W=760,rowH=36,y0=12,x0=90,x1=W-64,n=HZ.length,Hh=y0+n*rowH+28;var x=function(p){return x0+p*(x1-x0);};
  var s='<svg class="hzc" viewBox="0 0 '+W+' '+Hh+'" role="img" aria-label="Probabilidad de que la cartera suba por plazo">';
  [0,.25,.5,.75,1].forEach(function(t){s+='<line x1="'+x(t)+'" x2="'+x(t)+'" y1="'+(y0-4)+'" y2="'+(y0+n*rowH)+'" stroke="var(--line)"'+(t===.5?' stroke-dasharray="4 3"':'')+'/><text x="'+x(t)+'" y="'+(y0+n*rowH+18)+'" text-anchor="middle" font-size="11" fill="var(--muted)">'+(t*100)+'%</text>';});
  HZ.forEach(function(h,i){var r=H[h.k];var y=y0+i*rowH;s+='<text x="'+(x0-12)+'" y="'+(y+rowH/2+4)+'" text-anchor="end" font-size="13" fill="var(--ink)">'+h.t+'</text>';
    if(!r)return;var col=r.p>=.5?"var(--good)":"var(--bad)";
    s+='<rect x="'+x0+'" y="'+(y+8)+'" width="'+Math.max(2,x(r.p)-x0)+'" height="'+(rowH-16)+'" rx="5" fill="'+col+'" fill-opacity="'+(r.method==="Modelo"?.3:.75)+'"><title>'+h.t+': sube '+fmt(r.p*100,0)+'%</title></rect>';
    if(r.base!=null)s+='<line x1="'+x(r.base)+'" x2="'+x(r.base)+'" y1="'+(y+4)+'" y2="'+(y+rowH-4)+'" stroke="var(--ink)" stroke-width="2"/>';
    s+='<text x="'+(x1+12)+'" y="'+(y+rowH/2+5)+'" font-size="14" font-weight="700" font-family="var(--mono)" fill="var(--ink)">'+fmt(r.p*100,0)+'%</text>';});
  return s+'</svg><div class="legend" style="margin-top:6px"><span style="--c:var(--good)">Historial de días parecidos</span><span style="--c:color-mix(in srgb,var(--good) 35%,transparent)">Modelo de largo plazo</span><span style="--c:var(--ink)">Promedio histórico del plazo</span></div>';
}
function sgn1(v){v=Math.round(v*10)/10;if(v===0)v=0;return (v>0?"+":"")+fmt(v,1)+"%";}
// conMargen: la tarjeta que usa la recomendación (1 mes): "riesgo alto" entra a +10 pts y sale bajo +7.
function riskCard(r,title,conMargen){
  if(!r)return '<div class="card"><div class="eyebrow">'+title+'</div><p class="muted">Se necesita más historial.</p></div>';
  var dl=(r.p-r.base)*100,alto=conMargen?r.alto:dl>=10,sk=skillTxt(r.calib),tone=alto?"t-bad":dl>=4?"t-warn":dl<=-3?"t-good":"t-na",mg=conMargen&&r.margen;
  var vol=["Volatilidad baja","Volatilidad normal","Volatilidad alta"][r.state.vol],vt=["t-good","t-na","t-bad"][r.state.vol],usa=!!(r.calib&&r.calib.conf>=MODEL.CONF_MIN);
  return '<div class="card"><div class="eyebrow">'+title+'</div><div class="row" style="align-items:baseline;gap:12px"><span class="v">'+fmt(r.p*100,0)+'%</span><span class="chip '+tone+'">'+(alto?"Riesgo alto":dl>=4?"Riesgo algo elevado":dl<=-3?"Riesgo bajo":"Riesgo normal")+'</span>'+(mg?'<span class="chip t-warn" title="Entre +7 y +10 pts sobre lo normal se mantiene el estado anterior, para no ir y volver."><span class="dot"></span>En el margen</span>':'')+'</div>'+
    '<div class="meter"><i style="width:'+Math.min(100,r.p*100*2)+'%;background:var(--bad)"></i><b style="left:calc('+Math.min(100,r.base*100*2)+'% - 1px)"></b></div>'+
    '<small class="muted">Lo normal en tu historial: '+fmt(r.base*100,0)+'% ('+(dl>=0?"+":"−")+fmt(Math.abs(dl),mg?1:0)+' pts). Escala hasta 50%.</small>'+
    (mg?'<small style="display:block;margin-top:4px">'+esc(MODEL.margenRiesgo(r))+'</small>':'')+
    (conMargen&&r.alto&&r.desde?'<small class="muted" style="display:block">En riesgo alto desde el '+fechaCorta(r.desde)+'.</small>':'')+
    '<div class="row"><span class="chip '+vt+'"><span class="dot"></span>'+vol+'</span><span class="muted" style="font-size:12.5px">'+fmt(r.state.volAnual*100,0)+'% anualizada en 20 sesiones, más que el '+fmt(r.state.volPct*100,0)+'% de los días de tu historial</span></div>'+
    '<small class="muted">En tu historial ('+r.n.toLocaleString("es-CL")+' días) hubo una caída así en '+r.ev.toLocaleString("es-CL")+' · precisión: <span class="chip '+sk[1]+'">'+sk[0]+'</span>'+(usa?"":" · la recomendación no lo usa hasta que supere al promedio con 90% de confianza")+'</small></div>';
}
/* ---------- tu capital en XTB ---------- */
// Precio de ahora de cada fondo: el ETF de XTB (QQQM y SMH en Nueva York, EIMI desde tu hoja de Google) y su referencia.
function preciosAhora(){var o={};MIS_ETF.forEach(function(e){var x=e.bolsa==="EEUU"?live[e.simbolo]:xtbLive[e.simbolo],r=live[e.ref],h=hist[e.ref];
  o[e.ref]={p:x?x.p:null,ref:r?r.p:h&&h.c.length?h.c[h.c.length-1]:null};});
  if(live.USDCLP)o.USD={p:live.USDCLP.p};   // dólar en pesos (Twelve Data, cada 30 min)
  return o;}
function clp(v){return fmt(Math.round(v),0)+" CLP";}
function capActual(){return CAP?capitalHoy(CAP,preciosAhora()):null;}
var aporteTxt=null;
function renderCapital(){
  var el=$("capital");
  if(CAP_FALTA){el.innerHTML='<p class="muted">Para guardar tu capital, corre una vez el script <code>supabase/sql/03_mi_capital.sql</code> en Supabase (SQL Editor) y recarga el panel.</p>';return;}
  var c=capActual();
  if(!c){el.innerHTML='<p class="muted" style="margin-top:0">Copia lo que muestra la app de XTB y el panel lo seguirá con los precios de cada fondo: cuánto tienes, tus pesos frente al objetivo y dónde poner el próximo aporte.</p><div class="row"><button id="cap-abrir">Copiar desde XTB</button></div>';
    $("cap-abrir").onclick=abrirCapital;return;}
  var d=desvios(c,cfg.w),fc=new Date(c.fecha),cuando=fc.getDate()+"/"+(fc.getMonth()+1)+" a las "+fc.toLocaleTimeString("es-CL",{hour:"2-digit",minute:"2-digit",hour12:false});
  var filas=MIS_ETF.map(function(e){var f=c.fondos[e.ref],o=+cfg.w[e.ref],dv=d[e.ref],t=Math.abs(dv)<1?"t-na":dv<0?"t-warn":"t-na";
    return '<tr><td><strong>'+esc(e.xtb)+'</strong><br><span class="muted">'+esc(e.nombre)+'</span></td><td class="r">'+clp(f.valor)+'</td>'+
      '<td class="r '+(f.ganancia>=0?"up":"dn")+'">'+(f.ganancia>=0?"+":"")+fmt(Math.round(f.ganancia),0)+'<br><small>'+pct(f.gananciaPct,2)+'</small></td>'+
      '<td><div class="row" style="justify-content:space-between;gap:6px"><span style="font-family:var(--mono)">'+fmt(f.peso,1)+'%</span><span class="chip '+t+'">'+(Math.abs(dv)<1?"en objetivo":(dv>0?"+":"−")+fmt(Math.abs(dv),1)+" pts")+'</span></div>'+
      '<div class="cap-bar" title="Objetivo '+fmt(o,0)+'%"><i style="width:'+Math.min(100,f.peso)+'%"></i><b style="left:calc('+Math.min(100,o)+'% - 1px)"></b></div></td></tr>';}).join("");
  if(c.efectivo>=1)filas+='<tr><td><strong>Efectivo</strong><br><span class="muted">sin invertir</span></td><td class="r">'+clp(c.efectivo)+'</td><td></td><td style="font-family:var(--mono)">'+fmt(c.efectivo/c.total*100,1)+'%</td></tr>';
  var monto=aporteTxt!=null?leerMonto(aporteTxt):Math.round(c.efectivo);
  el.innerHTML='<div class="cap-top"><span class="v">'+clp(c.total)+'</span><span class="chip '+(c.ganancia>=0?"t-good":"t-bad")+'">Beneficio '+(c.ganancia>=0?"+":"")+fmt(Math.round(c.ganancia),0)+' ('+pct(c.gananciaPct,2)+')</span>'+
      '<span class="muted" style="font-size:13px">Copiado de XTB el '+cuando+(Math.abs(c.cambio)>=.005?' · desde entonces '+pct(c.cambio,1)+(c.dolar?' con los precios y el dólar de ahora':' con los precios de ahora (el dólar queda como ese día)'):'')+
        (c.dolar?' · dólar $'+fmt(c.dolar.ahora,1)+(Math.abs(c.dolar.ahora/c.dolar.antes-1)>=.0005?' ('+pct((c.dolar.ahora/c.dolar.antes-1)*100,1)+')':''):'')+'</span></div>'+
    '<div class="scroll" style="margin-top:10px"><table class="t" style="min-width:520px"><thead><tr><th>Fondo</th><th class="r">Valor</th><th class="r">Beneficio</th><th>Peso (raya: objetivo)</th></tr></thead><tbody>'+filas+'</tbody></table></div>'+
    '<div class="cap-aporte"><label style="display:flex;gap:8px;align-items:center">Próximo aporte (CLP)<input id="cap-monto" inputmode="decimal" value="'+(monto>0?esc(String(monto)):"")+'"></label><span id="cap-reparto"></span></div>'+
    '<div class="row" style="margin-top:12px"><button class="ghost" id="cap-abrir">Actualizar desde XTB</button></div>';
  $("cap-abrir").onclick=abrirCapital;
  $("cap-monto").oninput=function(){aporteTxt=this.value;repartoTxt(c);};
  repartoTxt(c);
}
// Reparto del próximo aporte para acercarte a tus pesos sin vender.
function repartoTxt(c){
  var m=leerMonto($("cap-monto").value),out=$("cap-reparto");
  if(!(m>0)){out.textContent="Escribe cuánto vas a invertir y te digo cómo repartirlo para acercarte a tus pesos.";out.className="muted";return;}
  var v={};FONDOS.forEach(function(k){v[k]=c.fondos[k].valor;});var a=repartirAporte(v,cfg.w,m);
  out.className="";out.innerHTML="Para acercarte a tus pesos: "+MIS_ETF.filter(function(e){return a[e.ref]>=1;}).map(function(e){return '<span class="chip t-good">'+esc(e.xtb)+" "+clp(a[e.ref])+"</span>";}).join(" ")+
    (MIS_ETF.some(function(e){return a[e.ref]<1;})?' <span class="muted" style="font-size:13px">('+MIS_ETF.filter(function(e){return a[e.ref]<1;}).map(function(e){return e.xtb;}).join(" y ")+" ya está sobre su objetivo)</span>":"");
}
function abrirCapital(){
  var f=$("cap-form"),c=CAP;f.hidden=false;$("cap-status").textContent="";
  $("cap-total").value=c?String(c.total):"";FONDOS.forEach(function(k){var x=c&&c.posiciones[k];$("cap-v-"+k).value=x?String(x.valor):"";$("cap-g-"+k).value=x?String(x.ganancia):"";});
  $("cap-total").focus();f.scrollIntoView({behavior:"smooth",block:"nearest"});
}
$("cap-cancelar").addEventListener("click",function(){$("cap-form").hidden=true;});
$("cap-form").addEventListener("submit",async function(ev){
  ev.preventDefault();var st=$("cap-status");st.style.color="";
  var c={total:leerMonto($("cap-total").value),posiciones:{}};FONDOS.forEach(function(k){c.posiciones[k]={valor:leerMonto($("cap-v-"+k).value),ganancia:leerMonto($("cap-g-"+k).value)};});
  var err=validarCapital(c);if(err.length){st.textContent=err.join(" ").replace(/QQQ/g,"QQQM").replace(/EEM/g,"EIMI");st.style.color="var(--bad)";return;}
  st.textContent="Guardando…";
  try{var fila={total:c.total,posiciones:c.posiciones,precios:preciosAhora()};
    var r=q(await sb.from("capital").insert(fila).select("fecha,total,posiciones,precios"));
    CAP=r[0];CAP.total=+CAP.total;LS.set("capital",CAP);aporteTxt=null;$("cap-form").hidden=true;render();}
  catch(e){st.textContent="No se guardó: "+e.message;st.style.color="var(--bad)";}
});

function renderRisk(C){
  $("risk").innerHTML=riskCard(C.R5,"Caída de 3% o más en 1 semana")+riskCard(C.R21,"Caída de 5% o más en 1 mes",true);
  var cap=capActual();if(cap&&C.R21)$("risk").lastElementChild.insertAdjacentHTML("beforeend",'<small class="muted" style="display:block;margin-top:6px">En tu capital, una caída de 5% son unos '+clp(cap.total*.05)+'.</small>');
  var r=C.R21;if(r){var dl=(r.p-r.base)*100;$("h-rk").textContent=fmt(r.p*100,0)+"%";$("m-rk").style.width=Math.min(100,r.p*200)+"%";$("b-rk").style.left="calc("+Math.min(100,r.base*200)+"% - 1px)";
    $("h-rk-b").textContent="Normal "+fmt(r.base*100,0)+"%"+(r.margen?" · en el margen":"");$("h-rk-b").title=r.margen?MODEL.margenRiesgo(r):"";
    var cb=r.calib;if(cb){$("cal-r").innerHTML=cb.bins.map(function(b){var said=b.sp/b.n,real=b.su/b.n;return '<tr><td>'+(b.hi===1?fmt(b.lo*100,0)+"% o más":fmt(b.lo*100,0)+"% a "+fmt(b.hi*100,0)+"%")+'</td><td class="r">'+b.n.toLocaleString("es-CL")+'</td><td class="r">'+fmt(said*100,0)+'%</td><td class="r">'+fmt(real*100,0)+'%</td><td><div class="calbar" style="width:'+Math.min(100,real*200)+'%;background:var(--bad)"></div></td></tr>';}).join("");
      $("cal-r-note").textContent="Misma prueba fuera de muestra, para el riesgo de caída: "+skillTxt(cb)[0].toLowerCase()+" ("+precTxt(cb,"lo normal")+"). Barras a escala hasta 50%.";}}
}
function btChart(bt){
  var pts=bt.curve;if(pts.length<3)return "";var W=760,H=220,x0=48,x1=W-130,y0=16,yb=H-28;
  var vals=pts.map(function(p){return p.regla;}).concat(pts.map(function(p){return p.caidas;}),pts.map(function(p){return p.venta;}),[0]),mn=Math.min.apply(null,vals),mx=Math.max.apply(null,vals),pad=(mx-mn)*.1||1;mn-=pad;mx+=pad;
  var x=function(i){return x0+i/(pts.length-1)*(x1-x0);},y=function(v){return yb-(v-mn)/(mx-mn)*(yb-y0);};
  var line=function(k,col){return '<polyline fill="none" stroke="'+col+'" stroke-width="2.2" points="'+pts.map(function(p,i){return x(i)+","+y(p[k]);}).join(" ")+'"/>';};
  var s='<svg class="btc" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Ventaja acumulada frente al aporte fijo">';
  [mn,0,mx].filter(function(t,i,a){return i===1||Math.abs(t)>(mx-mn)*.12;}).forEach(function(t){s+='<line x1="'+x0+'" x2="'+x1+'" y1="'+y(t)+'" y2="'+y(t)+'" stroke="var(--line)"/><text x="'+(x0-6)+'" y="'+(y(t)+4)+'" text-anchor="end" font-size="11" fill="var(--muted)">'+fmt(t,1)+'%</text>';});
  s+='<line x1="'+x0+'" x2="'+x1+'" y1="'+y(0)+'" y2="'+y(0)+'" stroke="var(--ink)" stroke-dasharray="4 3"/>';
  s+=line("venta","var(--bad)")+line("caidas","var(--warn)")+line("regla","var(--accent)");
  var L=pts[pts.length-1],labs=[{y:y(L.regla),t:"Regla "+sgn1(L.regla),c:"var(--accent)",w:700},{y:y(L.caidas),t:"Caídas "+sgn1(L.caidas),c:"var(--warn)",w:700},{y:y(L.venta),t:"Vender 50% "+sgn1(L.venta),c:"var(--bad)",w:700},{y:y(0),t:"Aporte fijo",c:"var(--muted)",w:400}].sort(function(a,b){return a.y-b.y;});
  for(var k=1;k<labs.length;k++)if(labs[k].y-labs[k-1].y<15)labs[k].y=labs[k-1].y+15;
  labs.forEach(function(l){s+='<text x="'+(x1+8)+'" y="'+(l.y+4)+'" font-size="12" font-weight="'+l.w+'" fill="'+l.c+'">'+l.t+'</text>';});
  [0,Math.floor(pts.length/2),pts.length-1].forEach(function(i){s+='<text x="'+x(i)+'" y="'+(H-8)+'" text-anchor="middle" font-size="11" fill="var(--muted)">'+pts[i].d.slice(0,4)+'</text>';});
  return s+'</svg><div class="legend"><span style="--c:var(--accent)">Regla del panel</span><span style="--c:var(--warn)">Comprar en caídas</span><span style="--c:var(--bad)">Vender 50% con riesgo alto (recompra al normalizarse)</span><span style="--c:var(--ink)">Aporte fijo (referencia 0%)</span></div>';
}
function renderBT(bt){
  if(!bt){$("bt-cards").innerHTML='<div class="card muted" style="grid-column:1/-1">Se necesita más historial para simular.</div>';return;}
  var R=bt.res,y0=bt.desde.slice(0,4),y1=bt.hasta.slice(0,4);
  $("bt-sub").textContent="Simulación semanal "+y0+"–"+y1+" ("+bt.semanas+" semanas), mismo dinero en las tres";
  function card(t,o,desc,ref){var tone=ref?"t-na":o.vsDca>=.5?"t-good":o.vsDca<=-.5?"t-bad":"t-na";
    return '<div class="card"><div class="eyebrow">'+t+'</div><div class="big '+(ref||Math.abs(o.vsDca)<.5?"":o.vsDca>0?"up":"dn")+'">'+(ref?"Referencia":sgn1(o.vsDca))+'</div>'+
      (ref?'<span class="chip t-na">Base de comparación</span>':'<span class="chip '+tone+'">'+(o.vsDca>=.5?"Mejor que el aporte fijo":o.vsDca<=-.5?"Peor que el aporte fijo":"Igual al aporte fijo")+'</span>')+
      '<p class="muted" style="font-size:13.5px">'+desc+'</p>'+(ref?"":'<small class="muted">'+(Math.abs(o.costoVs)<.05?"Mismo precio promedio de compra que el aporte fijo.":"Precio promedio de compra "+(o.costoVs<0?fmt(-o.costoVs,1)+"% más barato":fmt(o.costoVs,1)+"% más caro")+" que el aporte fijo.")+'</small>')+'</div>';}
  $("bt-cards").innerHTML=card("Aporte fijo",R.dca,"Invierte lo mismo todas las semanas, sin mirar nada.",true)+
    card("Regla del panel",R.regla,bt.usaDir?"Normal o riesgo alto: invierte el aporte. Aporte mínimo: invierte la mitad y guarda el resto. Adelantar: invierte todo lo guardado. Ocurrió "+R.regla.ad+" veces adelantar y "+R.regla.mi+" veces aporte mínimo.":"Hoy ninguna señal de dirección supera al promedio con confianza, así que la regla es invertir el aporte cada semana: queda igual al aporte fijo.")+
    card("Comprar en caídas",R.caidas,"Invierte la mitad cada semana y guarda el resto; cuando la cartera cae 5% o más desde su máximo de 3 meses, invierte todo lo guardado. Ocurrió "+R.caidas.ad+" veces.");
  $("bt-chart").innerHTML='<div class="eyebrow" style="margin-bottom:6px">Ventaja acumulada frente al aporte fijo</div>'+btChart(bt);
  var VS=R.venta,rowS=function(t,o,dca){return '<tr><td>'+t+'</td><td class="r '+(dca?"":Math.abs(o.vsDca)<.5?"":o.vsDca>0?"up":"dn")+'">'+(dca?"Referencia":sgn1(o.vsDca))+'</td><td class="r">−'+fmt(o.peorCaida,1)+'%</td><td class="r">'+(dca?"–":o.ventas)+'</td><td class="r">'+(dca?"–":o.semEf+" de "+bt.semanas)+'</td></tr>';};
  $("bt-sell").innerHTML=rowS("Aporte fijo (no vende nunca)",R.dca,true)+rowS("Vende 50% y recompra a la semana siguiente",VS.a)+rowS("Vende 50% y recompra cuando el riesgo se normaliza",VS.b)+rowS("Vende 50% y no recompra (queda en efectivo)",VS.c);
  var bestS=["a","b","c"].sort(function(x,y){return VS[y].vsDca-VS[x].vsDca;})[0],nm={a:"recomprar a la semana siguiente",b:"recomprar cuando el riesgo se normaliza",c:"no recomprar"};
  $("bt-sell-note").textContent=(VS.a.ventas===0?"En tu historial, el riesgo nunca llegó a 10 puntos sobre lo normal en una revisión semanal, así que esta estrategia no habría vendido nunca: queda igual al aporte fijo.":
    (VS[bestS].vsDca>.5?"La mejor variante fue "+nm[bestS]+": "+fmt(VS[bestS].vsDca,1)+"% sobre el aporte fijo, con una peor caída de "+fmt(VS[bestS].peorCaida,1)+"% frente a "+fmt(R.dca.peorCaida,1)+"%.":
    "Ninguna variante superó al aporte fijo en valor final. Vender sirve si te importa más reducir la peor caída (columna del medio) que terminar con más dinero."))+
    " La peor caída mide cuánto bajó el valor total desde su máximo. No incluye impuestos: en Chile, vender con ganancia puede generar impuesto sobre esa ganancia, algo que el aporte fijo evita.";
  var best=R.regla.vsDca>=R.caidas.vsDca?"regla":"caidas",bv=Math.max(R.regla.vsDca,R.caidas.vsDca);
  $("bt-note").textContent=(bv<.5?"En tu historial, ninguna de las dos estrategias le ganó de forma clara al aporte fijo: invertir lo mismo cada semana es tan bueno como intentar elegir el momento, y más simple.":
    "En tu historial, "+(best==="regla"?"seguir la regla del panel":"comprar en caídas")+" habría dejado tu cartera "+fmt(bv,1)+"% por sobre el aporte fijo.")+
    " Cada semana la simulación usa solo los datos que existían ese día. Usa los ETF de referencia de EE.UU., sin comisiones (XTB cobra 0% bajo 100.000 EUR al mes); el dinero guardado queda como efectivo sin interés.";
}
function chileToday(){return tzNow("America/Santiago").date;}
function render(){
  var N=ny();$("brand-sub").textContent=MIS_ETF.map(function(e){return e.simbolo;}).join(" · ");
  var st=bolsas().map(function(b){return '<span class="chip '+(b.open?"t-good":"t-na")+'"><span class="dot"></span>'+b.n+" "+(b.open?"abierta":"cerrada")+'<span class="hrs"> · '+b.a+"–"+b.c+'</span></span>';}).join("")+
    (MIS_ETF.some(function(e){return e.bolsa==="EEUU";})?"":'<span class="chip '+(N.open?"t-good":"t-na")+'"><span class="dot"></span>EE.UU. '+(N.open?"abierto":"cerrado")+'</span>');
  var lx=Math.max.apply(null,[0].concat(Object.keys(xtbLive).map(function(k){return xtbLive[k].t||0;}),Object.keys(live).map(function(k){return live[k].t||0;})));
  st+='<span class="muted">'+(demo?"Modo ejemplo":lx?"Actualizado "+new Date(lx).toLocaleTimeString("es-CL",{hour:"2-digit",minute:"2-digit",hour12:false}):"Sin precios aún")+' · hora de Chile</span>';
  $("mkt").innerHTML=st;
  var cr=EST.creditos;$("credits").textContent="Créditos de Twelve Data usados hoy por todo el sistema: "+(cr&&cr.dia===N.date?cr.usados:0)+" de 800.";
  renderSalud();ALERTA=alerta();
  var malas=FUENTES.filter(function(f){var x=EST["salud_"+f[0]];return x&&x.n>=3;});
  $("banner").innerHTML=(sinConexion?'<div class="banner" style="margin-top:16px">Sin conexión: muestro lo último que guardó este dispositivo'+(ultimaCarga?" ("+new Date(ultimaCarga).toLocaleString("es-CL",{weekday:"short",hour:"2-digit",minute:"2-digit",hour12:false})+")":"")+'.</div>':"")+
    (lastErr?'<div class="banner err" style="margin-top:16px">'+esc(lastErr)+'</div>':"")+
    (malas.length?'<div class="banner err" style="margin-top:16px">No está llegando: '+malas.map(function(f){return f[1];}).join(", ")+'. Revisa Configuración → Fuentes de datos.</div>':"");
  var up=(EVENTS||[]).filter(function(e){return daysTo(e[0])>=0;}).slice(0,4),evSoon=up.length&&daysTo(up[0][0])<=2;
  $("ev-sect").hidden=EVENTS===null;
  $("events").innerHTML=up.length?up.map(function(e){var dd=daysTo(e[0]);return '<div class="card ev'+(dd<=2?" soon":"")+'"><span class="when">'+(dd===0?"Hoy":dd===1?"Mañana":"En "+dd+" días")+'</span><strong>'+esc(e[1])+'</strong><span class="muted" style="font-size:13px">'+evWhen(e)+'</span></div>';}).join(""):'<div class="card muted" style="grid-column:1/-1">Sin eventos de alto impacto en EE.UU. lo que queda de esta semana.</div>';
  $("ev-note").textContent=evSoon?"Hay un evento importante en 2 días o menos: la volatilidad suele subir y las señales técnicas valen menos hasta que pase.":"";
  var C=compute(),res=C.res,H=C.H,D=C.D;
  renderRegistro(C);
  // diagnóstico explicado
  if(D){
    $("compass").innerHTML=compass(D);
    $("d-label").textContent=D.label;$("d-chip").className="chip "+D.tone;
    $("d-chip").textContent="Fondo "+(D.slow>=.25?"al alza":D.slow<=-.25?"a la baja":"neutro")+" · corto plazo "+(D.fast>=.25?"al alza":D.fast<=-.25?"a la baja":"neutro");
    $("d-sum").textContent=D.summary;
    $("d-reasons").innerHTML=D.reasons.map(function(t){return "<li><span>"+esc(t)+"</span></li>";}).join("");
    var ok=res.filter(function(x){return x.r;});
    $("mx-h").innerHTML='<tr><th>Señal</th>'+ok.map(function(x){return '<th>'+x.a.fund+'<br><span style="text-transform:none;letter-spacing:0">'+x.a.name+'</span></th>';}).join("")+'</tr>';
    var rowsDef=[["grp","Fondo · señales lentas"],[1,"Tendencia de fondo","media de 200 días"],[0,"Tendencia corta","media de 50 días"],["grp","Corto plazo · señales rápidas"],[2,"Impulso","MACD"],[3,"Momento","últimas 4 semanas"],["grp","Contexto"],[4,"RSI","sobrecompra o sobreventa"],[5,"Volatilidad","movimientos diarios"]];
    var html=rowsDef.map(function(rd){if(rd[0]==="grp")return '<tr class="grp"><td colspan="'+(ok.length+1)+'">'+rd[1]+'</td></tr>';
      return '<tr><th>'+rd[1]+'<small>'+rd[2]+'</small></th>'+ok.map(function(x){var cf=cellFor(x.r.sigs[rd[0]]);return '<td><div class="cell"><span class="chip '+cf[1]+'"><span class="dot"></span>'+cf[0]+'</span><span class="num">'+cf[2]+'</span></div></td>';}).join("")+'</tr>';}).join("");
    html+='<tr><th>Lectura del fondo</th>'+ok.map(function(x){var d=MODEL.diagnose([{name:x.a.name,w:1,r:x.r}]);return '<td><span class="chip '+d.tone+'">'+d.label+'</span></td>';}).join("")+'</tr>';
    $("mx-b").innerHTML=html;
  }
  // fondos
  $("assets").innerHTML='<div class="eyebrow">Tus fondos</div>'+res.map(function(x){var a=x.a,r=x.r;if(!r)return '<div class="frow"><div class="fl"><b>'+a.fund+'</b><span>'+a.name+'</span></div><div></div><div class="fr muted">Cargando…</div></div>';
    var e=a.etf,XA=!demo&&e.bolsa!=="EEUU"?xtbLive[e.simbolo]:null,X=XA&&XA.date===chileToday()?XA:null,L=live[e.bolsa==="EEUU"?e.simbolo:a.sym],Lhoy=L&&!demo&&L.date===ny().date,
      sinPrecio=!demo&&e.bolsa==="EEUU"&&!L&&e.simbolo!==a.sym,
      chg=X?X.pc:(e.bolsa!=="EEUU"?(XA?XA.pc:null):(L&&!demo?L.pc:sinPrecio?null:r.chg1)),open=etfOpen(e),
      cuando=X||(e.bolsa==="EEUU"&&Lhoy)?" hoy":(e.bolsa!=="EEUU"&&!XA)?"":" último día";

    var px=XA?fmt(XA.p)+' <small>'+esc(XA.cur||e.mon)+'</small>':e.bolsa!=="EEUU"||sinPrecio?'–':(L&&!demo?fmt(L.p):fmt(r.last))+' <small>USD</small>';
    var src=sinPrecio?"esperando precio…":e.bolsa==="EEUU"?(Lhoy?"NY "+new Date(L.t).toLocaleTimeString("es-CL",{hour:"2-digit",minute:"2-digit",hour12:false})+" · en vivo":"NY · último cierre"):XA?"Londres "+esc((XA.tt||"").slice(11)||"")+" · ≤20 min":demo?"ejemplo":"sin precio de Londres";
    return '<div class="frow"><div class="fl"><b><span class="odot '+(open?"on":"")+'" title="'+(open?"Abierto":"Cerrado")+' · '+toChile(e,e.abre)+'–'+toChile(e,e.cierra)+' (Chile)"></span>'+a.fund+'</b><span>'+a.name+'</span></div>'+mini(r)+
      '<div class="fr"><div class="price">'+px+'</div><div class="num '+(chg==null?"":chg>=0?"up":"dn")+'">'+(chg==null?"–":pct(chg)+cuando)+'</div><small>'+src+'</small></div></div>';}).join("");
  // señales de mercado
  var F=C.F,ft=[["credito","Crédito","Crédito sano","Crédito en estrés","Bonos de empresas riesgosas (HYG) frente a bonos del gobierno (IEF). Si el crédito se estresa, la bolsa suele caer semanas después."],["amplitud","Amplitud","Subida amplia","Subida estrecha","S&P 500 con todas las empresas pesando lo mismo (RSP) frente al normal (SPY). Si solo suben las gigantes, la subida es más frágil."],["chips","Chips frente al Nasdaq","Chips lideran","Chips rezagados","Semiconductores (SMH) frente al Nasdaq 100 (QQQ). Pesa mucho en tu cartera."]];
  $("feat").innerHTML=ft.map(function(f){var x=F[f[0]];if(!x||!x.last)return '<div class="card tile"><div class="eyebrow">'+f[1]+'</div><span class="chip t-na">Sin dato</span><p>'+f[4]+'</p></div>';var ok=x.last.v>x.last.m;
    return '<div class="card tile"><div class="eyebrow">'+f[1]+'</div><span class="chip '+(ok?"t-good":"t-bad")+'"><span class="dot"></span>'+(ok?f[2]:f[3])+'</span><div class="num muted" style="font-size:12.5px">'+(x.last.ch20!=null?pct(x.last.ch20)+" en 20 sesiones":"")+'</div><p>'+f[4]+'</p></div>';}).join("");
  var S=C.S;
  $("macro").innerHTML=[{sym:"IEF",name:"Tasas de interés (IEF)",hi:"Tasas bajan: ayuda a tecnología",lo:"Tasas suben: presiona a tecnología",th:1,inv:false},{sym:"UUP",name:"Dólar (UUP)",hi:"Dólar fuerte: frena a emergentes",lo:"Dólar débil: ayuda a emergentes",th:1.5,inv:true},{sym:"BNO",name:"Petróleo Brent (BNO)",hi:"Petróleo sube: más inflación",lo:"Petróleo baja: menos inflación",th:8,inv:true},{sym:"EWY",name:"Corea / Kospi (EWY)",hi:"Asia acompaña al alza",lo:"Asia a la baja: suele anticipar a los chips",th:0,inv:false}].map(function(m){
    var s=S[m.sym];if(!s||s.c.length<21)return '<div class="card tile"><div class="eyebrow">'+m.name+'</div><span class="chip t-na">Sin dato</span></div>';
    var c=s.c,ch=(c[c.length-1]/c[c.length-21]-1)*100,isHi=ch>m.th,isLo=ch<-m.th;var tone=isHi?(m.inv?"t-bad":"t-good"):isLo?(m.inv?"t-good":"t-bad"):"t-na";var txt=isHi?m.hi:isLo?m.lo:"Estable";
    return '<div class="card tile"><div class="eyebrow">'+m.name+'</div><span class="chip '+tone+'"><span class="dot"></span>'+txt+'</span><div class="num muted" style="font-size:12.5px">'+pct(ch)+' en 20 sesiones</div></div>';}).join("");
  if(!H["1m"]){renderWhen(C,["–","t-na",""],evSoon,up);return;}
  // decisión semanal
  var dec=MODEL.decision(H["1w"],H["1m"],evSoon,C.R21);
  var dC=C.S.PORT.d[C.S.PORT.d.length-1];var dD=new Date(dC+"T12:00:00Z");$("h-cierre").textContent="Con el cierre del "+dD.toLocaleDateString("es-CL",{timeZone:"UTC",weekday:"long"})+" "+dD.getUTCDate()+"/"+(dD.getUTCMonth()+1)+". Cambia a lo más una vez al día, al cierre de Nueva York.";
  $("decide").className="decide "+dec[1];$("h-dec").textContent=dec[0];$("h-sub").textContent=(dec[2].match(/^.*?[.:](\s|$)/)||[dec[2]])[0].trim();$("h-sub").title=dec[2];
  [["1w","h-1w","m-1w","b-1w"],["1m","h-1m","m-1m","b-1m"]].forEach(function(z){var r=H[z[0]];$(z[1]).textContent=fmt(r.p*100,0)+"%";$(z[2]).style.width=(r.p*100)+"%";$(z[3]).style.left="calc("+(r.base*100)+"% - 1px)";
    $(z[1]+"-b").textContent=r.usaSenal?"Normal "+fmt(r.base*100,0)+"% · señal técnica":"Promedio histórico";$(z[1]+"-b").title=r.usaSenal?"":"La señal técnica ("+fmt(r.r.pEstado*100,0)+"%) no supera al promedio con 90% de confianza, así que se muestra el promedio histórico.";});
  renderWhen(C,dec,evSoon,up);renderRisk(C);renderBT(C.BT);
  if(!$("capital").contains(document.activeElement))renderCapital();
  // plazos
  $("hz-chart").innerHTML=hzChart(H);
  $("hz-rows").innerHTML=HZ.map(function(h){var r=H[h.k];if(!r)return '<tr><td>'+h.t+'</td><td colspan="7" class="muted">Sin datos suficientes</td></tr>';var big=!!h.y||h.d>=252,sk=skillTxt(r.cal),m=r.moves;
    return '<tr><td><strong>'+h.t+'</strong></td><td class="r up"><b>'+fmt(r.p*100,0)+'%</b>'+(r.method==="Historial"&&!r.usaSenal?'<br><small class="muted">promedio</small>':'')+'</td><td class="r dn">'+fmt((1-r.p)*100,0)+'%</td><td class="r">'+mv(m.up,big)+'</td><td class="r">'+mv(m.dn,big)+'</td><td class="r">'+mv(m.p10,big)+' a '+mv(m.p90,big)+'</td><td>'+(r.method==="Historial"?(m.fromState?m.n+" días parecidos":"todo el historial ("+m.n+")"):"Retorno "+fmt(+cfg.mu||7.8,1)+"%, volatilidad "+fmt(r.vol*100,0)+"%")+'</td><td><span class="chip '+sk[1]+'">'+sk[0]+'</span></td></tr>';}).join("");
  // calibración
  var cal=H["1m"].cal;
  if(cal){$("cal").innerHTML=cal.bins.map(function(b){var said=b.sp/b.n,real=b.su/b.n;return '<tr><td>'+(b.lo===0?"Menos de 50%":b.hi===1?"70% o más":fmt(b.lo*100,0)+"% a "+fmt(b.hi*100,0)+"%")+'</td><td class="r">'+b.n.toLocaleString("es-CL")+'</td><td class="r">'+fmt(said*100,0)+'%</td><td class="r">'+fmt(real*100,0)+'%</td><td><div class="calbar" style="width:'+(real*100)+'%"></div></td></tr>';}).join("");
    $("cal-sum").textContent=skillTxt(cal)[0];
    $("cal-note").textContent="Prueba fuera de muestra de la señal técnica sobre "+cal.n.toLocaleString("es-CL")+" días de tu cartera: cada día se calculó con los datos que existían en ese momento y se comparó con lo que pasó un mes después. Resultado: "+skillTxt(cal)[0].toLowerCase()+" ("+precTxt(cal,"el promedio")+"). "+(cal.conf>=MODEL.CONF_MIN?"Como pasa de 90%, el panel muestra la señal.":"Como no llega a 90%, el panel muestra el promedio histórico en vez de la señal.")+" Si las columnas \"Promedio dicho\" y \"Subió de verdad\" se parecen, el porcentaje es confiable.";}
  else $("cal").innerHTML='<tr><td colspan="5" class="muted">Se necesita más historial para medir la precisión.</td></tr>';
  // desglose
  var R=H["1m"].r,cur=MODEL.logit(R.pc),rows='<tr><td><strong>Tu cartera</strong></td><td>'+R.n+' días con la misma tendencia, RSI y volatilidad; subió en '+R.up+'. Promedio '+fmt(R.base*100,0)+'%.</td><td class="r">'+fmt(R.pc*100,0)+'%</td></tr>';
  R.parts.forEach(function(p){var before=MODEL.sigm(cur);cur+=p.lift;var d=(MODEL.sigm(cur)-before)*100;
    var lbl=p.f==="mes"?"Mes de "+MES[p.st]:p.f==="credito"?(p.st?"Crédito sano":"Crédito en estrés"):p.f==="amplitud"?(p.st?"Subida amplia":"Subida estrecha"):(p.st?"Chips lideran":"Chips rezagados");
    rows+='<tr><td class="muted">· '+FNAME[p.f]+'</td><td class="muted">'+lbl+' ('+p.n.toLocaleString("es-CL")+' días en el historial)</td><td class="r muted">'+(d>=0?"+":"−")+fmt(Math.abs(d),1)+' pts</td></tr>';});
  $("contrib").innerHTML=rows+'<tr><td><strong>Señal técnica</strong></td><td>Probabilidad de subir en 1 mes según estos componentes</td><td class="r"><strong>'+fmt(R.pEstado*100,0)+'%</strong></td></tr>'+
    '<tr><td><strong>Lo que muestra el panel</strong></td><td>'+(R.usaSenal?"La señal técnica: supera al promedio con "+fmt(R.calib.conf*100,0)+"% de confianza.":"El promedio histórico: la señal técnica no supera al promedio con 90% de confianza ("+(R.calib?fmt(R.calib.conf*100,0)+"%":"sin datos")+").")+'</td><td class="r"><strong>'+fmt(R.p*100,0)+'%</strong></td></tr>';
}

/* ---------- fuentes de datos (Supabase) ---------- */
var FUENTES=[["twelve","Twelve Data (EE.UU.)"],["londres","EIMI en Londres (hoja de Google)"],["calendario","Calendario (Forex Factory)"],["fed","Reserva Federal"],["bls","BLS (inflación y empleo)"]];
function cuando(iso){return iso?new Date(iso).toLocaleString("es-CL",{weekday:"short",hour:"2-digit",minute:"2-digit",hour12:false}):"";}
function renderSalud(){
  $("salud").innerHTML=FUENTES.map(function(f){var x=EST["salud_"+f[0]];
    if(!x)return '<span class="chip t-na"><span class="dot"></span>'+f[1]+': sin datos aún</span>';
    var mal=x.n>=3;
    return '<span class="chip '+(mal?"t-bad":x.n?"t-warn":"t-good")+'" title="'+esc(x.msg||"")+'"><span class="dot"></span>'+f[1]+': '+
      (mal?"falla desde "+cuando(x.err):x.n?"falló "+x.n+(x.n>1?" veces":" vez"):"ok "+cuando(x.ok))+'</span>';}).join("");
  $("cfg-src").textContent=ultimaCarga?"datos leídos el "+cuando(ultimaCarga):"";
}

/* ---------- registro semanal ---------- */
var HECHO=[["","—"],["normal","Aporte normal"],["adelante","Adelanté el tramo"],["minimo","Aporte mínimo"],["nada","No aporté"]];
var TONO={"Buena semana para adelantar":"t-good","Aporte normal":"t-na","Semana débil: aporte mínimo":"t-bad","Riesgo alto: mantén tu aporte":"t-warn","Riesgo alto: aporte mínimo":"t-bad"};
function fechaCorta(d){return new Date(d+"T12:00:00Z").toLocaleDateString("es-CL",{timeZone:"UTC",day:"numeric",month:"short",year:"numeric"});}
// Cambio de la cartera n días hábiles después de la fecha (null si todavía no pasan)
function despues(P,fecha,n){if(!P||!fecha)return null;var i=-1;for(var k=P.d.length-1;k>=0;k--)if(P.d[k]<=fecha){i=k;break;}if(i<0||i+n>=P.d.length)return null;return (P.c[i+n]/P.c[i]-1)*100;}
function renderRegistro(C){
  var P=C&&C.S&&C.S.PORT;
  if(document.activeElement&&$("reg-filas").contains(document.activeElement))return;   // no interrumpir mientras escribes
  if(!REG.length){$("reg-filas").innerHTML='<tr><td colspan="7" class="muted">Todavía no hay semanas registradas. La primera se anota el lunes a las '+esc(AJ?AJ.hora_decision:"07:00")+'.</td></tr>';$("reg-resumen").textContent="";return;}
  $("reg-filas").innerHTML=REG.map(function(r){
    var w1=despues(P,r.fecha_valor,5),m1=despues(P,r.fecha_valor,21),tono=r.tono||TONO[r.decision]||"t-na";
    var celda=function(v){return '<td class="r '+(v==null?"":v>=0?"up":"dn")+'">'+(v==null?'<span class="muted">en curso</span>':pct(v))+'</td>';};
    return '<tr data-semana="'+esc(r.semana)+'"><td><strong>'+esc(r.semana.replace("-S"," · sem. "))+'</strong><br><span class="muted" style="font-size:12.5px">'+fechaCorta(r.fecha)+'</span></td>'+
      '<td><span class="chip '+tono+'">'+esc(r.decision)+'</span></td>'+
      '<td><select class="hecho" aria-label="Qué hiciste">'+HECHO.map(function(h){return '<option value="'+h[0]+'"'+((r.hecho||"")===h[0]?" selected":"")+'>'+h[1]+'</option>';}).join("")+'</select></td>'+
      '<td class="r"><input class="monto" type="number" min="0" step="any" inputmode="decimal" value="'+(r.monto!=null?esc(r.monto):"")+'" aria-label="Monto"></td>'+
      '<td><input class="nota" type="text" maxlength="500" value="'+esc(r.nota||"")+'" aria-label="Nota"> <span class="guardado"></span></td>'+celda(w1)+celda(m1)+'</tr>';}).join("");
  var ad=[],otro=[];REG.forEach(function(r){var w1=despues(P,r.fecha_valor,5);if(w1==null)return;(r.decision==="Buena semana para adelantar"?ad:otro).push(w1);});
  var prom=function(a){return a.reduce(function(s,x){return s+x;},0)/a.length;},n=ad.length+otro.length;
  $("reg-resumen").textContent=!n?"Aún no pasa una semana completa desde la primera alerta registrada.":
    (ad.length&&otro.length?"En las "+ad.length+" semanas de \"adelantar\", la cartera se movió en promedio "+pct(prom(ad))+" la semana siguiente; en las otras "+otro.length+", "+pct(prom(otro))+".":
     n+" semana"+(n>1?"s":"")+" con resultado, "+(ad.length?"todas de \"adelantar\"":"ninguna de \"adelantar\"")+": todavía no hay con qué comparar.")+
    (n<26?" Con menos de 6 meses de registro, la diferencia puede ser solo azar.":"");
}
$("reg-filas").addEventListener("change",async function(ev){
  var tr=ev.target.closest("tr[data-semana]");if(!tr)return;
  var s=tr.dataset.semana,ok=tr.querySelector(".guardado"),mt=tr.querySelector(".monto").value.trim();
  var cambio={hecho:tr.querySelector(".hecho").value||null,monto:mt===""?null:+mt,nota:tr.querySelector(".nota").value.trim()||null};
  if(cambio.monto!=null&&!(cambio.monto>=0)){ok.textContent="monto inválido";ok.style.color="var(--bad)";return;}
  ok.textContent="guardando…";ok.style.color="";
  try{var filas=q(await sb.from("decisiones").update(cambio).eq("semana",s).select("semana"));
    if(!filas.length)throw new Error("tu cuenta no puede modificar el registro");
    var r=REG.find(function(x){return x.semana===s;});if(r)Object.assign(r,cambio);LS.set("registro",REG);ok.textContent="guardado ✓";}
  catch(e){ok.textContent="no se guardó: "+e.message;ok.style.color="var(--bad)";}
});

/* ---------- configuración (tabla "ajustes" de Supabase) ---------- */
function llenarAjustes(){
  if(!AJ||$("config").contains(document.activeElement))return;
  $("w-QQQ").value=AJ.pesos.QQQ;$("w-EEM").value=AJ.pesos.EEM;$("w-SMH").value=AJ.pesos.SMH;$("mu").value=+AJ.retorno_esperado;
  $("hora-decision").value=AJ.hora_decision;$("hora-eventos").value=AJ.hora_eventos;$("caida-cartera").value=+AJ.caida_cartera;$("caida-smh").value=+AJ.caida_smh;$("resumen").checked=!!AJ.resumen_diario;
}
function estadoCfg(t,mal){$("cfg-status").textContent=t;$("cfg-status").style.color=mal?"var(--bad)":"";}
$("save").addEventListener("click",async function(){
  var a={pesos:{QQQ:+$("w-QQQ").value,EEM:+$("w-EEM").value,SMH:+$("w-SMH").value},retorno_esperado:+$("mu").value,hora_decision:$("hora-decision").value,hora_eventos:$("hora-eventos").value,
    caida_cartera:+$("caida-cartera").value,caida_smh:+$("caida-smh").value,resumen_diario:$("resumen").checked};
  var err=validarAjustes(a);if(err.length){estadoCfg(err.join(" "),true);return;}
  estadoCfg("Guardando…");
  try{var filas=q(await sb.from("ajustes").update(a).eq("id",1).select("*"));if(!filas.length)throw new Error("tu cuenta no puede cambiar los ajustes");
    AJ=filas[0];LS.set("ajustes",AJ);cfg={mu:a.retorno_esperado,w:a.pesos};LS.set("cfg",cfg);cache.key="";render();
    estadoCfg("Guardado. Las alertas lo usan desde la próxima revisión (máximo 15 minutos).");}
  catch(e){estadoCfg("No se guardó: "+e.message,true);}
});
$("clear").addEventListener("click",function(){hist={};LS.set("hist3",{});cache.key="";estadoCfg("Descargando historial de nuevo…");refresh();});
$("salir").addEventListener("click",async function(){clearInterval(timer);await sb.auth.signOut();mostrarLogin();});

/* ---------- instalar como app ---------- */
var avisoInstalar=null;
window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();avisoInstalar=e;actualizarInstalar();});
window.addEventListener("appinstalled",function(){avisoInstalar=null;LS.set("instalar_cerrado",true);actualizarInstalar();});
function enModoApp(){return matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;}
function sistema(){var ua=navigator.userAgent||"";if(/iphone|ipad|ipod/i.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1))return "ios";if(/android/i.test(ua))return "android";return "otro";}
function actualizarInstalar(){
  var s=sistema(),ver=!LS.get("instalar_cerrado",false)&&!enModoApp()&&(!!avisoInstalar||s!=="otro");
  $("instalar").hidden=!ver;$("btn-instalar").hidden=!avisoInstalar;$("btn-pasos").hidden=!!avisoInstalar;
}
$("btn-instalar").addEventListener("click",async function(){
  if(!avisoInstalar)return;var e=avisoInstalar;avisoInstalar=null;e.prompt();
  var r=await e.userChoice;if(r.outcome==="accepted")LS.set("instalar_cerrado",true);actualizarInstalar();
});
$("btn-ahora-no").addEventListener("click",function(){LS.set("instalar_cerrado",true);actualizarInstalar();});
$("btn-pasos").addEventListener("click",function(){
  var pasos=sistema()==="ios"?[
    "Abre este link en Safari. Si lo abriste desde WhatsApp u otra app, toca «Abrir en Safari».",
    "Toca el botón Compartir (el cuadrado con una flecha hacia arriba). En iOS 26 está en el menú ··· junto a la dirección.",
    "Elige «Agregar a inicio» y toca «Agregar».",
    "Abre Mi cartera desde su ícono y entra con tu correo: la app instalada guarda su sesión aparte de Safari."]:[
    "Abre este link en Chrome. Si lo abriste desde WhatsApp u otra app, toca ⋮ y elige «Abrir en Chrome».",
    "Toca el menú ⋮, arriba a la derecha.",
    "Elige «Instalar app» o «Agregar a la pantalla principal»."];
  $("pasos-lista").innerHTML=pasos.map(function(p){return "<li>"+esc(p)+"</li>";}).join("");$("pasos").showModal();
});
$("pasos-ok").addEventListener("click",function(){$("pasos").close();});

/* ---------- ciclo: lee Supabase cada 5 minutos ---------- */
var lastRun=0;
function esDeRed(e){return !navigator.onLine||/fetch|network|load failed|conexi/i.test(String(e&&e.message||e));}
async function refresh(){
  if(busy)return;busy=true;lastRun=Date.now();
  try{
    await cargarDatos();sinConexion=false;lastErr="";
    if(!AJ)lastErr="Tu cuenta no tiene acceso a los datos. Revisa que tu correo esté en la tabla autorizados (README, paso 3).";
    llenarAjustes();
  }catch(e){if(esDeRed(e)){sinConexion=true;lastErr="";}else lastErr="No se pudieron leer los datos: "+e.message;}
  finally{busy=false;render();}
}
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible"&&!$("app").hidden&&Date.now()-lastRun>60000)refresh();});
window.addEventListener("online",function(){if(!$("app").hidden)refresh();});
function start(){clearInterval(timer);refresh();timer=setInterval(refresh,5*60*1000);}

/* ---------- inicio de sesión ---------- */
function mostrarLogin(msg){
  $("app").hidden=true;$("login").hidden=false;
  $("login-error").hidden=!msg;$("login-error").textContent=msg||"";
}
function mostrarApp(){
  $("login").hidden=true;$("app").hidden=false;
  llenarAjustes();actualizarInstalar();
  try{render();}catch(e){}       // lo guardado en este dispositivo, mientras llegan los datos
  start();
}
$("form-login").addEventListener("submit",async function(ev){
  ev.preventDefault();$("entrar").disabled=true;$("login-error").hidden=true;
  var r=await sb.auth.signInWithPassword({email:$("correo").value.trim(),password:$("clave").value});
  $("entrar").disabled=false;
  if(r.error){mostrarLogin(/invalid login/i.test(r.error.message)?"Correo o contraseña incorrectos.":esDeRed(r.error)?"Sin conexión. Revisa tu internet e intenta de nuevo.":r.error.message);return;}
  $("clave").value="";mostrarApp();
});

EVENTS=LS.get("events",null);
if("serviceWorker" in navigator)window.addEventListener("load",function(){navigator.serviceWorker.register("sw.js").catch(function(){});});
if(!configurado){
  mostrarLogin("Falta configurar el panel: completa web/config.js con la Project URL y la Publishable key de tu proyecto de Supabase (README, paso 6).");
  $("form-login").querySelectorAll("input,button").forEach(function(x){x.disabled=true;});
}else{
  sb.auth.onAuthStateChange(function(ev){if(ev==="SIGNED_OUT")mostrarLogin();});
  sb.auth.getSession().then(function(r){if(r.data&&r.data.session)mostrarApp();else mostrarLogin();},function(){mostrarLogin();});
}
