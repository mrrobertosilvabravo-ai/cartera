/* =====================================================================
 * Modelo de probabilidad de la cartera.
 * Lo comparten el panel (navegador), las funciones de Supabase (Deno) y las
 * pruebas (Node), así que los tres dan la misma respuesta con los mismos datos.
 *
 * Versión 2026-12-10. Cambios respecto del modelo de Apps Script (2026-10-30f),
 * decididos con el laboratorio (laboratorio/RESULTADOS.md):
 *   - analyze: los estados del pasado usan la mediana de volatilidad conocida
 *     hasta ese día (antes, la de toda la historia: miraba el futuro).
 *   - analyze: la probabilidad mostrada es el promedio histórico, salvo que la
 *     señal técnica supere al promedio con 90 % de confianza (compuerta).
 *   - riskAnalyze: probabilidad de caída según el nivel de volatilidad de las
 *     últimas 20 sesiones (modelo logístico), en vez de estados con crédito.
 *   - calibration: agrega "conf", la probabilidad de que la precisión sea
 *     mayor que cero (bootstrap por bloques de 63 días).
 *   - decision y backtest: con riesgo alto se mantiene el aporte.
 *   - riskAnalyze: "riesgo alto" con margen: entra a +10 pts sobre lo normal y
 *     sale bajo +7 (entre ambos se mantiene el estado anterior y se avisa).
 *   - intraday: un estado de las velas de 5 min debe durar 3 velas (15 min)
 *     antes de reemplazar al anterior.
 * Lo que no cambió (indicadores, diagnóstico, intradía, largo plazo) da los
 * mismos resultados que antes: lo comprueba pruebas/modelo.test.mjs.
 * ===================================================================== */
export const MODEL = (function(){
  var K_CORE = 50, K_FEAT = 150, K_MONTH = 600, DAMP = 0.5;
  // Confianza mínima para que una señal entre a la decisión, y bootstrap que la mide.
  var CONF_MIN = 0.9, BLOQUE = 63, REMUESTREOS = 400;
  // Riesgo alto con margen: entra a +10 pts sobre lo normal y sale solo bajo +7.
  var RIESGO_ENTRA = 0.10, RIESGO_SALE = 0.07;
  function sma(c,n){var o=new Array(c.length).fill(null),s=0;for(var i=0;i<c.length;i++){s+=c[i];if(i>=n)s-=c[i-n];if(i>=n-1)o[i]=s/n;}return o;}
  function ema(c,n){var o=new Array(c.length).fill(null),k=2/(n+1),e=c[0];for(var i=0;i<c.length;i++){e=i?c[i]*k+e*(1-k):c[i];o[i]=e;}return o;}
  function rsi(c,n){n=n||14;var o=new Array(c.length).fill(null),g=0,l=0;for(var i=1;i<c.length;i++){var d=c[i]-c[i-1],up=Math.max(d,0),dn=Math.max(-d,0);if(i<=n){g+=up;l+=dn;if(i===n){g/=n;l/=n;o[i]=l===0?100:100-100/(1+g/l);}}else{g=(g*(n-1)+up)/n;l=(l*(n-1)+dn)/n;o[i]=l===0?100:100-100/(1+g/l);}}return o;}
  function vol20(c){var o=new Array(c.length).fill(null);for(var i=20;i<c.length;i++){var s=0,s2=0;for(var j=i-19;j<=i;j++){var r=Math.log(c[j]/c[j-1]);s+=r;s2+=r*r;}var m=s/20;o[i]=Math.sqrt(Math.max(s2/20-m*m,0))*Math.sqrt(252);}return o;}
  function median(a){var b=a.filter(function(x){return x!=null;}).sort(function(x,y){return x-y;});return b.length?b[Math.floor(b.length/2)]:null;}
  // Mediana de lo conocido hasta cada día (sin mirar el futuro). En el último día es igual a median().
  function medianaExpansiva(v){var o=new Array(v.length).fill(null),w=[];for(var i=0;i<v.length;i++){var x=v[i];if(x!=null){var lo=0,hi=w.length;while(lo<hi){var m=(lo+hi)>>1;if(w[m]<x)lo=m+1;else hi=m;}w.splice(lo,0,x);}o[i]=w.length?w[Math.floor(w.length/2)]:null;}return o;}
  function logit(p){p=Math.min(.999,Math.max(.001,p));return Math.log(p/(1-p));}
  function sigm(x){return 1/(1+Math.exp(-x));}
  function mapOf(s){var m={};for(var i=0;i<s.d.length;i++)m[s.d[i]]=s.c[i];return m;}
  // ratio A/B vs su media 50 -> mapa fecha -> 1 (sobre) / 0 (bajo)
  function ratioState(sa,sb){
    if(!sa||!sb)return null;var mb=mapOf(sb),d=[],c=[];
    for(var i=0;i<sa.d.length;i++){var b=mb[sa.d[i]];if(b){d.push(sa.d[i]);c.push(sa.c[i]/b);}}
    if(c.length<60)return null;var m=sma(c,50),out={},last=null;
    for(var j=0;j<c.length;j++)if(m[j]!=null){out[d[j]]=c[j]>m[j]?1:0;last={v:c[j],m:m[j],ch20:j>=20?(c[j]/c[j-20]-1)*100:null};}
    return {map:out,last:last};
  }
  function features(S){
    return {
      credito: ratioState(S.HYG,S.IEF),   // 1 = crédito sano
      amplitud: ratioState(S.RSP,S.SPY),  // 1 = subida amplia
      chips: ratioState(S.SMH,S.QQQ)      // 1 = chips lideran
    };
  }
  var FEAT_LIST=["credito","amplitud","chips"];
  // Análisis de un activo: probabilidad actual + calibración fuera de muestra
  function analyze(sym,S,hz,F){
    var s=S[sym];if(!s||s.c.length<260)return null;
    var c=s.c,d=s.d,N=c.length;
    var m50=sma(c,50),m200=sma(c,200),r=rsi(c),v=vol20(c),e12=ema(c,12),e26=ema(c,26);
    var macd=c.map(function(_,i){return e12[i]-e26[i];}),sg=ema(macd,9),vme=medianaExpansiva(v),vmed=vme[N-1];
    function core(i){return (c[i]>m50[i]?1:0)+""+(c[i]>m200[i]?1:0)+(r[i]<35?0:r[i]>65?2:1)+(v[i]>vme[i]?1:0);}
    function fstate(f,i){var x=F[f];if(!x)return null;var st=x.map[d[i]];return st==null?null:st;}
    function month(i){return +d[i].slice(5,7);}
    // contadores incrementales
    var cc={},fc={credito:{},amplitud:{},chips:{},mes:{}},bn=0,bu=0,cr={},allR=[];
    function add(j){var up=c[j+hz]>c[j]?1:0;bn++;bu+=up;var fr=c[j+hz]/c[j]-1;allR.push(fr);
      var k=core(j);(cc[k]=cc[k]||[0,0]);cc[k][0]++;cc[k][1]+=up;(cr[k]=cr[k]||[]).push(fr);
      FEAT_LIST.forEach(function(f){var st=fstate(f,j);if(st==null)return;var t=fc[f][st]=fc[f][st]||[0,0];t[0]++;t[1]+=up;});
      var mo=month(j),tm=fc.mes[mo]=fc.mes[mo]||[0,0];tm[0]++;tm[1]+=up;}
    function predict(i){
      var base=bn?bu/bn:.58,k=core(i),t=cc[k]||[0,0];
      var pc=(t[1]+K_CORE*base)/(t[0]+K_CORE),lo=logit(pc),parts=[];
      FEAT_LIST.forEach(function(f){var st=fstate(f,i);if(st==null)return;var x=fc[f][st]||[0,0];var pf=(x[1]+K_FEAT*base)/(x[0]+K_FEAT);var l=DAMP*(logit(pf)-logit(base));lo+=l;parts.push({f:f,st:st,n:x[0],pf:pf,lift:l});});
      var mo=month(i),xm=fc.mes[mo]||[0,0],pm=(xm[1]+K_MONTH*base)/(xm[0]+K_MONTH),lm=DAMP*(logit(pm)-logit(base));lo+=lm;parts.push({f:"mes",st:mo,n:xm[0],pf:pm,lift:lm});
      return {p:Math.min(.95,Math.max(.05,sigm(lo))),pc:pc,base:base,n:t[0],up:t[1],parts:parts};
    }
    // calibración: recorre el tiempo usando solo datos ya conocidos
    var cal=[];
    for(var i=200;i<N;i++){
      var j=i-hz;if(j>=200)add(j);
      if(bn>=500&&i+hz<N)cal.push([predict(i).p,c[i+hz]>c[i]?1:0,bn?bu/bn:.58,i]);
    }
    // al final, add() incluyó todo j<=N-1-hz: es el modelo con toda la historia
    var i0=N-1,now=predict(i0);
    // Compuerta: la señal técnica solo reemplaza al promedio si lo supera con confianza.
    var calib=calibration([cal]),usa=!!(calib&&calib.conf>=CONF_MIN);
    var mom20=(c[i0]/c[i0-20]-1)*100,h=macd[i0]-sg[i0];
    var sigs=[
      {k:"m50",t:"Tendencia corta (media 50)",s:c[i0]>m50[i0]?1:-1,v:m50[i0]},
      {k:"m200",t:"Tendencia larga (media 200)",s:c[i0]>m200[i0]?1:-1,v:m200[i0]},
      {k:"macd",t:"Impulso (MACD)",s:h>0?1:-1,v:h},
      {k:"mom",t:"Momento 20 sesiones",s:mom20>2?1:mom20<-2?-1:0,v:mom20},
      {k:"rsi",t:"RSI 14",s:r[i0]<30?1:r[i0]>70?-1:0,v:r[i0]},
      {k:"vol",t:"Volatilidad 20 sesiones",s:v[i0]>vmed*1.3?-1:v[i0]<vmed?1:0,v:v[i0]}
    ];
    var L=(cr[core(i0)]||[]).length>=60?cr[core(i0)]:allR,moves=moveStats(L);moves.fromState=L!==allR;
    return {sym:sym,d:d,c:c,m50:m50,m200:m200,last:c[i0],prev:c[i0-1],chg1:(c[i0]/c[i0-1]-1)*100,moves:moves,
      p:usa?now.p:now.base,pEstado:now.p,usaSenal:usa,calib:calib,pc:now.pc,base:now.base,n:now.n,up:now.up,parts:now.parts,sigs:sigs,
      slow:sigs[0].s+sigs[1].s,fast:sigs[2].s+sigs[3].s,above50:c[i0]>m50[i0],above200:c[i0]>m200[i0],cal:cal};
  }
  function q(sorted,p){if(!sorted.length)return null;var x=(sorted.length-1)*p,lo=Math.floor(x),hi=Math.ceil(x);return sorted[lo]+(sorted[hi]-sorted[lo])*(x-lo);}
  function moveStats(R){var s=R.slice().sort(function(a,b){return a-b;});var pos=s.filter(function(x){return x>0;}),neg=s.filter(function(x){return x<=0;});
    return {n:s.length,p10:q(s,.1),p50:q(s,.5),p90:q(s,.9),up:pos.length?q(pos,.5):null,dn:neg.length?q(neg,.5):null};}
  // Serie de la cartera: rebalanceo diario con los pesos dados, en fechas comunes
  function portfolioSeries(S,w){
    var syms=Object.keys(w).filter(function(s){return S[s]&&(+w[s]||0)>0;});if(!syms.length)return null;
    var maps=syms.map(function(s){return mapOf(S[s]);}),W=syms.reduce(function(a,s){return a+(+w[s]);},0);
    var base=S[syms[0]],d=[],c=[],prev=null,v=100;
    for(var i=0;i<base.d.length;i++){var dt=base.d[i],row=maps.map(function(m){return m[dt];});if(row.some(function(x){return !x;}))continue;
      if(prev){var r=0;for(var k=0;k<syms.length;k++)r+=(+w[syms[k]]/W)*(row[k]/prev[k]-1);v*=1+r;}
      d.push(dt);c.push(v);prev=row;}
    return d.length>300?{d:d,c:c}:null;
  }
  // Largo plazo: modelo lognormal con retorno esperado mu (anual) y volatilidad de la propia serie
  function longTerm(s,years,mu){
    var c=s.c,lr=[];for(var i=1;i<c.length;i++)lr.push(Math.log(c[i]/c[i-1]));
    var m=lr.reduce(function(a,b){return a+b;},0)/lr.length,sd=Math.sqrt(lr.reduce(function(a,b){return a+(b-m)*(b-m);},0)/lr.length)*Math.sqrt(252);
    var drift=(Math.log(1+mu)-sd*sd/2)*years,spread=sd*Math.sqrt(years);
    var z=drift/spread,P=0.5*(1+erf(z/Math.SQRT2));
    // simulación para medianas condicionales
    var seed=12345,rnd=function(){seed=(seed*16807)%2147483647;return seed/2147483647;},R=[];
    for(var k=0;k<20000;k++){var u=rnd(),u2=rnd();var g=Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*u2);R.push(Math.exp(drift+spread*g)-1);}
    var st=moveStats(R);st.fromState=false;return {p:P,moves:st,vol:sd};
  }
  function erf(x){var t=1/(1+.3275911*Math.abs(x)),y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-x*x);return x>=0?y:-y;}
  // Calendario económico semanal (Forex Factory): solo eventos de alto impacto de EE.UU.
  var CAL_URL="https://nfs.faireconomy.media/ff_calendar_thisweek.json";
  function calName(t){
    var T=String(t||"");
    if(/FOMC Statement|Federal Funds Rate/i.test(T))return "Decisión de tasas de la Fed";
    if(/FOMC Press Conference/i.test(T))return "Conferencia de prensa de la Fed";
    if(/FOMC Meeting Minutes/i.test(T))return "Actas de la Fed";
    if(/Fed Chair|Powell|Warsh/i.test(T))return "Discurso del presidente de la Fed";
    if(/Core PCE|PCE Price/i.test(T))return "Inflación PCE";
    if(/CPI/i.test(T))return "Inflación IPC";
    if(/PPI/i.test(T))return "Precios al productor (IPP)";
    if(/Non-Farm|Unemployment Rate|Average Hourly/i.test(T))return "Informe de empleo";
    if(/GDP/i.test(T))return "PIB";
    if(/Retail Sales/i.test(T))return "Ventas minoristas";
    if(/ISM/i.test(T))return "Índice ISM";
    if(/JOLTS/i.test(T))return "Vacantes de empleo (JOLTS)";
    if(/Consumer Sentiment|Consumer Confidence/i.test(T))return "Confianza del consumidor";
    return T;
  }
  function parseCalendar(arr){
    if(!Array.isArray(arr))return null;var seen={},out=[];
    arr.forEach(function(e){if(e.country!=="USD"||e.impact!=="High")return;var d=String(e.date||"").slice(0,10);if(!d)return;var n=calName(e.title),k=d+n,det={t:String(e.title||""),f:String(e.forecast||""),p:String(e.previous||"")};
      if(seen[k]){seen[k][3].push(det);return;}var item=[d,n,String(e.date),[det]];seen[k]=item;out.push(item);});
    out.sort(function(a,b){return a[0]<b[0]?-1:a[0]>b[0]?1:0;});return out;
  }
  // Diagnóstico explicado: combina señales lentas (fondo) y rápidas (corto plazo) de cada fondo, ponderadas por su peso
  function diagnose(items){
    items=items.filter(function(x){return x.r&&x.w>0;});if(!items.length)return null;
    var W=items.reduce(function(s,x){return s+x.w;},0);
    function avg(f){return items.reduce(function(s,x){return s+x.w*f(x.r);},0)/W;}
    var slow=avg(function(r){return (r.sigs[0].s+r.sigs[1].s)/2;}),fast=avg(function(r){return (r.sigs[2].s+r.sigs[3].s)/2;});
    var L,T,S;
    if(slow>=.5&&fast>=.5){L="Tendencia alcista confirmada";T="t-good";S="El fondo y el corto plazo apuntan al alza al mismo tiempo.";}
    else if(slow<=-.5&&fast<=-.5){L="Tendencia bajista";T="t-bad";S="El fondo y el corto plazo apuntan a la baja al mismo tiempo.";}
    else if(slow>=.25&&fast>=.25){L="Alza moderada";T="t-good";S="Predomina el alza, aunque no todos los fondos la confirman.";}
    else if(slow<=-.25&&fast<=-.25){L="Baja moderada";T="t-bad";S="Predomina la baja, aunque no en todos los fondos.";}
    else if(slow>=.25){L="Pausa dentro de un alza";T="t-warn";S="La tendencia de fondo sigue al alza, pero el impulso de corto plazo se frenó. Suele ser una corrección, no un cambio de ciclo.";}
    else if(slow<=-.25&&fast>=.25){L="Rebote en tendencia bajista";T="t-warn";S="El corto plazo sube, pero el fondo sigue débil. Estos rebotes son frágiles hasta que el precio recupere sus medias.";}
    else if(slow<=-.25){L="Debilidad de fondo";T="t-bad";S="La tendencia de fondo apunta a la baja y el corto plazo todavía no muestra recuperación.";}
    else if(fast>=.5){L="Recuperación en curso";T="t-warn";S="El corto plazo mejora con fuerza, pero la tendencia de fondo aún no lo confirma.";}
    else if(fast<=-.5){L="Pérdida de fuerza";T="t-warn";S="El corto plazo se debilita y la tendencia de fondo no da una dirección clara.";}
    else {L="Mercado lateral";T="t-na";S="Las señales se compensan entre sí: unas apuntan al alza y otras a la baja, así que la cartera no tiene una dirección clara.";}
    function names(f){return items.filter(f).map(function(x){return x.name;});}
    function list(a){return a.length<=1?a.join(""):a.slice(0,-1).join(", ")+" y "+a[a.length-1];}
    function line(t,up,dn,upTxt,dnTxt){var p=[];if(up.length)p.push(upTxt+" en "+list(up));if(dn.length)p.push(dnTxt+" en "+list(dn));return t+": "+p.join("; ")+".";}
    var R=[];
    R.push(line("Tendencia de fondo (media de 200 días)",names(function(x){return x.r.sigs[1].s>0;}),names(function(x){return x.r.sigs[1].s<0;}),"al alza","a la baja"));
    R.push(line("Tendencia corta (media de 50 días)",names(function(x){return x.r.sigs[0].s>0;}),names(function(x){return x.r.sigs[0].s<0;}),"al alza","a la baja"));
    R.push(line("Impulso (MACD)",names(function(x){return x.r.sigs[2].s>0;}),names(function(x){return x.r.sigs[2].s<0;}),"acelerando","frenando"));
    var mu=names(function(x){return x.r.sigs[3].s>0;}),md=names(function(x){return x.r.sigs[3].s<0;}),mn=names(function(x){return x.r.sigs[3].s===0;});
    R.push("Últimas 4 semanas: "+[mu.length?"subió más de 2% "+(mu.length>1?"en ":"en ")+list(mu):"",md.length?"cayó más de 2% en "+list(md):"",mn.length?"casi sin cambio en "+list(mn):""].filter(Boolean).join("; ")+".");
    var ob=names(function(x){return x.r.rsi>70;}),os=names(function(x){return x.r.rsi<30;}),hv=names(function(x){return x.r.sigs[5].s<0;});
    if(ob.length)R.push(list(ob)+(ob.length>1?" están":" está")+" sobrecomprado (RSI sobre 70): tras subidas fuertes suele venir una pausa.");
    if(os.length)R.push(list(os)+(os.length>1?" están":" está")+" sobrevendido (RSI bajo 30): suele anticipar un rebote.");
    if(hv.length)R.push(list(hv)+" con volatilidad alta: los movimientos diarios son más bruscos de lo normal.");
    return {label:L,tone:T,summary:S,reasons:R,slow:slow,fast:fast,items:items.map(function(x){return {name:x.name,slow:(x.r.sigs[0].s+x.r.sigs[1].s)/2,fast:(x.r.sigs[2].s+x.r.sigs[3].s)/2,w:x.w};})};
  }
  // Riesgo de caída fuerte: probabilidad de que en algún momento del plazo el precio caiga "thr" o más desde hoy.
  // Modelo logístico con una sola variable, el logaritmo de la volatilidad de 20 sesiones: en el laboratorio
  // fue el más preciso y el más estable (cartera, QQQ y SMH). Se reentrena cada 21 días con lo ya conocido.
  function riskAnalyze(sym,S,hz,thr,F){
    var s=S[sym];if(!s||s.c.length<500)return null;
    var c=s.c,d=s.d,N=c.length,m200=sma(c,200),v=vol20(c),INI=272,MIN=400,CADA=21,LAMBDA=10;
    var out=new Array(N).fill(null);
    for(var j=0;j+hz<N;j++){var mn=Infinity;for(var k=j+1;k<=j+hz;k++)if(c[k]<mn)mn=c[k];out[j]=mn/c[j]-1<=thr?1:0;}
    var xs=[],ys=[],w0=0,w1=0,mu=0,sd=1,hay=false,bn=0,bu=0,cal=[];
    function ajustar(){
      var n=xs.length,a=0,b=0,q;for(q=0;q<n;q++)a+=xs[q];mu=a/n;for(q=0;q<n;q++)b+=(xs[q]-mu)*(xs[q]-mu);sd=Math.sqrt(b/n)||1;
      for(var it=0;it<25;it++){var g0=0,g1=0,h00=0,h01=0,h11=0;
        for(q=0;q<n;q++){var z=(xs[q]-mu)/sd,p=sigm(w0+w1*z),r=p*(1-p),e=p-ys[q];g0+=e;g1+=e*z;h00+=r;h01+=r*z;h11+=r*z*z;}
        g1+=LAMBDA*w1;h11+=LAMBDA;var det=h00*h11-h01*h01;if(!det)break;
        var d0=(h11*g0-h01*g1)/det,d1=(h00*g1-h01*g0)/det;w0-=d0;w1-=d1;
        if(Math.abs(d0)<1e-10&&Math.abs(d1)<1e-10)break;}   // parte del ajuste anterior: converge en 2 o 3 pasos
      hay=true;
    }
    function pred(i){return hay&&v[i]?sigm(w0+w1*(Math.log(v[i])-mu)/sd):(bn?bu/bn:.2);}
    var alto=false,desde=null;
    for(var i=INI;i<N;i++){
      var j2=i-hz;if(j2>=INI&&out[j2]!=null&&v[j2]){bn++;bu+=out[j2];xs.push(Math.log(v[j2]));ys.push(out[j2]);}
      if(bn>=MIN&&(i-INI)%CADA===0)ajustar();
      if(!hay)continue;
      var pi=pred(i),dd=pi-bu/bn;
      if(out[i]!=null)cal.push([pi,out[i],bu/bn,i]);
      // Estado con margen, día a día: así el panel y las alertas llegan al mismo estado sin guardar nada.
      if(dd>=RIESGO_ENTRA){if(!alto)desde=i;alto=true;}else if(dd<RIESGO_SALE){if(alto)desde=i;alto=false;}
    }
    var i0=N-1,vh=v.filter(function(x){return x!=null;}).sort(function(a,b){return a-b;}),bajo=0;
    while(bajo<vh.length&&vh[bajo]<v[i0])bajo++;
    var pct=vh.length?bajo/vh.length:.5;
    var p0=pred(i0),b0=bn?bu/bn:.2;
    return {p:p0,base:b0,n:bn,ev:bu,cal:cal,thr:thr,hz:hz,alto:alto,margen:p0-b0>=RIESGO_SALE&&p0-b0<RIESGO_ENTRA,desde:desde!=null?d[desde]:null,
      state:{vol:pct>=2/3?2:pct<1/3?0:1,volPct:pct,volAnual:v[i0],trend:c[i0]>m200[i0]?1:0},calib:calibration([cal],[0,.1,.2,.3,.4,.5,1])};
  }
  // Regla semanal "en bruto" (sin filtro de precisión): la usa la simulación histórica
  function decideRaw(w,m,rm){
    if(rm&&(rm.alto!=null?rm.alto:rm.p-rm.base>=RIESGO_ENTRA))return "riesgo";
    if(w&&m){var d1=w.p-w.base,d2=m.p-m.base;if(d1>=.05||(d1>=.03&&d2>=.03))return "adelantar";if(d1<=-.05&&d2<=-.03)return "minimo";}
    return "normal";
  }
  // Texto cuando el riesgo está entre +7 y +10 pts sobre lo normal: el estado no cambia hasta salir de ese margen.
  function margenRiesgo(rm){
    if(!rm||!rm.margen)return "";
    var dl=Math.floor((rm.p-rm.base)*1000+1e-9)/10,f=function(x){return x.toFixed(1).replace(".",",");};
    return rm.alto?"En el margen: está "+f(dl)+" pts sobre lo normal; sigue como riesgo alto hasta que baje de "+Math.round(RIESGO_SALE*100)+" pts."
      :"En el margen: está "+f(dl)+" pts sobre lo normal; pasa a riesgo alto si llega a "+Math.round(RIESGO_ENTRA*100)+" pts.";
  }
  // ¿La señal supera al promedio con confianza? (usa la compuerta de analyze o, si no viene, su calibración)
  function confiable(x){return !!x&&(x.usaSenal!=null?x.usaSenal:!!(x.cal&&x.cal.conf>=CONF_MIN));}
  function decision(w,m,evSoon,rm){
    if(!w||!m)return null;
    var useDir=confiable(w)||confiable(m),useRisk=!!(rm&&rm.calib&&rm.calib.conf>=CONF_MIN);
    var code=decideRaw(useDir?w:null,useDir?m:null,useRisk?rm:null),out;
    if(code==="riesgo")out=["Riesgo alto: mantén tu aporte","t-warn","La probabilidad de una caída de "+Math.round(-rm.thr*100)+"% o más este mes es "+Math.round(rm.p*100)+"%, "+Math.round((rm.p-rm.base)*100)+" puntos sobre lo normal. Vienen movimientos bruscos: en tu historial, las semanas así fueron buenas para comprar a 12 meses, y reducir el aporte rindió menos que el aporte fijo. Haz tu aporte habitual y no vendas por la volatilidad."+(rm.margen?" "+margenRiesgo(rm):"")];
    else if(code==="adelantar")out=["Buena semana para adelantar","t-good","Las condiciones actuales han sido históricamente más favorables que el promedio. Si tienes un tramo pendiente, esta semana es buen momento."];
    else if(code==="minimo")out=["Semana débil: aporte mínimo","t-bad","Las condiciones han sido históricamente menos favorables que el promedio. Invierte solo el aporte semanal base y deja el tramo extra para la próxima revisión."];
    else if(!useDir)out=["Aporte normal","t-na","Ninguna señal de dirección supera al promedio con confianza. Sigue tu calendario de aportes sin intentar adivinar la semana."];
    else out=["Aporte normal","t-na","Las señales no se apartan mucho de lo normal. Haz tu aporte semanal habitual."];
    if(evSoon)out[2]+=code==="adelantar"?" Ojo: hay un evento importante en 2 días o menos; si quieres, espera a que pase para el tramo extra.":" Ojo: hay un evento importante en 2 días o menos; puede haber más volatilidad, pero no cambia tu aporte.";
    return out;
  }
  // Simulación: aporte fijo semanal frente a la regla del panel y a "comprar en caídas", con el mismo dinero.
  // usaDir: si la señal de dirección pasa la compuerta (si no, la regla es el aporte fijo).
  function backtest(s,cw,cm,crm,usaDir){
    var mp=function(cal){var o={};(cal||[]).forEach(function(x){o[x[3]]={p:x[0],base:x[2]};});return o;};
    var W=mp(cw),M=mp(cm),RM=mp(crm),c=s.c,d=s.d,N=c.length;
    var idx=Object.keys(W).map(Number).filter(function(i){return M[i]&&RM[i];}).sort(function(a,b){return a-b;});if(idx.length<100)return null;
    var start=idx[0],end=idx[idx.length-1];
    var st={dca:{u:0,inv:0,r:0},regla:{u:0,inv:0,r:0,ad:0,mi:0},caidas:{u:0,inv:0,r:0,ad:0}},weeks=0,curve=[];
    // Vender 50% ante riesgo alto: a) recompra la semana siguiente; b) recompra cuando el riesgo vuelve a lo normal; c) no recompra
    var V={a:{u:0,cash:0,arm:true,pend:false,ventas:0,semEf:0},b:{u:0,cash:0,arm:true,ventas:0,semEf:0},c:{u:0,cash:0,arm:true,ventas:0,semEf:0}};
    var dd={dca:{pk:0,mx:0},a:{pk:0,mx:0},b:{pk:0,mx:0},c:{pk:0,mx:0}};
    function ddUpd(k,v){var o=dd[k];if(v>o.pk)o.pk=v;else if(o.pk>0&&1-v/o.pk>o.mx)o.mx=1-v/o.pk;}
    function buy(o,amt,p){amt=Math.min(amt,o.r);o.r-=amt;o.u+=amt/p;o.inv+=amt;}
    for(var i=start;i<=end;i+=5){
      var p=c[i];weeks++;
      st.dca.r+=1;buy(st.dca,1,p);
      st.regla.r+=1;var code=usaDir&&W[i]&&M[i]?decideRaw(W[i],M[i],null):"normal";   // con riesgo alto se mantiene el aporte
      if(code==="adelantar"){buy(st.regla,st.regla.r,p);st.regla.ad++;}else if(code==="minimo"){buy(st.regla,.5,p);st.regla.mi++;}else buy(st.regla,1,p);
      st.caidas.r+=1;var hi=Math.max.apply(null,c.slice(Math.max(0,i-63),i+1));
      if(p/hi-1<=-.05){buy(st.caidas,st.caidas.r,p);st.caidas.ad++;}else buy(st.caidas,.5,p);
      var rk=RM[i],alto=!!(rk&&rk.p-rk.base>=.10),normal=!!(rk&&rk.p-rk.base<.05);
      ["a","b","c"].forEach(function(k){var o=V[k];o.u+=1/p;
        if(k==="a"&&o.pend&&o.cash>0){o.u+=o.cash/p;o.cash=0;o.pend=false;}
        if(k==="b"&&normal&&o.cash>0){o.u+=o.cash/p;o.cash=0;}
        if(alto&&o.arm){o.cash+=o.u*.5*p;o.u*=.5;o.arm=false;o.ventas++;if(k==="a")o.pend=true;}
        if(normal)o.arm=true;
        if(o.cash>0)o.semEf++;
        ddUpd(k,o.u*p+o.cash);});
      ddUpd("dca",st.dca.u*p+st.dca.r);
      if(weeks%4===0){var vd=st.dca.u*p+st.dca.r;curve.push({d:d[i],regla:((st.regla.u*p+st.regla.r)/vd-1)*100,caidas:((st.caidas.u*p+st.caidas.r)/vd-1)*100,venta:((V.b.u*p+V.b.cash)/vd-1)*100});}
    }
    var pf=c[end];
    function res(o){return {valor:o.u*pf+o.r,costo:o.inv/o.u,sinInvertir:o.r};}
    var R={dca:res(st.dca),regla:res(st.regla),caidas:res(st.caidas)};
    R.regla.vsDca=(R.regla.valor/R.dca.valor-1)*100;R.caidas.vsDca=(R.caidas.valor/R.dca.valor-1)*100;
    R.regla.costoVs=(R.regla.costo/R.dca.costo-1)*100;R.caidas.costoVs=(R.caidas.costo/R.dca.costo-1)*100;
    R.regla.ad=st.regla.ad;R.regla.mi=st.regla.mi;R.caidas.ad=st.caidas.ad;
    var vd0=R.dca.valor;R.venta={};["a","b","c"].forEach(function(k){var o=V[k],val=o.u*pf+o.cash;R.venta[k]={valor:val,vsDca:(val/vd0-1)*100,peorCaida:dd[k].mx*100,ventas:o.ventas,semEf:o.semEf,efectivoFinal:o.cash};});
    R.dca.peorCaida=dd.dca.mx*100;
    return {semanas:weeks,desde:d[start],hasta:d[end],aportado:weeks,res:R,curve:curve};
  }
  function calibration(cals,edges){
    var all=[].concat.apply([],cals);if(all.length<200)return null;
    edges=edges||[0,.5,.55,.6,.65,.7,1];var bins=edges.slice(0,-1).map(function(e,i){return{lo:e,hi:edges[i+1],n:0,sp:0,su:0};});
    var B=0,B0=0;all.forEach(function(x){var p=x[0],o=x[1],b=x[2];B+=(p-o)*(p-o);B0+=(b-o)*(b-o);
      for(var k=0;k<bins.length;k++)if(p>=bins[k].lo&&p<bins[k].hi){bins[k].n++;bins[k].sp+=p;bins[k].su+=o;break;}});
    // acierto direccional cuando el modelo se aparta del promedio
    var conf=all.filter(function(x){return Math.abs(x[0]-x[2])>=.05;});
    return {n:all.length,brier:B/all.length,brier0:B0/all.length,skill:1-B/B0,conf:confianza(all),bins:bins.filter(function(b){return b.n>0;}),confN:conf.length};
  }
  // Probabilidad de que la precisión sea mayor que cero. Los días seguidos comparten futuro, así que se
  // remuestrean bloques de 63 días (bootstrap circular). Semilla fija: el panel y las alertas dan lo mismo.
  function confianza(all){
    var N=all.length;if(N<BLOQUE*3)return 0;
    var a=[0],b=[0];for(var i=0;i<2*N;i++){var x=all[i%N];a.push(a[i]+(x[0]-x[1])*(x[0]-x[1]));b.push(b[i]+(x[2]-x[1])*(x[2]-x[1]));}
    var semilla=12345,rnd=function(){semilla=(semilla*16807)%2147483647;return semilla/2147483647;},nb=Math.ceil(N/BLOQUE),pos=0;
    for(var k=0;k<REMUESTREOS;k++){var B=0,B0=0;for(var q=0;q<nb;q++){var s0=Math.floor(rnd()*N);B+=a[s0+BLOQUE]-a[s0];B0+=b[s0+BLOQUE]-b[s0];}if(B<B0)pos++;}
    return pos/REMUESTREOS;
  }
  function portfolio(res,w){
    var ok=res.filter(function(x){return x.r;});if(!ok.length)return null;
    var W=ok.reduce(function(s,x){return s+(+w[x.a.sym]||0);},0)||1;
    var P=ok.reduce(function(s,x){return s+x.r.p*(+w[x.a.sym]||0);},0)/W;
    var B=ok.reduce(function(s,x){return s+x.r.base*(+w[x.a.sym]||0);},0)/W;
    var chg=ok.reduce(function(s,x){return s+x.r.chg1*(+w[x.a.sym]||0);},0)/W;
    return {P:P,B:B,chg:chg};
  }
  function pattern(slow,fast,ups,flats){
    if(slow===2&&fast===2)return["Tendencia alcista confirmada","t-good","Lentos y rápidos coinciden al alza. Históricamente es el escenario más favorable, aunque tras subidas fuertes suele haber pausas."];
    if(slow===-2&&fast===-2)return["Tendencia bajista","t-bad","Todo apunta a la baja. Aun así, en estos tramos ocurren rebotes fuertes; no conviene apostar a que sigue cayendo sin pausa."];
    if(slow>=1&&fast<=0)return["Pausa dentro de un alza","t-warn","La tendencia de fondo sigue arriba, pero el impulso se frenó. Suele ser una corrección dentro de un alza, no un cambio de ciclo."];
    if(slow<=-1&&fast>=1)return["Rebote en tendencia bajista","t-warn","El corto plazo sube, pero el fondo sigue débil. Estos rebotes son frágiles: la prueba es superar la media de 50 y luego la de 200 días."];
    return["Mercado lateral","t-na","Las señales están repartidas ("+ups+" al alza, "+flats+" neutras). La probabilidad queda cerca del promedio y la dirección suele decidirla el próximo evento."];
  }

  // ¿Cuándo comprar? Compara comprar hoy con esperar 1–4 semanas, en días del pasado con el mismo estado técnico que hoy.
  // Se valida fuera de muestra: en cada fecha solo usa lo que se sabía hasta ese día.
  function timing(sym,S){
    var s=S[sym];if(!s||s.c.length<500)return null;
    var c=s.c,d=s.d,N=c.length,m50=sma(c,50),m200=sma(c,200),r=rsi(c),v=vol20(c),vmed=median(v);
    function core(i){return (c[i]>m50[i]?1:0)+""+(c[i]>m200[i]?1:0)+(r[i]<35?0:r[i]>65?2:1)+(v[i]>vmed?1:0);}
    var W=[1,2,3,4],acc={},all={n:0,s:[0,0,0,0],lo:[0,0,0,0]};
    function A(k){return acc[k]=acc[k]||{n:0,s:[0,0,0,0],lo:[0,0,0,0]};}
    function add(j){var a=A(core(j));[a,all].forEach(function(t){t.n++;W.forEach(function(w,q){var x=c[j+5*w]/c[j]-1;t.s[q]+=x;if(x<0)t.lo[q]++;});});}
    function pick(t){if(!t||t.n<60)return 0;var best=0,bv=-.004;W.forEach(function(w,q){var m=t.s[q]/t.n,pl=t.lo[q]/t.n;if(m<bv&&pl>.55){bv=m;best=w;}});return best;}
    var val={n:0,wait:0,gain:0,g2:0,hit:0};
    for(var i=200;i<N;i++){var j=i-20;if(j>=200)add(j);
      if(all.n>=500&&i+20<N){var w=pick(acc[core(i)]);val.n++;if(w){val.wait++;var g=c[i]/c[i+5*w]-1;val.gain+=g;val.g2+=g*g;if(g>0)val.hit++;}}}
    var k=core(N-1),t=acc[k],own=t&&t.n>=60,T=own?t:all,L=[];
    for(var j2=200;j2+20<N;j2++)if(!own||core(j2)===k)L.push(j2);
    var weeks=W.map(function(w,q){var xs=L.map(function(j){return c[j+5*w]/c[j]-1;}).sort(function(a,b){return a-b;});
      return {w:w,pLower:T.lo[q]/T.n,mean:T.s[q]/T.n*100,med:xs[Math.floor(xs.length/2)]*100};});
    var minB=[0,0,0,0,0];L.forEach(function(j){var mi=0;for(var x=1;x<=20;x++)if(c[j+x]<c[j+mi])mi=x;minB[mi===0?0:Math.ceil(mi/5)]++;});
    return {best:pick(T),n:T.n,fromState:own,weeks:weeks,minWeek:minB.map(function(x){return x/(L.length||1);}),
      val:(function(){if(!val.wait)return {n:val.n,wait:0,avgGain:null,hit:null,sig:false};var mu=val.gain/val.wait,sd=Math.sqrt(Math.max(val.g2/val.wait-mu*mu,0)),ne=Math.max(val.wait/10,1);
        return {n:val.n,wait:val.wait,avgGain:mu*100,hit:val.hit/val.wait,sig:mu>2*sd/Math.sqrt(ne)};})()};
  }

  // Corto plazo: tendencia del precio con EMA 9/21, MACD, RSI 14 y bandas de Bollinger.
  // Si conviene esperar, estima los días a partir de cuánto tardó el precio en el pasado en salir de esa misma situación.
  function shortTerm(sym,S){
    var s=S[sym];if(!s||s.c.length<300)return null;
    var c=s.c,N=c.length,e9=ema(c,9),e21=ema(c,21),m20=sma(c,20),r=rsi(c),e12=ema(c,12),e26=ema(c,26);
    var macd=c.map(function(_,i){return e12[i]-e26[i];}),sg=ema(macd,9),hist=macd.map(function(x,i){return x-sg[i];});
    var sd=c.map(function(_,i){if(i<19)return null;var mu=m20[i],q=0;for(var j=i-19;j<=i;j++)q+=(c[j]-mu)*(c[j]-mu);return Math.sqrt(q/20);});
    function pb(i){return sd[i]?(c[i]-(m20[i]-2*sd[i]))/(4*sd[i]):.5;}
    function over(i){return r[i]>70||pb(i)>1;}
    function down(i){return e9[i]<e21[i]&&hist[i]<=hist[i-1];}
    // mediana de días hasta que se cumple "fin", contando desde cada vez que empezó "cond"
    function dias(cond,fin){var L=[];for(var i=60;i<N-1;i++){if(!cond(i)||cond(i-1))continue;var k=1;while(k<30&&i+k<N&&!fin(i+k))k++;if(i+k<N)L.push(k);}
      L.sort(function(a,b){return a-b;});return L.length>=8?{d:L[Math.floor(L.length/2)],n:L.length}:null;}
    var i=N-1,crossUp=false;for(var k=0;k<3;k++)if(e9[i-k]>e21[i-k]&&e9[i-k-1]<=e21[i-k-1])crossUp=true;
    var ind={tend:e9[i]>e21[i]?1:-1,imp:hist[i]>hist[i-1]?1:-1,rsi:r[i],pb:pb(i),dist:(c[i]/m20[i]-1)*100},st,est=null;
    if(over(i)){st="sobrecompra";est=dias(over,function(j){return c[j]<=m20[j];});}
    else if(down(i)){st="bajista";est=dias(down,function(j){return e9[j]>e21[j]||hist[j]>hist[j-1]&&r[j]>40;});}
    else if(e9[i]<e21[i]){st="girando";}
    else if(crossUp){st="cruce";}
    else if(c[i]<=m20[i]*1.005||r[i]<50){st="retroceso";}
    else st="alza";
    return {st:st,ind:ind,est:est};
  }

  // Intradía (velas de 5 minutos): cuándo comprar dentro del día, en minutos u horas.
  // series: {SIM:{t:["AAAA-MM-DD HH:MM:SS",…], c:[…]}} en hora de Nueva York; w: {SIM:peso}
  function intraday(series,w){
    var syms=Object.keys(w).filter(function(s){return series[s]&&series[s].t&&series[s].t.length>60;});if(!syms.length)return null;
    var maps={},cnt={};syms.forEach(function(s){maps[s]={};series[s].t.forEach(function(t,i){maps[s][t]=series[s].c[i];cnt[t]=(cnt[t]||0)+1;});});
    var T=Object.keys(cnt).filter(function(t){return cnt[t]===syms.length;}).sort();if(T.length<60)return null;
    var W=syms.reduce(function(a,s){return a+(+w[s]||0);},0)||1,c=T.map(function(t){return syms.reduce(function(a,s){return a+(+w[s]||0)*maps[s][t]/maps[s][T[0]];},0)/W*100;});
    var N=c.length,e9=ema(c,9),e21=ema(c,21),m20=sma(c,20),r=rsi(c),e12=ema(c,12),e26=ema(c,26);
    var macd=c.map(function(_,i){return e12[i]-e26[i];}),sg=ema(macd,9),h=macd.map(function(x,i){return x-sg[i];});
    var sd=c.map(function(_,i){if(i<19)return null;var mu=m20[i],q=0;for(var j=i-19;j<=i;j++)q+=(c[j]-mu)*(c[j]-mu);return Math.sqrt(q/20);});
    function pb(i){return sd[i]?(c[i]-(m20[i]-2*sd[i]))/(4*sd[i]):.5;}
    function over(i){return r[i]>70||pb(i)>1;}
    function down(i){return e9[i]<e21[i]&&h[i]<=h[i-1];}
    function velas(cond,fin){var L=[];for(var i=40;i<N-1;i++){if(!cond(i)||cond(i-1))continue;var k=1;while(k<78&&i+k<N&&!fin(i+k))k++;if(i+k<N)L.push(k);}
      L.sort(function(a,b){return a-b;});return L.length>=6?{b:L[Math.floor(L.length/2)],n:L.length}:null;}
    function cruzo(i){for(var k=0;k<3;k++)if(e9[i-k]>e21[i-k]&&e9[i-k-1]<=e21[i-k-1])return true;return false;}
    function bajando(j){return e9[j]<e21[j]&&!(h[j]>h[j-1]&&h[j-1]>h[j-2]);}
    function estado(j){return over(j)?"sobrecompra":bajando(j)?"bajista":e9[j]<e21[j]?"girando":cruzo(j)?"cruce":c[j]<=m20[j]||r[j]<50?"retroceso":"alza";}
    // Un estado nuevo reemplaza al anterior solo si dura 3 velas seguidas (15 min): evita el ida y vuelta.
    var i=N-1,raw=[],st=null,est=null;
    for(var j=40;j<N;j++){raw[j]=estado(j);if(st===null||(raw[j]!==st&&raw[j-1]===raw[j]&&raw[j-2]===raw[j]))st=raw[j];}
    if(st==="sobrecompra")est=velas(over,function(j){return c[j]<=m20[j];});
    else if(st==="bajista")est=velas(bajando,function(j){return e9[j]>e21[j];});
    var day=T[i].slice(0,10),i0=T.indexOf(T.filter(function(t){return t.slice(0,10)===day;})[0]),hm=function(t){return (+t.slice(11,13))*60+(+t.slice(14,16));};
    var per={};syms.forEach(function(s){var ts=series[s].t,cs=series[s].c,n=ts.length,prev=null;for(var j=n-1;j>=0;j--)if(ts[j].slice(0,10)<ts[n-1].slice(0,10)){prev=cs[j];break;}
      per[s]={p:cs[n-1],pc:prev?(cs[n-1]/prev-1)*100:null,date:ts[n-1].slice(0,10),t:ts[n-1]};});
    var lastT=hm(T[i])+5;
    return {st:st,ahora:raw[i],est:est?{min:est.b*5,n:est.n}:null,ind:{tend:e9[i]>e21[i]?1:-1,imp:h[i]>h[i-1]?1:-1,rsi:r[i],pb:pb(i)},
      dayChg:i0>0?(c[i]/c[i0-1]-1)*100:null,h1Chg:i>=12?(c[i]/c[i-12]-1)*100:null,day:day,sinceOpen:lastT-570,toClose:960-lastT,t:T,c:c,per:per};
  }
  function fmtMin(m){return m<60?m+" min":Math.floor(m/60)+" h"+(m%60?" "+m%60+" min":"");}
  // Mensaje para el tramo extra según el intradía: [título, tono, explicación]
  function intradayMsg(I){
    var e=I.est,mm=e?e.min:null,noHoy=mm!=null&&mm>I.toClose,cu=mm!=null?(noHoy?"":" ~"+fmtMin(mm)):"";
    var M={sobrecompra:[noHoy?"Esperar un retroceso (probablemente mañana)":"Esperar un retroceso"+cu,"t-warn","Subió rápido en las últimas horas (RSI 5 min "+Math.round(I.ind.rsi)+(I.ind.pb>1?", sobre su banda alta de Bollinger":"")+")."+(mm!=null?" En los últimos días tardó ~"+fmtMin(mm)+" en volver a su media.":"")],
      bajista:[noHoy?"Esperar: sigue cayendo (probablemente mañana)":"Esperar: sigue cayendo"+cu,"t-bad","En velas de 5 min la media rápida (EMA 9) está bajo la lenta (EMA 21) y el impulso (MACD) sigue bajando."+(mm!=null?" En los últimos días la EMA 9 tardó ~"+fmtMin(mm)+" en volver sobre la EMA 21.":"")],
      girando:["Puedes comprar de a poco: la caída pierde fuerza","t-warn","Aún bajo la EMA 21 de 5 min, pero el impulso (MACD) sube hace 2 velas seguidas."],
      cruce:["Comprar ahora: giró al alza","t-good","En velas de 5 min la EMA 9 acaba de cruzar sobre la EMA 21."],
      retroceso:["Comprar ahora: buen punto de entrada","t-good","Alza en 5 min y el precio está en su media o bajo ella (retroceso)."],
      alza:["Comprar cuando quieras","t-na","Alza en 5 min sin exceso; esperar no da ventaja clara."]}[I.st].slice();
    if(I.sinceOpen<30&&I.sinceOpen>=0)M[2]+=" Ojo: los primeros 30 minutos tras la apertura suelen ser muy volátiles.";
    return M;
  }
  return {CONF_MIN:CONF_MIN,RIESGO_ENTRA:RIESGO_ENTRA,RIESGO_SALE:RIESGO_SALE,margenRiesgo:margenRiesgo,confianza:confianza,intraday:intraday,intradayMsg:intradayMsg,fmtMin:fmtMin,shortTerm:shortTerm,timing:timing,riskAnalyze:riskAnalyze,backtest:backtest,diagnose:diagnose,CAL_URL:CAL_URL,parseCalendar:parseCalendar,decision:decision,analyze:analyze,features:features,portfolioSeries:portfolioSeries,longTerm:longTerm,calibration:calibration,portfolio:portfolio,pattern:pattern,logit:logit,sigm:sigm};
})();

