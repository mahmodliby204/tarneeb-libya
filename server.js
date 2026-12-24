'use strict';
// خادم طرنيب ليبيا: بدون أي مكتبات خارجية
const http=require('http'),fs=require('fs'),crypto=require('crypto'),zlib=require('zlib');
const SUITS=['♥','♠','♦','♣'],RANKS=['2','3','4','5','6','7','8','9','10','J','Q','K','A'],BIDS=[0,2,3,4,5,7,8];
const TARGET=21;
// كل الأوقات بالملي ثانية، وتنحسب في الخادم فقط
const T={bid:30000,king:15000,kingBot:4200,turn:30000,slow:10000,away:30000,conn:9000,hold:4000,lead:450,trick:900,end:5000,endMin:600};
// الحسابات اختيارية: بدون DATABASE_URL أو بدون الملف تشتغل اللعبة مثل قبل
let ACC={on:false};try{ACC=require('./accounts.js');}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;console.error('accounts.js غير موجود، الحسابات مطفية');}
const rooms=new Map();

// ===== لوحة الترتيب: من مباريات المربوعات (4 بشر) فقط =====
// تُحفظ في ملف، وتتصفر عند نشر نسخة جديدة على استضافة بدون قرص دائم
const SCORES=__dirname+'/scores.json';let board=[];try{board=JSON.parse(fs.readFileSync(SCORES,'utf8'));}catch(e){}
const withBots=r=>!!r.solo||r.seats.some(s=>s.bot);
function record(r){if(withBots(r))return;const t=Date.now();r.seats.forEach((s,p)=>{if(!s.bot)board.push({n:s.name,pts:Math.max(0,r.scores[p]),w:r.winner===p?1:0,t});});board=board.slice(-5000);fs.writeFile(SCORES,JSON.stringify(board),()=>{});}
function topList(period){const from=period==='week'?Date.now()-7*864e5:period==='month'?Date.now()-30*864e5:0,m=new Map();
for(const x of board){if(x.t<from)continue;const a=m.get(x.n)||{n:x.n,pts:0,w:0,g:0};a.pts+=x.pts;a.w+=x.w;a.g++;m.set(x.n,a);}
return [...m.values()].sort((a,b)=>b.pts-a.pts||b.w-a.w).slice(0,10);}

// ===== القوانين (لا تتغير بدون موافقة صاحب اللعبة) =====
function minBid(score){return score>=20?5:score>=16?4:score>=11?3:2;}
function kingIndex(r){if(!r.scores)return -1;const m=Math.max(...r.scores);return m>0&&r.scores.filter(x=>x===m).length===1?r.scores.indexOf(m):-1;}
const sortHand=h=>h.sort((a,b)=>SUITS.indexOf(a.s)-SUITS.indexOf(b.s)||b.v-a.v);
// إلزامية اتباع النوع: نفس النوع أولاً؛ وإذا نفد من يد اللاعب فالكوبي فقط إن كان يملكه؛ وإلا أي ورقة.
function legal(r,p){const h=r.hands[p];if(r.trick.length){const same=h.filter(c=>c.s===r.trick[0].c.s);if(same.length)return same;const trump=h.filter(c=>c.s==='♥');return trump.length?trump:h;}
if(!r.broken){const o=h.filter(c=>c.s!=='♥');if(o.length)return o;}return h;}
const power=(r,c)=>c.s==='♥'?100+c.v:c.s===r.trick[0].c.s?c.v:-1;
const best=r=>r.trick.reduce((a,b)=>power(r,b.c)>power(r,a.c)?b:a);
const canObject=h=>{const k=h.filter(c=>c.s==='♥');return SUITS.some(s=>h.filter(c=>c.s===s).length>=7)||k.length===0||(k.length===1&&k[0].r==='K');};
const challengeOpen=r=>r.phase==='bid'&&!r.bidStarted;
// نقاط الجارية للاعب واحد. الجارية الأولى بدون طلب (-1): عدد اللمّات. النجاح +الطلب والفشل -الطلب، 7=14 و8=16، والصفر ±5
function points(bid,won){if(bid===-1)return won;if(bid===0)return won===0?5:-5;if(bid===7)return won>=7?14:-14;if(bid===8)return won>=8?16:-16;return won>=bid?bid:-bid;}
// ميزة الكينغ: أول ورقة لكل لاعب تُكشف، وللكينغ اختيار واحدة مرة واحدة في الجارية ليبدلها بورقته الأصلية
function kingSwap(r,k,i){const own=r.kingCards[k],got=r.kingCards[i];if(i===k||!got)return;
r.hands[k]=sortHand(r.hands[k].filter(c=>c!==own).concat(got));r.hands[i]=sortHand(r.hands[i].filter(c=>c!==got).concat(own));}

// ===== سير الجارية =====
// أحداث الصوت: تُرسل للعميل عبر الحالة، ويتم تشغيل كل حدث مرة واحدة فقط
function ev(r,n,p){r.eid=(r.eid||0)+1;r.evq=(r.evq||[]).concat({id:r.eid,n,p:p??null,t:Date.now()}).slice(-10);}
function begin(r){r.mid=crypto.randomUUID();r.game=(r.game||0)+1;r.votes={};r.chats=[];r.log=[];r.scores=[0,0,0,0];r.winner=null;r.target=null;r.round=1;r.starter=-1;for(const s of r.seats){s.miss=0;s.afk=false;}deal(r);ev(r,'start');}
function deal(r,starter=null){r.trioDone=false;r.cutDone=false;r.streak=null;if(starter===null)starter=((r.starter??-1)+1)%4;r.starter=starter;const d=SUITS.flatMap(s=>RANKS.map((x,v)=>({s,r:x,v})));
for(let i=d.length-1;i>0;i--){const j=crypto.randomInt(i+1);[d[i],d[j]]=[d[j],d[i]];}
r.did=(r.did||0)+1; // رقم التوزيعة: يدخل في رقم كل حركة باش ما تتنفذش مرتين
Object.assign(r,{hands:[0,1,2,3].map(p=>sortHand(d.slice(p*13,p*13+13))),phase:'bid',bids:null,deadline:Date.now()+T.bid,trick:[],plays:[],tw:[],won:[0,0,0,0],bonus:[0,0,0,0],turn:starter,broken:false,wait:0,emojis:[],bidStarted:false,bidBy:null,swap:null,shown:null,ready:{},kingCards:null});
const k=kingIndex(r);
if(k<0){startBidding(r);return;}
r.kingCards=[d[0],d[13],d[26],d[39]];r.phase='king';r.deadline=Date.now()+T.king;r.pickAt=Date.now()+T.kingBot;r.bids=[null,null,null,null];ev(r,'king',k);}
function kingPick(r,k,i){const own=r.kingCards[k],got=r.kingCards[i];if(i>=0&&i!==k&&got){kingSwap(r,k,i);r.swap={k,i,own,got};r.shown=r.kingCards.map((c,j)=>({c,p:j===k?i:j===i?k:j}));
r.notice='👑 '+r.seats[k].name+' خذا '+got.r+got.s+' من '+r.seats[i].name+' وعطاه '+own.r+own.s;r.noticeAt=Date.now();}
else{r.swap={k,i:-1};r.shown=r.kingCards.map((c,j)=>({c,p:j}));}startBidding(r);}
function startBidding(r){const now=Date.now();r.phase='bid';r.deadline=now+T.bid;r.bids=[null,null,null,null];
if(r.kingCards&&!r.shown)r.shown=r.kingCards.map((c,j)=>({c,p:j}));r.kingCards=null;
r.botAt=r.seats.map(()=>now+(r.fast?350:700)+crypto.randomInt(r.fast?500:1500));}
const check=r=>{if(r.bids.every(b=>b!==null)){r.phase='play';if(r.bids.includes(0))ev(r,'zero',r.bids.indexOf(0));if(r.bids.includes(7))ev(r,'bid7',r.bids.indexOf(7));if(r.bids.includes(8))ev(r,'bid8',r.bids.indexOf(8));startTurn(r,r.turn,T.lead);}};
function startTurn(r,p,delay){const at=Date.now()+delay;r.turn=p;r.wait=at;r.turnAt=at;r.due=at+T.turn;r.slow=false;
const l=r.hands[p].length?legal(r,p).length:0;r.think=at+(l<2?0:crypto.randomInt(r.fast?90:420));}
function play(r,p,c){
if(r.trick.length){const lead=r.trick[0].c.s,b=best(r).c,last=r.trick[r.trick.length-1].c;
if(c.s===lead&&lead!=='♥'&&b.s===lead&&c.v>b.v)ev(r,'lose2',p);
if(c.s==='♥'&&lead!=='♥'){if(!r.cutDone){r.cutDone=true;ev(r,'firstcut',p);}if(last.s==='♥')ev(r,'cut2',p);}}
if(c.r==='A')ev(r,'ace',p);else if(c.r==='K')ev(r,'hand',p);
r.plays.push({p,s:c.s,r:c.r,v:c.v});r.hands[p].splice(r.hands[p].indexOf(c),1);r.trick.push({p,c});if(c.s==='♥')r.broken=true;
if(r.trick.length===4){r.turn=-1;r.wait=Date.now()+(r.fast?550:T.trick);}else startTurn(r,(p+1)%4,r.fast?160:T.lead);}
function takeTrick(r){const w=best(r).p,A=r.trick.find(t=>t.c.s==='♥'&&t.c.r==='A'),K=r.trick.find(t=>t.c.s==='♥'&&t.c.r==='K');
const lead=r.trick[0].c.s,bc=best(r).c,hearts=r.trick.filter(t=>t.c.s==='♥').length;
if(A&&K){r.scores[A.p]+=5;r.scores[K.p]-=5;r.bonus[A.p]+=5;r.bonus[K.p]-=5;ev(r,'lose3',K.p);}
if(bc.s==='♥'&&lead!=='♥'&&(r.won.reduce((a,b)=>a+b,0)<2||r.trick.some(t=>t.c.s!=='♥'&&(t.c.r==='A'||t.c.r==='K'))))ev(r,'lose1',w);
if(hearts>=3&&!r.trioDone){r.trioDone=true;ev(r,'trio',w);}
if(r.bids[w]===0)ev(r,'eat',w);
if(r.streak&&r.streak.p===w)r.streak.n++;else r.streak={p:w,n:1};if(r.streak.n===3)ev(r,'chat',w);
r.won[w]++;r.tw.push(w);r.trick=[];if(!r.hands[w].length)score(r);else startTurn(r,w,r.fast?200:T.lead);}
function score(r){r.phase='end';r.endAt=Date.now();r.bids.forEach((b,p)=>{if(b>0&&r.won[p]===b-1)ev(r,'short',p);});
const d=r.bids.map((b,p)=>points(b,r.won[p]));r.scores=r.scores.map((x,p)=>x+d[p]);
r.log=(r.log||[]).concat({n:r.round,b:[...r.bids],w:[...r.won],d,x:[...(r.bonus||[0,0,0,0])],s:[...r.scores]});
const top=Math.max(...r.scores),tie=r.scores.filter(x=>x===top).length>1;if(top>=TARGET&&tie&&!r.target)r.target=31;const goal=r.target||TARGET;if(top>=goal&&!tie){r.winner=r.scores.indexOf(top);record(r);ev(r,'win',r.winner);}else ev(r,'roundend');saveProgress(r);}
// حفظ نتيجة الجولة والمباراة لكل لاعب عنده حساب (محسوبة من الخادم)
function saveProgress(r){if(!ACC.on)return;r.seats.forEach((s,p)=>{if(s.bot||!s.uid)return;const b=r.bids[p],w=r.won[p],list=[{key:r.mid+':'+r.round,kind:'round',data:{b:b===0?+(w===0):+(b>0&&w>=b),z:+(b===0&&w===0),t:w}}];
if(r.winner!==null)list.push({key:r.mid,kind:'match',data:{solo:withBots(r),place:r.scores.filter(x=>x>r.scores[p]).length+1,win:r.winner===p,score:r.scores[p],me:p,w:r.winner,p:r.seats.map((x,i)=>[x.name,r.scores[i]])}});ACC.save(s.uid,list);});}

// ===== ذكاء الكمبيوتر =====
// يعرف فقط اللي يعرفه أي لاعب على الطاولة: ورقه، الورق اللي نزل، الطلبات، وأوراق الكينغ المكشوفة. ما يشوفش يد حد.
// سهل: يلعب بالورق اللي في يده وما يعدش. متوسط: يعد الكوبي والألوان ويعرف الورقة الرابحة. صعب: يجرب كل ورقة في عشرات التوزيعات الممكنة ويختار الأحسن.
const AI=(()=>{
const CNT=new Uint8Array(8192),TOP=new Int8Array(8192).fill(-1),LOW=new Int8Array(8192).fill(-1),UP=new Int32Array(13);
for(let m=1;m<8192;m++){CNT[m]=CNT[m>>1]+(m&1);TOP[m]=31-Math.clz32(m);LOW[m]=31-Math.clz32(m&-m);}
for(let v=0;v<13;v++)UP[v]=8191&~((2<<v)-1);
const SI={'♥':0,'♠':1,'♦':2,'♣':3},ACE=12,REE=11; // آس الكوبي وري الكوبي
// الطاولة داخل المحاكاة: كل نوع 13 بت. الورقة = النوع<<4 | القيمة
const H=new Int32Array(16),G=new Int32Array(4),W=new Int32Array(4),B=new Int32Array(4),X=new Int32Array(4),TC=new Int32Array(4),TP=new Int32Array(4);
let tn=0,ls=0,bi=0,bt=false,bv=0,broken=false,done=0;
function put(p,s,v){H[p*4+s]&=~(1<<v);G[s]|=1<<v;TC[tn]=s<<4|v;TP[tn]=p;
if(tn===0){ls=s;bi=0;bt=s===0;bv=v;}else if(s===0?(!bt||v>bv):(!bt&&s===ls&&v>bv)){bi=tn;bt=s===0;bv=v;}
if(s===0)broken=true;tn++;}
function close(){const w=TP[bi];W[w]++;let a=-1,k=-1;for(let i=0;i<4;i++){if(TC[i]===ACE)a=TP[i];else if(TC[i]===REE)k=TP[i];}if(a>=0&&k>=0){X[a]+=5;X[k]-=5;}tn=0;done++;return w;}
const isTop=(t,s,m)=>!(UP[t]&~G[s]&~m);
// أصغر ورقة تساوي الرابحة: لو معاه آس وري ينزل الري ويخلي الآس
function same(t,s,m,floor){let v=t;for(let u=t-1;u>floor;u--){if(m>>u&1)v=u;else if(!(G[s]>>u&1))break;}return v;}
// ===== طريقة اللعب الأساسية (المتوسط) =====
function lead(b,hh,need){let best=-1,bs=-1e9;const outH=13-CNT[G[0]]-CNT[hh];
for(let s=1;s<4;s++){const m=H[b+s];if(!m)continue;const t=TOP[m],n=CNT[m],out=13-CNT[G[s]]-n;let sc,v;
if(isTop(t,s,m)){v=t;sc=outH?70+Math.min(out,9)*5:120+t;}
else{v=LOW[m];sc=48-v*1.6-(t>=9&&n<3?7:0)+(hh&&n<=2?9-n*2:0)+(hh?0:n);}
if(sc>bs){bs=sc;best=s<<4|v;}}
if(hh&&(broken||best<0)){const t=TOP[hh],n=CNT[hh];
if(isTop(t,0,hh)){const sc=outH?88+n*4-outH*2:60;if(sc>bs)best=t;}
else if(best<0){const lo=LOW[hh];best=lo;}}
return best;}
function leadLow(b){let best=-1,bs=-1e9;const side=H[b+1]|H[b+2]|H[b+3];
for(let s=0;s<4;s++){const m=H[b+s];if(!m||(s===0&&!broken&&side))continue;const v=LOW[m],hi=CNT[UP[v]&~G[s]&~m],sc=hi*10-v+(s?0:-4);if(sc>bs){bs=sc;best=s<<4|v;}}return best;}
function hearts(m,over,last){
if(m>>12&1)for(let i=0;i<tn;i++)if(TC[i]===REE)return ACE; // آس الكوبي فوق الري: +5 و−5
if(!over)return LOW[m];
if(last)return LOW[over];
let o=over;const lone=1<<11;if(!(G[0]>>12&1)&&!(m>>12&1)&&m&lone&&m!==lone)o&=~lone; // ما يغامرش بالري والآس مازال برا
if(!o)return LOW[m&~lone];
if(ls)return LOW[o];
const t=TOP[o];if(isTop(t,0,m))return same(t,0,m,bv);
return tn===2?t:LOW[m];}
function toss(b,flee){let best=-1,bs=-1e9;for(let s=1;s<4;s++){const m=H[b+s];if(!m)continue;const n=CNT[m],t=TOP[m],lo=LOW[m];
const sc=flee?t*3-n+(CNT[8191&~UP[t]&~G[s]&~m]?4:0):30-lo*2-(isTop(t,s,m)&&n===1?25:0)-(t>=10&&n===2?5:0);
if(sc>bs){bs=sc;best=s<<4|(flee?t:lo);}}return best;}
function pick(p){const b=p<<2,hh=H[b],bid=B[p],w=W[p],flee=bid===0&&w===0;
if(tn===0)return flee?leadLow(b):lead(b,hh,bid<0?13:bid-w);
const m=H[b+ls],last=tn===3;
if(m){const over=bt&&ls?0:m&UP[bv];
if(flee){const under=m&~over;return ls<<4|(under?TOP[under]:last?TOP[m]:LOW[m]);}
if(!ls)return hearts(m,over,last);
if(!over)return ls<<4|LOW[m];
if(last)return ls<<4|LOW[over];
const t=TOP[over];if(isTop(t,ls,m))return ls<<4|same(t,ls,m,bv);
return ls<<4|(tn===2?t:LOW[m]);}
if(hh){const over=bt?hh&UP[bv]:hh;
if(flee){const under=hh&~over;return under?TOP[under]:last?TOP[hh]:LOW[hh];}
return hearts(hh,over,last);}
return toss(b,flee);}
function run(p){for(;;){if(tn===4){p=close();if(done===13)return;continue;}const c=pick(p);put(p,c>>4,c&15);p=(p+1)&3;}}
// ===== ما يعرفه اللاعب =====
function knowledge(r,p){const k={me:p,own:new Int32Array(4),gone:new Int32Array(4),left:[13,13,13,13],void:new Uint8Array(16),fix:[],pool:[]};
for(const c of r.hands[p])k.own[SI[c.s]]|=1<<c.v;
let l=0;r.plays.forEach((x,i)=>{const s=SI[x.s];if(i%4===0)l=s;else if(s!==l){k.void[x.p*4+l]=1;if(s)k.void[x.p*4]=1;}k.gone[s]|=1<<x.v;k.left[x.p]--;});
// أوراق الكينغ انكشفت للجميع: معروف كل وحدة عند من
const known=new Int32Array(4);for(const x of r.shown||[]){const s=SI[x.c.s],bit=1<<x.c.v;if(x.p!==p&&!(k.gone[s]&bit)){k.fix.push([x.p,s,x.c.v]);known[s]|=bit;}}
for(let s=0;s<4;s++)for(let v=0;v<13;v++)if(!((k.own[s]|k.gone[s]|known[s])>>v&1))k.pool.push(s<<4|v);
k.others=[0,1,2,3].filter(q=>q!==p);return k;}
const cap=new Int32Array(4);
// توزيعة ممكنة للأوراق المخفية تحترم الألوان المقطوعة وعدد الورق
function sample(k,bids,won){const P=k.pool;
for(let i=P.length-1;i>0;i--){const j=Math.random()*(i+1)|0,t=P[i];P[i]=P[j];P[j]=t;}
for(let tries=0;;tries++){H.fill(0);for(let s=0;s<4;s++)H[k.me*4+s]=k.own[s];
for(const q of k.others)cap[q]=k.left[q];cap[k.me]=0;for(const [q,s,v] of k.fix){H[q*4+s]|=1<<v;cap[q]--;}
let ok=true;
for(let pass=0;pass<2&&ok;pass++)for(let i=0;i<P.length;i++){const s=P[i]>>4;let n=0,tot=0;for(const q of k.others)if(!k.void[q*4+s]){n++;}
if((n<3)!==(pass===0))continue; // الألوان المقطوعة عند حد تتوزع أول
for(const q of k.others)if(tries>6||!k.void[q*4+s])tot+=cap[q];
if(!tot){ok=false;break;}let x=Math.random()*tot;for(const q of k.others){if(tries<=6&&k.void[q*4+s])continue;x-=cap[q];if(x<0){H[q*4+s]|=1<<(P[i]&15);cap[q]--;break;}}}
if(ok)break;for(let i=P.length-1;i>0;i--){const j=Math.random()*(i+1)|0,t=P[i];P[i]=P[j];P[j]=t;}}
// اللي طالب صفر ومازال سالم غالباً ورقه صغير: يتبدل الكبير بصغير لو ممكن
if(bids)for(const q of k.others)if(bids[q]===0&&!won[q])for(let s=0;s<4;s++){let hi=H[q*4+s]&(s?0x1C00:0x1F00);while(hi){const v=TOP[hi];hi&=~(1<<v);if(k.fix.some(f=>f[0]===q&&f[1]===s&&f[2]===v)||Math.random()<.25)continue;
const o=k.others[Math.random()*3|0];if(o===q)continue;const lo=H[o*4+s]&~UP[7];if(!lo)continue;const u=LOW[lo];if(k.fix.some(f=>f[0]===o&&f[1]===s&&f[2]===u))continue;H[q*4+s]=H[q*4+s]&~(1<<v)|1<<u;H[o*4+s]=H[o*4+s]&~(1<<u)|1<<v;}}}
const H0=new Int32Array(16);
function table(r,k){G.set(k.gone);W.set(r.won);X.fill(0);done=r.tw.length;broken=r.broken;tn=0;
for(const t of r.trick){const s=SI[t.c.s],v=t.c.v;TC[tn]=s<<4|v;TP[tn]=t.p;if(tn===0){ls=s;bi=0;bt=s===0;bv=v;}else if(s===0?(!bt||v>bv):(!bt&&s===ls&&v>bv)){bi=tn;bt=s===0;bv=v;}tn++;}}
// قيمة النهاية: نقاطي ناقص جزء من نقاط الباقي، ووزن كبير للفوز بالمباراة أو خسارتها
const LAMBDA=.33,WIN=30;
function value(p,scores,goal){let me=0,oth=0,hi=-1e9,who=-1,n=0;for(let q=0;q<4;q++){const d=points(B[q],W[q])+X[q],tot=scores[q]+d;if(q===p)me=d;else oth+=d;if(tot>hi){hi=tot;who=q;n=1;}else if(tot===hi)n++;}
return me-LAMBDA*oth+(hi>=goal&&n===1?(who===p?WIN:-WIN*.75):0);}
// ===== الطلب =====
const tricks=(h,o)=>{let t=0;for(let s=0;s<4;s++){const m=h[o+s],n=CNT[m];if(m>>12&1)t+=1;if(m>>11&1&&n>1)t+=s?.62:.8;if(m>>10&1&&n>2)t+=s?.25:.6;if(!s){t+=Math.max(0,n-3)*.85;}else if(n<2&&CNT[h[o]]>1)t+=(2-n)*.45;}return t;};
const weak=(h,o)=>{if(h[o]>>8||CNT[h[o]]>3)return false;for(let s=1;s<4;s++){const m=h[o+s];if(m>>12)return false;if(m&&LOW[m]>4)return false;}return true;};
const guess=(h,o,round,min)=>{if(weak(h,o))return 0;const t=tricks(h,o);if(round===1)return t>=7.4?7:-1;let b=min;for(const x of BIDS)if(x>=min&&x<=t+.15)b=x;return b;};
function evalBids(r,p,k,opts,n){const goal=r.target||TARGET,sum=new Float64Array(opts.length),known=r.bids||[null,null,null,null];
for(let i=0;i<n;i++){sample(k,known,[0,0,0,0]);H0.set(H);const bb=[0,1,2,3].map(q=>known[q]??guess(H0,q*4,r.round,minBid(r.scores[q])));
for(let j=0;j<opts.length;j++){H.set(H0);G.fill(0);W.fill(0);X.fill(0);tn=0;done=0;broken=false;for(let q=0;q<4;q++)B[q]=bb[q];B[p]=opts[j];run(r.starter);sum[j]+=value(p,r.scores,goal);}}
return sum.map(x=>x/n);}
const options=(r,p)=>r.round===1?[-1,0,7]:BIDS.filter(b=>b===0||b>=minBid(r.scores[p]));
const argmax=a=>{let j=0;for(let i=1;i<a.length;i++)if(a[i]>a[j])j=i;return j;};
function bid(r,p,level,noZero){const opts=options(r,p).filter(b=>!noZero||b),h=new Int32Array(4);for(const c of r.hands[p])h[SI[c.s]]|=1<<c.v;
if(level==='easy')return guess(h,0,r.round,minBid(r.scores[p]));
return opts[argmax(evalBids(r,p,knowledge({...r,plays:[]},p),opts,level==='hard'?120:30))];}
// ===== اختيار الورقة =====
const find=(r,p,c)=>r.hands[p].find(x=>SI[x.s]===c>>4&&x.v===(c&15));
// السهل: ينزل الآس لو يبي، يغلب بالكبير، ويلعب الصغير لو ما يقدرش. ما يعدش الورق وما يحسبش للري
function simple(r,p){const l=[...legal(r,p)],flee=r.bids[p]===0&&!r.won[p],want=r.bids[p]===-1||r.won[p]<r.bids[p],small=(a,b)=>(a.s==='♥')-(b.s==='♥')||a.v-b.v;l.sort(small);
if(!r.trick.length)return want&&l.find(c=>c.v===12&&c.s!=='♥')||l[0];
const top=power(r,best(r).c),over=l.filter(c=>power(r,c)>top),under=l.filter(c=>power(r,c)<=top);
if(flee)return under.length?under[under.length-1]:over[0];
if(want&&over.length)return l[0].s==='♥'&&r.trick[0].c.s!=='♥'?over[0]:over[over.length-1];
return under[0]||l[0];}
let spent=0,since=0;
function card(r,p,level,budget=20){const l=legal(r,p);if(l.length===1)return l[0];if(level==='easy')return simple(r,p);
const k=knowledge(r,p),base=()=>{H.fill(0);for(let s=0;s<4;s++)H[p*4+s]=k.own[s];table(r,k);for(let q=0;q<4;q++)B[q]=r.bids[q];return pick(p);};
const plan=base();if(level!=='hard')return find(r,p,plan)||l[0];
// حماية الخادم: لو صار ضغط كبير يرجع الصعب لطريقة المتوسط
const now=performance.now();if(now-since>1000){since=now;spent=0;}if(spent>300)return find(r,p,plan)||l[0];
// أوراق متساوية القيمة تتجرب مرة وحدة
const cand=[];for(let s=0;s<4;s++){let prev=-9;for(let v=0;v<13;v++){if(!(k.own[s]>>v&1)||!l.some(c=>SI[c.s]===s&&c.v===v))continue;let eq=prev>=0;for(let u=prev+1;u<v&&eq;u++)if(!(k.gone[s]>>u&1))eq=false;
if(!eq||(s===0&&v>=REE))cand.push({s,v,sum:0});prev=v;}}
if(cand.length===1)return find(r,p,cand[0].s<<4|cand[0].v);
const goal=r.target||TARGET;let n=0;
do{for(let i=0;i<8;i++){sample(k,r.bids,r.won);H0.set(H);n++;
for(const c of cand){H.set(H0);table(r,k);for(let q=0;q<4;q++)B[q]=r.bids[q];put(p,c.s,c.v);run((p+1)&3);c.sum+=value(p,r.scores,goal);}}}while(n<160&&performance.now()-now<budget);
spent+=performance.now()-now;
let top=cand[0];for(const c of cand){c.x=c.sum/n+(c.s===plan>>4&&c.v===(plan&15)?.12:0);if(c.x>top.x)top=c;}
return find(r,p,top.s<<4|top.v)||l[0];}
// ===== الكينغ: يجرب يده بعد كل تبديل ويختار الأحسن =====
function king(r,k,level){const C=r.kingCards,val=c=>(c.s==='♥'?100:0)+c.v;
if(level==='easy'){let b=k;C.forEach((c,i)=>{if(val(c)>val(C[b]))b=i;});return b===k?-1:b;}
let bi=-1,bx=-1e9;for(let i=0;i<4;i++){const x={...r,plays:[],trick:[],tw:[],won:[0,0,0,0],bids:[null,null,null,null],hands:r.hands.map((h,q)=>q===k?h.filter(c=>c!==C[k]).concat(C[i]):[]),shown:C.map((c,j)=>({c,p:j===k?i:j===i?k:j}))};if(i===k)x.shown=C.map((c,j)=>({c,p:j}));
const e=evalBids(x,k,knowledge(x,k),options(x,k),level==='hard'?40:16),m=Math.max(...e);if(m>bx+(i===k?0:.05)){bx=m;bi=i;}}
return bi===k?-1:bi;}
return{bid,card,king,knowledge,evalBids,options};})();

// ===== حالة كل لاعب =====
const live=(s,now)=>!!s.bot||(!s.left&&now-s.seen<T.conn);             // متصل توا
const gone=(s,now)=>!s.bot&&(!!s.left||!!s.afk||now-s.seen>T.away);    // الكمبيوتر يلعب بداله لين يرجع
// انتهت مهلة الطلب: الجارية الأولى بدون طلب، وبعدها أنسب رقم لورقه من الحد الإجباري وفوق
function timeoutBid(r,p){return r.round===1?-1:AI.bid(r,p,'mid',true);}
const CLOCKS=['deadline','wait','due','turnAt','endAt','pickAt','think'];
function shift(r,d){for(const k of CLOCKS)if(r[k])r[k]+=d;if(r.botAt)r.botAt=r.botAt.map(x=>x+d);r.clk=(r.clk||0)+1;}
// ساعة اللعبة: المؤقت، جمع اللمّة، ودور الكمبيوتر
function step(r,code,now){
if(r.phase==='lobby'){
if(r.quick){r.seats=r.seats.filter(s=>now-s.seen<12000);if(!r.seats.length)rooms.delete(code);else if(r.seats.length===4)begin(r);}
else{r.seats=r.seats.filter(s=>now-s.seen<9e5);if(!r.seats.length)rooms.delete(code);}
return;}
// فردي: لو طلع اللاعب أو جاته مكالمة، اللعبة توقف وتكمل من نفس المكان
if(r.solo){const s=r.seats.find(x=>!x.bot);if(r.hold||!live(s,now)){r.pausedAt=r.pausedAt||now;return;}
if(r.pausedAt){shift(r,now-r.pausedAt);r.pausedAt=0;if(r.phase==='play'&&r.due<now+10000)r.due=now+10000;}}
if(r.phase==='king'){const k=kingIndex(r),s=r.seats[k];
if(s.bot){if(now>r.pickAt)kingPick(r,k,AI.king(r,k,r.level||'mid'));}else if(now>r.deadline||(gone(s,now)&&now>r.pickAt))kingPick(r,k,-1);return;}
if(r.phase==='bid'){r.seats.forEach((s,p)=>{if(r.bids[p]!==null)return;
if(s.bot){if(now>r.botAt[p])r.bids[p]=AI.bid(r,p,r.level||'mid');}
else if(gone(s,now)?now>r.botAt[p]:now>r.deadline){r.bids[p]=timeoutBid(r,p);s.auto=(s.auto||0)+1;}});check(r);return;}
if(r.phase==='end'){const men=[0,1,2,3].filter(p=>!r.seats[p].bot);
if(r.winner===null){const here=men.filter(p=>live(r.seats[p],now)),t=now-r.endAt;if(t>T.end||(t>T.endMin&&here.length&&here.every(p=>r.ready?.[p]))){r.round++;deal(r);}}
else again(r,now,men);return;}
if(now<r.wait)return;
if(r.trick.length===4){takeTrick(r);return;}
const p=r.turn,s=r.seats[p];
if(s.bot){if(now>=r.think)play(r,p,AI.card(r,p,r.level||'mid'));return;}
if(!r.slow&&now-r.turnAt>T.slow){r.slow=true;ev(r,'slow',p);}
// الكمبيوتر يلعب عن اللاعب لو انتهى وقته، أو انقطع أكثر من 30 ثانية
if(gone(s,now)){if(now>=r.think){s.auto=(s.auto||0)+1;play(r,p,AI.card(r,p,'hard'));}return;}
if(now>r.due){s.miss=(s.miss||0)+1;if(s.miss>1){if(r.solo){r.hold=true;return;}s.afk=true;}s.auto=(s.auto||0)+1;play(r,p,AI.card(r,p,'hard'));}}
// إعادة المباراة: لازم الأربعة كلهم يوافقوا. لو حد طلع، الباقي يرجعوا لغرفة الانتظار بنفس الكود
function again(r,now,men){const v=r.votes||{};if(!men.some(p=>v[p]))return;if(men.every(p=>v[p])){begin(r);return;}
const out=men.filter(p=>!v[p]&&(r.seats[p].left||now-r.seats[p].seen>20000));if(!out.length||!men.every(p=>v[p]||out.includes(p)))return;
r.notice=out.map(p=>r.seats[p].name).join(' و')+' طلع. نستنوا في لاعب بداله';r.noticeAt=now;r.seats=r.seats.filter((s,p)=>!out.includes(p)&&!s.bot);
Object.assign(r,{phase:'lobby',votes:{},ready:{},chats:[],emojis:[],log:[],winner:null,target:null,scores:null,hands:null,bids:null,won:null,trick:[],plays:[],tw:[],swap:null,kingCards:null,round:0,turn:-1});}
// ===== التزامن: كل تغيير ياخذ رقم، والتلفون يستلمه فوراً ويتجاهل أي نسخة أقدم =====
const waiters=new Map();
const mark=r=>[r.phase,r.round,r.mid,r.did,r.turn,r.trick?.length,r.plays?.length,r.bids?.join(),r.seats.map(s=>s.token).join(),r.scores?.join(),Object.keys(r.votes||{}).join(),r.eid].join('|');
const lastAt=a=>a?.length?a[a.length-1].at:0;
const sig=(r,now)=>mark(r)+'|'+[r.turnAt,r.clk,r.tw?.length,r.noticeAt,r.winner,r.hold?1:0,Object.keys(r.ready||{}).join(),lastAt(r.emojis),lastAt(r.chats),r.seats.map(s=>(live(s,now)?1:0)+(gone(s,now)?2:0)).join()].join('|');
function sync(r,code,now=Date.now()){const g=sig(r,now);if(r.sig===g)return;r.sig=g;r.rev=(r.rev||0)+1;const w=waiters.get(code);if(w){waiters.delete(code);for(const f of w)f();}}
const newRoom=x=>({phase:'lobby',used:Date.now(),rev:1,ep:crypto.randomBytes(4).toString('hex'),...x});
function tick(now=Date.now()){for(const [code,r] of rooms){if(now-r.used>(r.solo?108e5:36e5)){rooms.delete(code);continue;}
try{step(r,code,now);}catch(e){console.error('room',code,e.stack);}if(rooms.has(code))sync(r,code,now);}}
// لو امتلأ الخادم، أقدم لعبة فردية مهجورة تخلي مكانها
function room4(){if(rooms.size<1500)return;let old=null;for(const [code,r] of rooms)if(r.solo&&Date.now()-r.used>6e5&&(!old||r.used<rooms.get(old).used))old=code;if(!old)throw 'الخادم ممتلئ';rooms.delete(old);}

const clean=n=>String(n||'لاعب').replace(/[<>&"']/g,'').slice(0,15);
const person=(n,u)=>({name:clean(n),token:crypto.randomUUID(),seen:Date.now(),bot:false,uid:u?.id});
// نفس الحساب من جهاز ثاني يرجع لنفس الكرسي، وما ياخذش كرسيين
const mySeat=(r,u)=>u&&r.seats.find(s=>s.uid===u.id);
function newCode(){let c;do c=String(crypto.randomInt(100000,999999));while(rooms.has(c));return c;}
const BOTS=['مفتاح','سالم','خليفة','فرج','رمضان','عمران','الصيد','بشير','المبروك','نوري','عياد','الطاهر'];
function addBots(r){const l=[...BOTS];while(r.seats.length<4){const n=l.splice(crypto.randomInt(l.length),1)[0];if(!r.seats.some(s=>s.name===n))r.seats.push({name:n,bot:true});}}

// ===== الحضور والأصدقاء: المعرّف السري يبقى على الجهاز، والكود العام مشتق منه =====
const players=new Map();
const publicId=pid=>crypto.createHash('sha256').update(String(pid)).digest('hex').slice(0,8);
const online=id=>{const x=players.get(id);return !!x&&Date.now()-x.seen<25000;};
function social(path,q,u){const pid=String(q.pid||'');if(!u&&(pid.length<16||pid.length>64))throw 'طلب غير صالح';const me=u?u.code:publicId(pid),now=Date.now();if(u)q.friends=u.friends;
if(players.size>5000)for(const [k,v] of players)if(now-v.seen>6e5)players.delete(k);
if(players.size>20000&&!players.has(me))throw 'الخادم ممتلئ';
const x=players.get(me)||{inbox:[],sent:0};x.seen=now;x.n=clean(q.name);players.set(me,x);
if(path==='/invite'){if(!rooms.has(String(q.code)))throw 'المربوعة غير موجودة';const to=players.get(String(q.to));if(!to||!online(String(q.to)))throw 'صاحبك مش متصل توا';if(now-x.sent<3000)throw 'استنى شوية قبل دعوة ثانية';x.sent=now;to.inbox=to.inbox.filter(i=>i.from!==me).slice(-4);to.inbox.push({from:me,n:x.n,code:String(q.code),t:now});return{ok:1};}
const friends={};for(const id of (Array.isArray(q.friends)?q.friends:[]).slice(0,40)){const f=players.get(String(id));friends[String(id).slice(0,8)]={n:f?f.n:null,on:online(String(id))};}
const invites=x.inbox.filter(i=>now-i.t<60000&&rooms.has(i.code));x.inbox=[];
let count=0;for(const v of players.values())if(now-v.seen<25000)count++;return{you:me,online:count,friends,invites};}

// ===== الطعن: السبب يظهر للاعب قبل ما يضغط =====
function challenge(r,p){const h=r.hands[p],k=h.filter(c=>c.s==='♥'),len=SUITS.map(s=>h.filter(c=>c.s===s).length),m=Math.max(...len),s=SUITS[len.indexOf(m)],open=challengeOpen(r),ok=canObject(h);
const you=m>=7?`عندك ${m} ورقات ${s}`:!k.length?'ما عندكش ولا ورقة كوبي ♥':ok?'عندك الري ♥K بروحه في الكوبي':k.length===1?`عندك كوبي وحدة ♥${k[0].r} ومش الري، وأطول نوع عندك ${m} ورقات`:`عندك ${k.length} كوبي، وأطول نوع عندك ${s} فيه ${m} ورقات`;
const all=m>=7?`عنده ${m} ورقات ${s}`:!k.length?'ما عندهش ولا ورقة كوبي ♥':'عنده الري ♥K بروحه في الكوبي';
return{open,ok:open&&ok,has:ok,you,all,by:open||r.bidBy===null||r.bidBy===undefined?null:r.seats[r.bidBy].name};}

// ===== الأوامر =====
const ACTIONS=new Set(['/start','/object','/chat','/emoji','/rematch','/kingpick','/bid','/play','/next','/back','/hint']);
const LEVELS=['easy','mid','hard'];
function api(path,q,u){
if(path==='/ping'||path==='/invite')return social(path,q,u);
if(path==='/top')return{list:topList(q.period)};
if(path==='/quick'){for(const [code,r] of rooms)if(r.quick&&r.phase==='lobby'&&mySeat(r,u)){mySeat(r,u).seen=Date.now();return{code,token:mySeat(r,u).token};}
const s=person(q.name,u);for(const [code,r] of rooms)if(r.quick&&r.phase==='lobby'&&r.seats.length<4){r.seats.push(s);r.used=Date.now();sync(r,code);return{code,token:s.token};}
room4();const code=newCode();rooms.set(code,newRoom({seats:[s],quick:true}));return{code,token:s.token};}
if(path==='/create'){room4();const code=newCode(),s=person(q.name,u);
rooms.set(code,newRoom({seats:[s],solo:q.solo===true,level:LEVELS.includes(q.level)?q.level:'mid',fast:q.solo===true&&q.fast===true}));return{code,token:s.token};}
const r=rooms.get(q.code);if(!r)throw 'الكود غير صحيح';
if(path==='/join'){const old=mySeat(r,u);if(old){old.seen=Date.now();old.left=false;return{code:q.code,token:old.token};}if(r.solo||r.phase!=='lobby')throw 'المباراة بدت، ما تقدرش تدخل توا';if(r.seats.length>3)throw 'الطاولة ممتلئة';const s=person(q.name,u);r.seats.push(s);r.used=Date.now();sync(r,q.code);return{code:q.code,token:s.token};}
const p=r.seats.findIndex(s=>s.token&&s.token===q.token);if(p<0)throw 'لست في هذه الطاولة';
const s=r.seats[p],now=Date.now();
// نظرة على المباراة من الصفحة الرئيسية، بدون ما يتحسب اللاعب راجع
if(path==='/peek')return{phase:r.phase,round:r.round||0,names:r.seats.map(x=>x.name),scores:r.scores||null,winner:r.winner??null,solo:!!r.solo,me:p};
// التلفون طلع من الصفحة (مكالمة، تطبيق ثاني): يبان غير متصل فوراً، والفردي يوقف
if(path==='/away'){s.seen=Math.min(s.seen,now-T.conn-1);sync(r,q.code,now);return{ok:1};}
s.seen=r.used=now;
if(path==='/leave'){if(r.phase==='lobby'||(r.phase==='end'&&r.winner!==null)){if(r.phase==='lobby')r.seats.splice(p,1);else s.left=true;if(!r.seats.length||(r.solo&&r.winner!==null&&r.winner!==undefined))rooms.delete(q.code);}
else if(r.solo&&q.end===true)rooms.delete(q.code);else s.left=true;if(rooms.has(q.code))sync(r,q.code);return{ok:1};}
if(!q.held)s.left=false;
if(ACTIONS.has(path)){if(r.hold){r.hold=false;r.due=now+T.turn;}s.afk=false;s.miss=0;}
// رقم الحركة: لو وصل نفس الأمر مرتين أو متأخر، ما يتنفذش
const stale=k=>q.mv!==undefined&&q.mv!==(r.did||0)+':'+k;
if(path==='/kick'&&p===0&&r.phase==='lobby'&&!r.quick){const i=Number(q.i);if(i>0&&r.seats[i])r.seats.splice(i,1);}
if(path==='/start'&&p===0&&r.phase==='lobby'){const off=r.seats.filter(x=>!live(x,now));if(off.length)throw 'استنى '+off.map(x=>x.name).join(' و')+' يرجع متصل';
if(r.solo)addBots(r);else if(q.bots===true&&!r.quick&&r.seats.length<4){r.level=LEVELS.includes(q.level)?q.level:'mid';addBots(r);}
if(r.seats.length<4)throw 'لازم 4 لاعبين، أو ابدأ والكمبيوتر يكمل الأماكن الفاضية';begin(r);}
if(path==='/object'&&!stale('o')){const c=r.hands?challenge(r,p):{};if(!challengeOpen(r))throw c.by?'انقفل الطعن: '+c.by+' بدا الطلب':'الطعن متاح في بداية الجارية فقط وقبل الطلبات';if(!canObject(r.hands[p]))throw 'الطعن مرفوض: '+c.you;r.notice='✋ '+s.name+' طعن: '+c.all+'. الورق ينعاد';r.noticeAt=now;deal(r,(p+1)%4);ev(r,'challenge',p);}
if(path==='/chat'&&r.phase!=='lobby'){const i=Number(q.i);if(!Number.isInteger(i)||i<0||i>7)throw 'عبارة غير مسموحة';if(now-(s.chatAt||0)<3000)throw 'استنى شوية قبل رسالة ثانية';s.chatAt=now;r.chats=(r.chats||[]).filter(c=>c.p!==p).concat({p,i,at:now});}
if(path==='/next'&&r.phase==='end'&&r.winner===null&&!stale('n'))(r.ready=r.ready||{})[p]=1;
if(path==='/rematch'&&r.phase==='end'&&r.winner!==null){r.votes=r.votes||{};r.votes[p]=1;again(r,now,[0,1,2,3].filter(i=>!r.seats[i].bot));}
if(path==='/emoji'){const allowed=['😂','💔','❤️','🙂','😡'];if(r.phase!=='play')throw 'الإيموجي متاح أثناء اللعب فقط';if(!allowed.includes(q.emoji))throw 'رمز غير مسموح';r.emojis=(r.emojis||[]).filter(e=>now-e.at<2200);if(now-(s.emojiAt||0)<1000)throw 'انتظر قليلاً قبل إرسال رمز آخر';s.emojiAt=now;r.emojis.push({p,emoji:q.emoji,at:now});}
if(path==='/kingpick'&&r.phase==='king'&&p===kingIndex(r)&&!stale('k')){const i=Number(q.i);if(i>=-1&&i<=3)kingPick(r,p,i);}
if(path==='/bid'&&r.phase==='bid'&&r.bids[p]===null&&!stale('b')){const valid=AI.options(r,p).includes(q.n);if(!valid)throw r.round===1?'في أول جارية اختار صفر أو سبعة أو بدون طلب':'الطلب أقل من الحد الإجباري ('+minBid(r.scores[p])+') أو غير مسموح';r.bids[p]=q.n;if(!r.bidStarted){r.bidStarted=true;r.bidBy=p;}check(r);}
if(path==='/play'&&r.phase==='play'&&r.turn===p&&!stale(r.plays.length)){const c=q.card?r.hands[p].find(x=>x.s+x.v===q.card):r.hands[p][q.i],ok=legal(r,p);if(!c||!ok.includes(c))throw 'ممنوع لعب ورقة مخالفة: اتبع النوع المطروح، وإذا لم تملكه العب الكوبي إن كان معك';play(r,p,c);}
if(path==='/hint'){if(!r.solo)throw 'النصيحة في التدريب مع الكمبيوتر فقط';if(r.phase==='bid'&&r.bids[p]===null)return{hint:{bid:AI.bid(r,p,'hard')}};if(r.phase==='play'&&r.turn===p){const c=AI.card(r,p,'hard',12);return{hint:{card:c.s+c.v}};}return{hint:null};}
sync(r,q.code,now);return view(r,p,now);}
// كل لاعب يستلم أوراقه فقط
function view(r,p,now=Date.now()){const on=r.phase!=='lobby',s=r.seats[p],auto=s.auto||0;s.auto=0;
const max=r.phase==='king'?T.king:r.phase==='bid'?T.bid:r.phase==='end'?T.end:T.turn,left=r.phase==='bid'||r.phase==='king'?r.deadline-now:r.phase==='play'&&r.turn>=0?r.due-now:r.phase==='end'&&r.winner===null?T.end-(now-r.endAt):0,ms=Math.max(0,Math.min(max,left));
return{me:p,phase:r.phase,names:r.seats.map(x=>x.name),bots:r.seats.map(x=>!!x.bot),BIDS:r.round===1?[-1,0,7]:BIDS,scores:r.scores,winner:r.winner??null,quick:!!r.quick,solo:!!r.solo,level:withBots(r)?r.level||'mid':null,fast:!!r.fast,game:r.game||0,
conn:r.seats.map(x=>live(x,now)),away:r.seats.map(x=>gone(x,now)),votes:Object.keys(r.votes||{}).map(Number),ready:Object.keys(r.ready||{}).map(Number),chats:(r.chats||[]).filter(c=>now-c.at<3500),emojis:(r.emojis||[]).filter(e=>now-e.at<2200),
target:r.target||TARGET,decider:!!r.target,round:r.round||0,first:r.round===1,bids:r.bids,won:r.won,turn:r.turn,trick:r.trick,evq:r.evq||[],log:r.log||[],bonus:r.bonus||[0,0,0,0],
rev:r.rev,ep:r.ep,did:r.did||0,n:on?r.plays.length:0,recent:on?r.plays.slice(-8):[],tw:on?r.tw:[],ms,max,hold:!!r.hold,auto,
hand:on?r.hands[p]:[],ok:on&&r.phase==='play'&&r.turn===p?legal(r,p).map(c=>r.hands[p].indexOf(c)):[],min:on&&r.round>1?minBid(r.scores[p]):null,
object:on&&challengeOpen(r)&&canObject(r.hands[p]),canChallenge:challengeOpen(r),challenge:r.phase==='bid'?challenge(r,p):null,notice:r.notice||'',noticeAt:r.noticeAt||0,king:kingIndex(r),swap:r.swap||null,kingCards:r.phase==='king'?r.kingCards.map((c,i)=>({c,owner:i})):null,left:r.phase==='bid'||r.phase==='king'?Math.ceil(ms/1000):0};}

// ===== الشبكة =====
// الأصوات: تسجيلات المطوّر فقط. لكل حدث ملفاته وعبارة تظهر معه في الشاشة
const VOICES={
start:[['voice-start-1.mp3','شد روحكم مليح، اللعب توا يبدا!']],
hand:[['voice-start-2.mp3','هاهم ورق التريس!']],
zero:[['voice-zero-1.mp3','أنت اللي طلبت سفر، جاي تلعب ولا تفرج؟']],
bid7:[['voice-zero-2.mp3','خلي الجماعة ما تاكل!']],
firstcut:[['voice-seven-1.mp3','هي شد روحك مليح!']],
ace:[['voice-strong-1.mp3','ارفع راسك وشوف مين نزل!']],
cut2:[['voice-strong-2.mp3','ما هيش لعبة صغار!']],
eat:[['voice-eat-1.mp3','بلعتها يا غالي، صحتين عليك!']],
lose1:[['voice-lose-1.mp3','كول على وجهك!']],
lose2:[['voice-lose-2.mp3','مسكين، رقيت عليك']],
lose3:[['voice-lose-3.mp3','يا حرام، خمسة طارت منك يا مسكين!']],
slow:[['voice-mistake-1.mp3','تهيا العب يا حمار!']],
short:[['voice-mistake-2.mp3','شويتك!']],
trio:[['voice-roundwin-1.mp3','ترقه نرقه!']],
chat:[['voice-chat-1.mp3','ارحمنا يا راجل، ما ناش ناقصين النم!']]};
const VOICE_FILES=new Set(Object.values(VOICES).flat().map(x=>x[0]));
let page=null;const html=()=>{if(page&&!process.env.DEV)return page;const raw=fs.readFileSync(__dirname+'/index.html');page={raw,gz:zlib.gzipSync(raw,{level:9}),tag:'"'+crypto.createHash('sha1').update(raw).digest('hex').slice(0,16)+'"'};return page;};
function file(res,f,type){fs.readFile(__dirname+'/'+f,(e,d)=>{if(e){res.writeHead(404);return res.end();}res.writeHead(200,{'content-type':type,'content-length':d.length,'cache-control':'max-age=86400'});res.end(d);});}
function getReq(req,res){const u=req.url.split('?')[0];
if(u==='/assets.json'){const out={};for(const [ev,list] of Object.entries(VOICES)){const ok=list.filter(([f])=>fs.existsSync(__dirname+'/'+f)).map(([f,t])=>({f,t}));if(ok.length)out[ev]=ok;}
res.writeHead(200,{'content-type':'application/json; charset=utf-8','cache-control':'no-cache'});return res.end(JSON.stringify(out));}
if(u.startsWith('/asset/')){let f='';try{f=decodeURIComponent(u.slice(7));}catch(e){}if(!VOICE_FILES.has(f)){res.writeHead(404);return res.end();}return file(res,f,'audio/mpeg');}
if(u==='/manifest.json'){res.writeHead(200,{'content-type':'application/manifest+json; charset=utf-8'});return res.end(JSON.stringify({name:'طرنيب ليبيا',short_name:'طرنيب ليبيا',lang:'ar',dir:'rtl',start_url:'/',display:'standalone',orientation:'portrait',background_color:'#0b2a1e',theme_color:'#0b2a1e',icons:[{src:'/icon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'}]}));}
if(u==='/icon.svg'){res.writeHead(200,{'content-type':'image/svg+xml','cache-control':'max-age=86400'});return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" rx="96" fill="#0f4a33"/><rect x="40" y="40" width="432" height="432" rx="70" fill="none" stroke="#f2c14e" stroke-width="14"/><path d="M256 400C120 300 100 230 130 180C165 125 235 135 256 190C277 135 347 125 382 180C412 230 392 300 256 400Z" fill="#c9283a"/></svg>');}
if(u==='/music.mp3')return file(res,'music.mp3','audio/mpeg');
if(u==='/health'){res.writeHead(200,{'content-type':'text/plain'});return res.end('ok '+rooms.size);}
const h=html();if(req.headers['if-none-match']===h.tag){res.writeHead(304);return res.end();}
const gz=/\bgzip\b/.test(req.headers['accept-encoding']||'');res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-cache',etag:h.tag,vary:'accept-encoding',...(gz?{'content-encoding':'gzip'}:{})});res.end(gz?h.gz:h.raw);}
// /state ينتظر لين يصير تغيير (أقصى 20 ثانية)، فالحركة توصل للأربعة في نفس اللحظة بدل كل 600ms
function waitState(q,res,send){const r=rooms.get(q.code);if(!r)return send(400,{error:'الكود غير صحيح'});const p=r.seats.findIndex(s=>s.token&&s.token===q.token);if(p<0)return send(400,{error:'لست في هذه الطاولة'});
const s=r.seats[p];s.seen=r.used=Date.now();
if(!(q.ep===r.ep&&q.rev===r.rev))return send(200,api('/state',q));
let done=false;const fire=()=>{if(done)return;done=true;clearTimeout(t);const x=rooms.get(q.code);if(!x)return send(400,{error:'الكود غير صحيح'});try{send(200,api('/state',q));}catch(e){send(400,{error:typeof e==='string'?e:'طلب غير صالح'});}};
const t=setTimeout(fire,20000);const list=waiters.get(q.code)||[];list.push(fire);waiters.set(q.code,list);res.on('close',()=>{done=true;clearTimeout(t);});
// اللاعب اللي مستني متصل، ونحدثوا آخر ظهور له كل شوية
const keep=setInterval(()=>{if(done)return clearInterval(keep);s.seen=Date.now();},3000);}
const NEEDS=new Set(['/create','/join','/quick','/ping','/invite']);
const server=http.createServer(async(req,res)=>{
if(req.method!=='POST'){if(ACC.get)try{if(await ACC.get(req,res))return;}catch(e){console.error(e.message);res.writeHead(503);return res.end();}return getReq(req,res);}
const path=req.url.split('?')[0],max=path==='/account/photo'?60000:path==='/account/guest'?12000:path.startsWith('/a')?6000:1000;
let parts=[],size=0;req.on('data',d=>{size+=d.length;if(size>max)return req.destroy();parts.push(d);});
req.on('end',async()=>{let sent=false;const send=(code,out)=>{if(sent||res.writableEnded)return;sent=true;res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(out));};
let out,code=200;try{const body=Buffer.concat(parts).toString('utf8');
if(path==='/auth/facebook/delete')out=await ACC.fbDelete(body,req);
else{const q=JSON.parse(body||'{}');if(!q||typeof q!=='object')throw 'طلب غير صالح';
if(path.startsWith('/account/'))out=ACC.handle?await ACC.handle(path,q,req,res):{on:false,why:'ملف accounts.js ناقص في GitHub'};
else{let u=null;if(ACC.on){
if(NEEDS.has(path)){u=await Promise.race([ACC.session(req),new Promise(r=>setTimeout(r,5000,null))]).catch(()=>null);if(u&&path==='/ping')u={...u,friends:(await ACC.friendsOf(u.id).catch(()=>[])).map(f=>f.code)};}
if(path==='/top'){out={list:await ACC.top(q.period)};}
else if(/^\d{6}$/.test(q.code)&&!rooms.has(q.code))await restore(q.code);}
if(!out&&path==='/state'&&q.wait===true)return waitState(q,res,send);
if(!out)out=api(path,q,u);}}}
catch(e){code=400;if(typeof e!=='string'){if(e.net||e.code){console.error(path,e.message);code=503;}else if(!(e instanceof SyntaxError))console.error(path,e.stack);}out={error:typeof e==='string'?e:code===503?'الحفظ متوقف مؤقتاً، جرب بعد شوية':'طلب غير صالح'};}
send(code,out);});});
server.keepAliveTimeout=65000;server.headersTimeout=66000;server.requestTimeout=30000;
server.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
setInterval(tick,100);
// ===== حفظ الطاولات: المباراة ترجع بعد إعادة تشغيل الخادم =====
const saved=new Map(),restoring=new Map();
async function snapshot(){for(const [code,r] of rooms){const m=mark(r);if(saved.get(code)===m)continue;if(!await ACC.saveRoom(code,JSON.stringify({...r,sig:null,at:Date.now()}))){rooms.delete(code);saved.delete(code);continue;}saved.set(code,m);}
for(const code of saved.keys())if(!rooms.has(code)){saved.delete(code);await ACC.dropRoom(code);}}
function restore(code){if(!restoring.has(code))restoring.set(code,ACC.loadRoom(code).then(r=>{if(!r||rooms.has(code))return;shift(r,Date.now()-r.at);r.used=Date.now();for(const s of r.seats)if(!s.bot)s.seen=Date.now();
// الأوراق لازم تكون نفس الكائنات في اليد وفي أوراق الكينغ
if(r.kingCards)r.kingCards=r.kingCards.map(c=>r.hands.flat().find(x=>x.s===c.s&&x.v===c.v)||c);
for(const t of r.trick||[])t.c={...t.c};r.rev=(r.rev||0)+1;rooms.set(code,r);}).finally(()=>restoring.delete(code)));return restoring.get(code);}
if(ACC.on){ACC.onMerge((a,b)=>{for(const r of rooms.values())for(const s of r.seats)if(s.uid===a)s.uid=b;});
Promise.resolve(ACC.boot()).then(()=>console.log('الحسابات شغالة'),e=>console.error('قاعدة البيانات:',e.message));
let snapping=null;const snap=()=>snapping||(snapping=snapshot().catch(e=>console.error('rooms:',e.message)).finally(()=>{snapping=null;}));
setInterval(snap,2000);
let closing=false;for(const sig of ['SIGTERM','SIGINT'])process.on(sig,async()=>{if(closing)return;closing=true;setTimeout(()=>process.exit(1),20000).unref();if(snapping)await snapping;await snap();for(let i=0;i<10&&ACC.pending();i++){await ACC.flush();if(ACC.pending())await new Promise(r=>setTimeout(r,1000));}process.exit(0);});}
