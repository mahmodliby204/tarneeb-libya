// خادم طرنيب ليبيا: بدون أي مكتبات خارجية
const http=require('http'),fs=require('fs'),crypto=require('crypto');
const SUITS=['♥','♠','♦','♣'],RANKS=['2','3','4','5','6','7','8','9','10','J','Q','K','A'],BIDS=[0,2,3,4,5,7,8];
// الحسابات اختيارية: بدون DATABASE_URL أو بدون الملف تشتغل اللعبة مثل قبل
let ACC={on:false};try{ACC=require('./accounts.js');}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;console.error('accounts.js غير موجود، الحسابات مطفية');}
const rooms=new Map();
// لوحة الترتيب: من مباريات المربوعات (4 بشر) فقط. تُحفظ في ملف، وتتصفر عند نشر نسخة جديدة على استضافة بدون قرص دائم
const SCORES=__dirname+'/scores.json';let board=[];try{board=JSON.parse(fs.readFileSync(SCORES,'utf8'));}catch(e){}
function record(r){if(r.solo)return;const t=Date.now();r.seats.forEach((s,p)=>{if(!s.bot)board.push({n:s.name,pts:Math.max(0,r.scores[p]),w:r.winner===p?1:0,t});});board=board.slice(-5000);fs.writeFile(SCORES,JSON.stringify(board),()=>{});}
function topList(period){const from=period==='week'?Date.now()-7*864e5:period==='month'?Date.now()-30*864e5:0,m=new Map();
for(const x of board){if(x.t<from)continue;const a=m.get(x.n)||{n:x.n,pts:0,w:0,g:0};a.pts+=x.pts;a.w+=x.w;a.g++;m.set(x.n,a);}
return [...m.values()].sort((a,b)=>b.pts-a.pts||b.w-a.w).slice(0,10);}
function begin(r){r.mid=crypto.randomUUID();r.game=(r.game||0)+1;r.votes={};r.chats=[];r.scores=[0,0,0,0];r.winner=null;r.target=null;r.round=1;r.starter=-1;deal(r);ev(r,'start');}
function deal(r,starter=null){r.trioDone=false;r.cutDone=false;r.gone=[];r.streak=null;if(starter===null)starter=((r.starter??-1)+1)%4;r.starter=starter;const d=SUITS.flatMap(s=>RANKS.map((x,v)=>({s,r:x,v})));
for(let i=d.length-1;i>0;i--){const j=crypto.randomInt(i+1);[d[i],d[j]]=[d[j],d[i]];}
Object.assign(r,{hands:[0,1,2,3].map(p=>d.slice(p*13,p*13+13).sort((a,b)=>SUITS.indexOf(a.s)-SUITS.indexOf(b.s)||b.v-a.v)),
phase:'bid',bids:null,deadline:Date.now()+30000,trick:[],won:[0,0,0,0],turn:starter,broken:false,wait:0,emojis:[],bidStarted:false});
const k=kingIndex(r);
if(k<0){startBidding(r);return;}
r.kingCards=[d[0],d[13],d[26],d[39]];r.phase='king';r.deadline=Date.now()+15000;r.bids=[null,null,null,null];
if(r.seats[k].bot){const val=c=>(c.s==='♥'?100:0)+c.v;let b=k;r.kingCards.forEach((c,i)=>{if(val(c)>val(r.kingCards[b]))b=i;});kingSwap(r,k,b);startBidding(r);}}
const TARGET=21;
function minBid(score){return score>=20?5:score>=16?4:score>=11?3:2;}
function kingIndex(r){if(!r.scores)return -1;const m=Math.max(...r.scores);return m>0&&r.scores.filter(x=>x===m).length===1?r.scores.indexOf(m):-1;}
// ميزة الكينغ: أول ورقة لكل لاعب تُكشف، وللكينغ اختيار واحدة مرة واحدة في الجارية ليبدلها بورقته الأصلية
const sortHand=h=>h.sort((a,b)=>SUITS.indexOf(a.s)-SUITS.indexOf(b.s)||b.v-a.v);
function kingSwap(r,k,i){const own=r.kingCards[k],got=r.kingCards[i];if(i===k||!got)return;
r.hands[k]=sortHand(r.hands[k].filter(c=>c!==own).concat(got));r.hands[i]=sortHand(r.hands[i].filter(c=>c!==got).concat(own));}
function startBidding(r){r.phase='bid';r.deadline=Date.now()+30000;
r.bids=r.seats.map((s,p)=>s.bot?(r.round===1?botFirst(r.hands[p]):botBid(r.hands[p],r.scores?.[p]||0)):null);r.kingCards=null;check(r);}
// الكمبيوتر يقدّر لمّاته من أوراقه، ويقدر يطلب صفر إذا كانت ضعيفة
function estimate(h){let t=0;for(const s of SUITS){const c=h.filter(x=>x.s===s),has=v=>c.some(x=>x.v===v);
if(has(12))t+=1;if(has(11)&&c.length>1)t+=.75;if(has(10)&&c.length>2)t+=.5;
if(s==='♥'){if(has(9)&&c.length>3)t+=.4;t+=Math.max(0,c.length-3)*.9;}}return t;}
const veryWeak=h=>!h.some(c=>c.v===12||(c.s==='♥'&&c.v>=8))&&h.filter(c=>c.s==='♥').length<=3&&SUITS.every(s=>{const c=h.filter(x=>x.s===s);return !c.length||c.some(x=>x.v<=4);});
function botBid(h,score=0){const t=estimate(h),min=minBid(score);if(veryWeak(h))return 0;
return BIDS.filter(b=>b>=min&&b<=Math.max(min,Math.round(t))).pop()||min;}
function botFirst(h){return veryWeak(h)?0:estimate(h)>=7.3?7:-1;}
// اختيار ورقة الكمبيوتر: يعتمد على طلبه وعلى الأوراق التي نزلت (معلومات مكشوفة للجميع فقط)
function botCard(r,p){const l=[...legal(r,p)],bid=r.bids[p],low=(a,b)=>(a.s==='♥')-(b.s==='♥')||a.v-b.v;l.sort(low);
const avoid=bid===0,need=bid===-1?13:bid-r.won[p];
const master=c=>{for(let v=c.v+1;v<13;v++){if(!(r.gone||[]).includes(c.s+v)&&!r.hands[p].some(x=>x.s===c.s&&x.v===v))return false;}return true;};
if(!r.trick.length){if(avoid)return l[0];
if(need>0){const m=l.filter(c=>c.s!=='♥'&&master(c));if(m.length)return m[0];const tr=l.filter(c=>c.s==='♥'&&master(c));if(tr.length&&need>=2)return tr[0];}
return l[0];}
const top=power(r,best(r).c),over=l.filter(c=>power(r,c)>top).sort((a,b)=>power(r,a)-power(r,b)),under=l.filter(c=>power(r,c)<=top);
const last=r.trick.length===3;
if(avoid){if(under.length){return under.sort((a,b)=>(b.s==='♥')-(a.s==='♥')||b.v-a.v)[0];}return last?over[over.length-1]:over[0];}
if(need>0&&over.length){if(last)return over[0];const sure=over.find(master);return sure||over[over.length-1];}
return under.length?under.sort(low)[0]:l[0];}
// النقاط: نجاح الطلب +الطلب، الفشل -الطلب. التوزيعة الأولى: عدد اللمّات
function score(r){r.phase='end';r.endAt=Date.now();r.bids.forEach((b,p)=>{if(b>0&&r.won[p]===b-1)ev(r,'short');});r.scores=r.scores.map((x,p)=>x+(r.round===1?(r.bids[p]===-1?r.won[p]:r.bids[p]===0?(r.won[p]===0?5:-5):r.won[p]>=7?14:-14):(r.bids[p]===0?(r.won[p]===0?5:-5):r.bids[p]===7?(r.won[p]>=7?14:-14):r.bids[p]===8?(r.won[p]>=8?16:-16):(r.won[p]>=r.bids[p]?r.bids[p]:-r.bids[p]))));
const top=Math.max(...r.scores),tie=r.scores.filter(x=>x===top).length>1;if(top>=TARGET&&tie&&!r.target)r.target=31;const T=r.target||TARGET;if(top>=T&&!tie){r.winner=r.scores.indexOf(top);record(r);}saveProgress(r);}
// حفظ نتيجة الجولة والمباراة لكل لاعب عنده حساب (محسوبة من الخادم)
function saveProgress(r){if(!ACC.on)return;r.seats.forEach((s,p)=>{if(s.bot||!s.uid)return;const b=r.bids[p],w=r.won[p],ev=[{key:r.mid+':'+r.round,kind:'round',data:{b:b===0?+(w===0):+(b>0&&w>=b),z:+(b===0&&w===0),t:w}}];
if(r.winner!==null)ev.push({key:r.mid,kind:'match',data:{solo:!!r.solo,place:r.scores.filter(x=>x>r.scores[p]).length+1,win:r.winner===p,score:r.scores[p],me:p,w:r.winner,p:r.seats.map((x,i)=>[x.name,r.scores[i]])}});ACC.save(s.uid,ev);});}
// انتهت مهلة الطلب: الجولة الأولى بدون طلب، وبعدها رقم عشوائي لا يقل عن الحد الأدنى للاعب
function timeoutBid(r,p){if(r.round===1)return -1;const ok=BIDS.filter(n=>n>0&&n>=minBid(r.scores?.[p]||0));return ok[crypto.randomInt(ok.length)];}
const check=r=>{if(r.bids.every(b=>b!==null)){ r.phase='play';r.wait=Date.now()+450;if(r.bids.includes(0))ev(r,'zero');if(r.bids.includes(7))ev(r,'bid7');}};
// إلزامية اتباع النوع: نفس النوع أولاً؛ وإذا نفد من يد اللاعب فالكوبي فقط إن كان يملكه؛ وإلا أي ورقة.
function legal(r,p){const h=r.hands[p];if(r.trick.length){const same=h.filter(c=>c.s===r.trick[0].c.s);if(same.length)return same;const trump=h.filter(c=>c.s==='♥');return trump.length?trump:h;}
if(!r.broken){const o=h.filter(c=>c.s!=='♥');if(o.length)return o;}return h;}
const power=(r,c)=>c.s==='♥'?100+c.v:c.s===r.trick[0].c.s?c.v:-1;
const best=r=>r.trick.reduce((a,b)=>power(r,b.c)>power(r,a.c)?b:a);
const canObject=h=>{const k=h.filter(c=>c.s==='♥');return SUITS.some(s=>h.filter(c=>c.s===s).length>=7)||k.length===0||(k.length===1&&k[0].r==='K');};
const challengeOpen=r=>r.phase==='bid'&&!r.bidStarted;
// أحداث الصوت: تُرسل للعميل عبر الحالة، ويتم تشغيل كل حدث مرة واحدة فقط
function ev(r,n){r.eid=(r.eid||0)+1;r.evq=(r.evq||[]).concat({id:r.eid,n,t:Date.now()}).slice(-8);}
function play(r,p,c){
if(r.trick.length){const lead=r.trick[0].c.s,b=best(r).c,last=r.trick[r.trick.length-1].c;
if(c.s===lead&&lead!=='♥'&&b.s===lead&&c.v>b.v)ev(r,'lose2');
if(c.s==='♥'&&lead!=='♥'){if(!r.cutDone){r.cutDone=true;ev(r,'firstcut');}if(last.s==='♥')ev(r,'cut2');}}
if(c.r==='A')ev(r,'ace');else if(c.r==='K')ev(r,'hand');
(r.gone=r.gone||[]).push(c.s+c.v);r.hands[p].splice(r.hands[p].indexOf(c),1);r.trick.push({p,c});if(c.s==='♥')r.broken=true;
if(r.trick.length===4){r.turn=-1;r.wait=Date.now()+900;}else{r.turn=(p+1)%4;r.wait=Date.now()+450;}}
// ساعة اللعبة: المؤقت، جمع اللمّة، ودور الكمبيوتر
setInterval(()=>{const now=Date.now();for(const [code,r] of rooms){
if(now-r.used>36e5){rooms.delete(code);continue;}
if(r.quick&&r.phase==='lobby'){r.seats=r.seats.filter(s=>now-s.seen<8000);if(!r.seats.length)rooms.delete(code);else if(r.seats.length===4)begin(r);continue;}
if(r.phase==='king'&&now>r.deadline)startBidding(r);
if(r.phase==='bid'&&now>r.deadline){r.bids=r.bids.map((b,p)=>b??timeoutBid(r,p));check(r);}
if(r.phase==='end'&&r.winner===null&&now-r.endAt>1500){r.round++;deal(r);continue;}
if(r.phase!=='play'||now<r.wait)continue;
if(r.trick.length===4){const w=best(r).p,A=r.trick.find(t=>t.c.s==='♥'&&t.c.r==='A'),K=r.trick.find(t=>t.c.s==='♥'&&t.c.r==='K');
const lead=r.trick[0].c.s,bc=best(r).c,hearts=r.trick.filter(t=>t.c.s==='♥').length;
if(A&&K){r.scores[A.p]+=5;r.scores[K.p]-=5;ev(r,'lose3');}
if(bc.s==='♥'&&lead!=='♥'&&(r.won.reduce((a,b)=>a+b,0)<2||r.trick.some(t=>t.c.s!=='♥'&&(t.c.r==='A'||t.c.r==='K'))))ev(r,'lose1');
if(hearts>=3&&!r.trioDone){r.trioDone=true;ev(r,'trio');}
if(r.bids[w]===0)ev(r,'eat');
if(r.streak&&r.streak.p===w)r.streak.n++;else r.streak={p:w,n:1};if(r.streak.n===3)ev(r,'chat');
r.won[w]++;r.trick=[];r.turn=w;r.wait=now+450;if(!r.hands[w].length)score(r);continue;}
const s=r.seats[r.turn],key=r.round+':'+r.turn+':'+r.hands[r.turn].length;if(r.key!==key){r.key=key;r.due=now+30000;r.turnAt=now;}if(!s.bot&&r.slowKey!==key&&now-r.turnAt>10000){r.slowKey=key;ev(r,'slow');}
// الكمبيوتر يلعب أيضاً عن اللاعب المنقطع أكثر من 30 ثانية
if(s.bot||now>r.due||now-s.seen>30000)play(r,r.turn,botCard(r,r.turn));}},200);
const clean=n=>String(n||'لاعب').replace(/[<>&"']/g,'').slice(0,15);
const person=(n,u)=>({name:clean(n),token:crypto.randomUUID(),seen:Date.now(),bot:false,uid:u?.id});
// نفس الحساب من جهاز ثاني يرجع لنفس الكرسي، وما ياخذش كرسيين
const mySeat=(r,u)=>u&&r.seats.find(s=>s.uid===u.id);
function newCode(){let c;do c=String(crypto.randomInt(100000,999999));while(rooms.has(c));return c;}
// الحضور والأصدقاء: المعرّف السري يبقى على الجهاز، والكود العام مشتق منه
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
function api(path,q,u){
if(path==='/ping'||path==='/invite')return social(path,q,u);
if(path==='/top')return{list:topList(q.period)};
if(path==='/quick'){for(const [code,r] of rooms)if(r.quick&&r.phase==='lobby'&&mySeat(r,u)){mySeat(r,u).seen=Date.now();return{code,token:mySeat(r,u).token};}
const s=person(q.name,u);for(const [code,r] of rooms)if(r.quick&&r.phase==='lobby'&&r.seats.length<4){r.seats.push(s);r.used=Date.now();return{code,token:s.token};}
if(rooms.size>500)throw 'الخادم ممتلئ';const code=newCode();rooms.set(code,{seats:[s],phase:'lobby',used:Date.now(),quick:true});return{code,token:s.token};}
if(path==='/create'){if(rooms.size>500)throw 'الخادم ممتلئ';const code=newCode(),s=person(q.name,u);
rooms.set(code,{seats:[s],phase:'lobby',used:Date.now(),solo:q.solo===true});return{code,token:s.token};}
const r=rooms.get(q.code);if(!r)throw 'الكود غير صحيح';
if(path==='/join'){const old=mySeat(r,u);if(old){old.seen=Date.now();return{code:q.code,token:old.token};}if(r.phase!=='lobby'||r.seats.length>3)throw 'الطاولة ممتلئة أو بدأت';const s=person(q.name,u);r.seats.push(s);return{code:q.code,token:s.token};}
const p=r.seats.findIndex(s=>s.token===q.token);if(p<0)throw 'لست في هذه الطاولة';
r.seats[p].seen=r.used=Date.now();
if(path==='/start'&&p===0&&(r.phase==='lobby'||r.phase==='end')){if(!r.solo&&r.seats.length<4)throw 'لازم 4 لاعبين حقيقيين لبدء المباراة';while(r.seats.length<4)r.seats.push({name:'كمبيوتر '+r.seats.length,bot:true});if(r.phase==='lobby'||r.winner!==null){r.mid=crypto.randomUUID();r.scores=[0,0,0,0];r.winner=null;r.target=null;r.round=0;r.starter=-1;}r.round++;deal(r);if(r.round===1)ev(r,'start');}
if(path==='/object'){if(!challengeOpen(r))throw 'الطعن متاح في بداية الجارية فقط وقبل الطلبات';if(!canObject(r.hands[p]))throw 'لا تتوفر شروط الطعن';r.notice='لقد طعن '+r.seats[p].name+' في الجارية';r.noticeAt=Date.now();deal(r,(p+1)%4);}
if(path==='/chat'&&r.phase!=='lobby'){const i=Number(q.i),now=Date.now();if(!Number.isInteger(i)||i<0||i>7)throw 'عبارة غير مسموحة';if(now-(r.seats[p].chatAt||0)<3000)throw 'استنى شوية قبل رسالة ثانية';r.seats[p].chatAt=now;r.chats=(r.chats||[]).filter(c=>c.p!==p).concat({p,i,at:now});}
if(path==='/rematch'&&r.phase==='end'&&r.winner!==null){r.votes=r.votes||{};r.votes[p]=1;const now=Date.now();if(r.seats.every((s,i)=>s.bot||r.votes[i]||now-s.seen>15000))begin(r);}
if(path==='/emoji'){const allowed=['😂','💔','❤️','🙂','😡'];if(r.phase!=='play')throw 'الإيموجي متاح أثناء اللعب فقط';if(!allowed.includes(q.emoji))throw 'رمز غير مسموح';const now=Date.now();r.emojis=(r.emojis||[]).filter(e=>now-e.at<2200);if(now-(r.seats[p].emojiAt||0)<1000)throw 'انتظر قليلاً قبل إرسال رمز آخر';r.seats[p].emojiAt=now;r.emojis.push({p,emoji:q.emoji,at:now});}
if(path==='/kingpick'&&r.phase==='king'&&p===kingIndex(r)){const i=Number(q.i);if(i>=-1&&i<=3){if(i>=0){kingSwap(r,p,i);r.notice='الكينغ '+r.seats[p].name+' أخذ ورقة من الأربع الأولى واستبدلها';r.noticeAt=Date.now();}startBidding(r);}}
if(path==='/bid'&&r.phase==='bid'&&r.bids[p]===null){const sc=r.scores?.[p]||0;const valid=r.round===1?[-1,0,7].includes(q.n):((q.n===0)||(BIDS.includes(q.n)&&q.n>=minBid(sc)));if(!valid)throw r.round===1?'في أول جارية اختار صفر أو سبعة أو بدون طلب':'الطلب أقل من الحد الإجباري أو غير مسموح';r.bids[p]=q.n;r.bidStarted=true;check(r);}
if(path==='/play'&&r.phase==='play'&&r.turn===p){const c=r.hands[p]?.[q.i];const allowed=legal(r,p);if(!c||!allowed.includes(c))throw 'ممنوع لعب ورقة مخالفة: اتبع النوع المطروح، وإذا لم تملكه العب الكوبي إن كان معك';play(r,p,c);}
const started=r.phase!=='lobby';
// كل لاعب يستلم أوراقه فقط
return{me:p,phase:r.phase,names:r.seats.map(s=>s.name),BIDS:r.round===1?[-1,0,7]:BIDS,scores:r.scores,winner:r.winner,quick:!!r.quick,solo:!!r.solo,game:r.game||0,conn:r.seats.map(s=>s.bot||Date.now()-s.seen<6000),votes:Object.keys(r.votes||{}).map(Number),chats:(r.chats||[]).filter(c=>Date.now()-c.at<3500),target:r.target||TARGET,round:r.round,first:r.round===1,bids:r.bids,won:r.won,turn:r.turn,trick:r.trick,evq:r.evq||[],
hand:started?r.hands[p]:[],ok:started&&r.turn===p?legal(r,p).map(c=>r.hands[p].indexOf(c)):[],
object:challengeOpen(r)&&canObject(r.hands[p]),canChallenge:challengeOpen(r),notice:r.notice||'',noticeAt:r.noticeAt||0,king:kingIndex(r),emojis:(r.emojis||[]).filter(e=>Date.now()-e.at<2200),kingCards:r.phase==='king'?r.kingCards.map((c,i)=>({c,owner:i})):null,left:(r.phase==='bid'||r.phase==='king')?Math.ceil((r.deadline-Date.now())/1000):0};}
http.createServer(async(req,res)=>{
if(req.method!=='POST'){
if(ACC.get)try{if(await ACC.get(req,res))return;}catch(e){console.error(e.message);res.writeHead(503);return res.end();}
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
if(req.url==='/assets.json'){const out={};for(const [ev,list] of Object.entries(VOICES)){const ok=list.filter(([f])=>fs.existsSync(__dirname+'/'+f)).map(([f,t])=>({f,t}));if(ok.length)out[ev]=ok;}
res.writeHead(200,{'content-type':'application/json; charset=utf-8','cache-control':'no-cache'});return res.end(JSON.stringify(out));}
if(req.url.startsWith('/asset/')){let f='';try{f=decodeURIComponent(req.url.slice(7));}catch(e){}if(!VOICE_FILES.has(f)){res.writeHead(404);return res.end();}
return fs.readFile(__dirname+'/'+f,(e,d)=>{if(e){res.writeHead(404);return res.end();}res.writeHead(200,{'content-type':'audio/mpeg','content-length':d.length,'cache-control':'max-age=86400'});res.end(d);});}
if(req.url==='/manifest.json'){res.writeHead(200,{'content-type':'application/manifest+json; charset=utf-8'});return res.end(JSON.stringify({name:'طرنيب ليبيا',short_name:'طرنيب ليبيا',lang:'ar',dir:'rtl',start_url:'/',display:'standalone',orientation:'portrait',background_color:'#06140f',theme_color:'#06140f',icons:[{src:'/icon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'}]}));}
if(req.url==='/icon.svg'){res.writeHead(200,{'content-type':'image/svg+xml'});return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" rx="96" fill="#0f4a33"/><rect x="40" y="40" width="432" height="432" rx="70" fill="none" stroke="#f2c14e" stroke-width="14"/><path d="M256 400C120 300 100 230 130 180C165 125 235 135 256 190C277 135 347 125 382 180C412 230 392 300 256 400Z" fill="#c9283a"/></svg>');}
if(req.url==='/music.mp3'){return fs.readFile(__dirname+'/music.mp3',(e,d)=>{if(e){res.writeHead(404);return res.end();}
res.writeHead(200,{'content-type':'audio/mpeg','content-length':d.length,'cache-control':'max-age=86400'});res.end(d);});}
res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(__dirname+'/index.html'));}
const path=req.url.split('?')[0],max=path==='/account/photo'?60000:path==='/account/guest'?12000:path.startsWith('/a')?6000:1000;
let parts=[],size=0;req.on('data',d=>{size+=d.length;if(size>max)return req.destroy();parts.push(d);});
req.on('end',async()=>{let out,code=200;try{const body=Buffer.concat(parts).toString('utf8');
if(path==='/auth/facebook/delete')out=await ACC.fbDelete(body,req);
else{const q=JSON.parse(body||'{}');
if(path.startsWith('/account/'))out=ACC.handle?await ACC.handle(path,q,req,res):{on:false};
else{let u=null;if(ACC.on){
if(NEEDS.has(path)){u=await Promise.race([ACC.session(req),new Promise(r=>setTimeout(r,5000,null))]).catch(()=>null);if(u&&path==='/ping')u={...u,friends:(await ACC.friendsOf(u.id).catch(()=>[])).map(f=>f.code)};}
if(path==='/top'){out={list:await ACC.top(q.period)};}
else if(/^\d{6}$/.test(q.code)&&!rooms.has(q.code))await restore(q.code);}
if(!out)out=api(path,q,u);}}}
catch(e){code=400;if(typeof e!=='string'){if(e.net||e.code){console.error(path,e.message);code=503;}else if(!(e instanceof SyntaxError))console.error(path,e.stack);}out={error:typeof e==='string'?e:code===503?'الحفظ متوقف مؤقتاً، جرب بعد شوية':'طلب غير صالح'};}
res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(out));});
}).listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
const NEEDS=new Set(['/create','/join','/quick','/ping','/invite']);
// ===== حفظ الطاولات: المباراة ترجع بعد إعادة تشغيل الخادم =====
const saved=new Map(),restoring=new Map();
const mark=r=>[r.phase,r.round,r.mid,r.turn,r.trick?.length,r.gone?.length,r.bids?.join(),r.seats.map(s=>s.token).join(),r.scores?.join(),Object.keys(r.votes||{}).join(),r.eid].join('|');
async function snapshot(){for(const [code,r] of rooms){const m=mark(r);if(saved.get(code)===m)continue;if(!await ACC.saveRoom(code,JSON.stringify({...r,at:Date.now()}))){rooms.delete(code);saved.delete(code);continue;}saved.set(code,m);}
for(const code of saved.keys())if(!rooms.has(code)){saved.delete(code);await ACC.dropRoom(code);}}
function restore(code){if(!restoring.has(code))restoring.set(code,ACC.loadRoom(code).then(r=>{if(!r||rooms.has(code))return;const d=Date.now()-r.at;for(const k of ['deadline','wait','due','turnAt','endAt'])if(r[k])r[k]+=d;r.used=Date.now();for(const s of r.seats)if(!s.bot)s.seen=Date.now();
if(r.kingCards)r.kingCards=r.kingCards.map(c=>r.hands.flat().find(x=>x.s===c.s&&x.v===c.v)||c);rooms.set(code,r);}).finally(()=>restoring.delete(code)));return restoring.get(code);}
if(ACC.on){ACC.onMerge((a,b)=>{for(const r of rooms.values())for(const s of r.seats)if(s.uid===a)s.uid=b;});
Promise.resolve(ACC.boot()).then(()=>console.log('الحسابات شغالة'),e=>console.error('قاعدة البيانات:',e.message));
let snapping=null;const snap=()=>snapping||(snapping=snapshot().catch(e=>console.error('rooms:',e.message)).finally(()=>{snapping=null;}));
setInterval(snap,2000);
let closing=false;for(const sig of ['SIGTERM','SIGINT'])process.on(sig,async()=>{if(closing)return;closing=true;setTimeout(()=>process.exit(1),20000).unref();if(snapping)await snapping;await snap();for(let i=0;i<10&&ACC.pending();i++){await ACC.flush();if(ACC.pending())await new Promise(r=>setTimeout(r,1000));}process.exit(0);});}
