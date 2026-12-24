// حسابات طرنيب ليبيا: PostgreSQL + جلسات + بريد + Google + Facebook. بدون أي مكتبات خارجية.
// كل التقدم يُحسب هنا من نتائج الخادم، ولا يُقبل من الجهاز.
const net=require('net'),tls=require('tls'),crypto=require('crypto');
const E=process.env,sha=x=>crypto.createHash('sha256').update(x).digest('hex');
// ===== عميل PostgreSQL صغير (بروتوكول 3.0، TLS، SCRAM-SHA-256) =====
class Conn{
constructor(cfg){this.cfg=cfg;this.buf=Buffer.alloc(0);this.dead=false;this.job=null;}
connect(){return new Promise((ok,no)=>{const c=this.cfg;let done=false;const fail=e=>{this.dead=true;if(!done){done=true;clearTimeout(tm);no(e);}this.end(e);};
const tm=setTimeout(()=>fail(netErr('انتهت مهلة الاتصال بقاعدة البيانات')),8000);
const ready=()=>{if(!done){done=true;clearTimeout(tm);ok(this);}};
const start=s=>{this.s=s;s.on('data',d=>{try{this.data(d);}catch(e){fail(e);}});s.on('error',e=>fail(netErr(e.message)));s.on('close',()=>fail(netErr('انقطع الاتصال بقاعدة البيانات')));
const p=Buffer.from('user\0'+c.user+'\0database\0'+c.db+'\0client_encoding\0UTF8\0\0'),h=Buffer.alloc(8);h.writeInt32BE(p.length+8,0);h.writeInt32BE(196608,4);s.write(Buffer.concat([h,p]));};
this.onReady=ready;this.onFail=fail;
const raw=net.connect(c.port,c.host);raw.setNoDelay(true);raw.setKeepAlive(true);raw.once('error',e=>fail(netErr(e.message)));
raw.once('connect',()=>{const q=Buffer.alloc(8);q.writeInt32BE(8,0);q.writeInt32BE(80877103,4);raw.write(q);
raw.once('data',d=>{if(d.length!==1)return fail(new Error('رد غير متوقع من قاعدة البيانات'));
if(d[0]===83){const s=tls.connect({socket:raw,servername:net.isIP(c.host)?undefined:c.host,rejectUnauthorized:c.verify});s.once('error',e=>fail(netErr(e.message)));s.once('secureConnect',()=>start(s));}
else if(c.verify)fail(new Error('قاعدة البيانات لا تدعم اتصالاً مشفراً'));else start(raw);});});});}
send(t,b=Buffer.alloc(0)){const h=Buffer.alloc(5);h.write(t,0);h.writeInt32BE(b.length+4,1);return Buffer.concat([h,b]);}
data(d){this.buf=this.buf.length?Buffer.concat([this.buf,d]):d;let o=0;while(this.buf.length-o>=5){const n=this.buf.readInt32BE(o+1);if(this.buf.length-o<n+1)break;this.msg(String.fromCharCode(this.buf[o]),this.buf.subarray(o+5,o+n+1));o+=n+1;}this.buf=this.buf.subarray(o);}
msg(t,b){const j=this.job;
if(t==='R')return this.auth(b.readInt32BE(0),b.subarray(4));
if(t==='E'){const e={};let i=0;while(b[i]){const z=b.indexOf(0,i+1);e[String.fromCharCode(b[i])]=b.toString('utf8',i+1,z);i=z+1;}const err=Object.assign(new Error(e.M),{code:e.C});if(j)j.err=err;else this.onFail(err);return;}
if(t==='T'&&j){j.cols=[];let o=2;for(let k=b.readInt16BE(0);k>0;k--){const z=b.indexOf(0,o);j.cols.push([b.toString('utf8',o,z),b.readInt32BE(z+7)]);o=z+19;}return;}
if(t==='D'&&j){const r={};let o=2;for(const [n,oid] of j.cols){const l=b.readInt32BE(o);o+=4;if(l<0)r[n]=null;else{r[n]=parse(oid,b.toString('utf8',o,o+l));o+=l;}}j.rows.push(r);return;}
if(t==='Z'){if(!j)return this.onReady();this.job=null;clearTimeout(j.tm);j.err?j.no(j.err):j.ok(j.rows);}}
auth(k,b){const c=this.cfg;if(k===0)return;
if(k===3){if(!this.s.encrypted)throw new Error('رفض إرسال كلمة السر بدون تشفير');return this.s.write(this.send('p',Buffer.from(c.pass+'\0')));}
if(k===10){this.nonce=crypto.randomBytes(18).toString('base64');this.first='n=,r='+this.nonce;const m=Buffer.from('n,,'+this.first),l=Buffer.alloc(4);l.writeInt32BE(m.length);return this.s.write(this.send('p',Buffer.concat([Buffer.from('SCRAM-SHA-256\0'),l,m])));}
if(k===11){const sf=b.toString(),a=Object.fromEntries(sf.split(',').map(x=>[x[0],x.slice(2)]));if(!a.r.startsWith(this.nonce))throw new Error('SCRAM');
const salted=crypto.pbkdf2Sync(c.pass.normalize('NFKC'),Buffer.from(a.s,'base64'),+a.i,32,'sha256'),hm=(k,d)=>crypto.createHmac('sha256',k).update(d).digest(),ck=hm(salted,'Client Key'),sk=crypto.createHash('sha256').update(ck).digest(),wo='c=biws,r='+a.r,am=this.first+','+sf+','+wo,sig=hm(sk,am);
this.srv=hm(hm(salted,'Server Key'),am).toString('base64');return this.s.write(this.send('p',Buffer.from(wo+',p='+Buffer.from(ck.map((x,i)=>x^sig[i])).toString('base64'))));}
if(k===12){if(!b.toString().split(',').includes('v='+this.srv))throw new Error('هوية قاعدة البيانات غير موثوقة');return;}
throw new Error('طريقة دخول قاعدة البيانات غير مدعومة: '+k);}
query(sql,args=[]){return new Promise((ok,no)=>{if(this.dead)return no(netErr('اتصال مغلق'));const j=this.job={ok,no,rows:[],cols:[]};j.tm=setTimeout(()=>this.end(netErr('انتهت مهلة قاعدة البيانات')),12000);
const z=Buffer.from([0]),i16=n=>{const b=Buffer.alloc(2);b.writeInt16BE(n);return b;},i32=n=>{const b=Buffer.alloc(4);b.writeInt32BE(n);return b;},vals=[];
for(const v of args){const x=v===null||v===undefined?null:Buffer.isBuffer(v)?'\\x'+v.toString('hex'):v instanceof Date?v.toISOString():typeof v==='object'?JSON.stringify(v):String(v);if(x===null)vals.push(i32(-1));else{const b=Buffer.from(x);vals.push(i32(b.length),b);}}
this.s.write(Buffer.concat([this.send('P',Buffer.concat([z,Buffer.from(sql),z,i16(0)])),this.send('B',Buffer.concat([z,z,i16(0),i16(args.length),...vals,i16(0)])),this.send('D',Buffer.from('P\0')),this.send('E',Buffer.concat([z,i32(0)])),this.send('S')]));});}
end(e){this.dead=true;const j=this.job;this.job=null;if(j){clearTimeout(j.tm);j.no(e||netErr('اتصال مغلق'));}try{this.s?.destroy();}catch(x){}}}
const netErr=m=>Object.assign(new Error(m),{net:true});
const parse=(o,v)=>o===16?v==='t':[20,21,23,700,701,1700].includes(o)?Number(v):o===114||o===3802?JSON.parse(v):o===1184?new Date(v.replace(' ','T').replace(/([+-]\d\d)$/,'$1:00')):o===17?Buffer.from(v.slice(2),'hex'):v;
let cfg=null;if(E.DATABASE_URL){try{const u=new URL(E.DATABASE_URL.trim()),h=u.hostname;const local=!h.includes('.')||h==='127.0.0.1';
cfg={host:h,port:+u.port||5432,user:decodeURIComponent(u.username),pass:decodeURIComponent(u.password),db:decodeURIComponent(u.pathname.slice(1))||'postgres',verify:!local&&u.searchParams.get('sslmode')!=='no-verify'};}catch(e){console.error('DATABASE_URL غير صالح');}}
const idle=[],waiting=[];let open=0;const MAX=5;
async function take(){for(;;){const c=idle.pop();if(!c)break;clearTimeout(c.it);if(!c.dead)return c;open--;}
if(open<MAX){open++;try{return await new Conn(cfg).connect();}catch(e){open--;waiting.shift()?.();throw e;}}
if(waiting.length>200)throw netErr('الخادم مشغول');await new Promise(r=>waiting.push(r));return take();}
function give(c){if(c.dead)open--;else{idle.push(c);c.it=setTimeout(()=>{const i=idle.indexOf(c);if(i>=0){idle.splice(i,1);open--;c.end();}},20000);c.it.unref();}waiting.shift()?.();}
async function q(sql,args){for(let n=0;;n++){let c;try{c=await take();return await c.query(sql,args);}catch(e){if(!e.net||n)throw e;}finally{if(c)give(c);}}}
async function tx(fn){const c=await take();try{await c.query('begin');const r=await fn((s,a)=>c.query(s,a));await c.query('commit');return r;}catch(e){if(!c.dead)try{await c.query('rollback');}catch(x){c.end();}throw e;}finally{give(c);}}
// ===== الجداول =====
const SCHEMA=[`create table if not exists accounts(id uuid primary key,code text unique not null,name text not null default '',email text unique,pass text,fb_id text unique,fb_email text,photo bytea,photo_v int not null default 0,avatar int not null default 0,xp int not null default 0,rp int not null default 0,games int not null default 0,wins int not null default 0,best int not null default 0,done int not null default 0,quests jsonb not null default '{}',settings jsonb,imported jsonb,created timestamptz not null default now(),seen timestamptz not null default now())`,
`alter table accounts add column if not exists google_id text unique`,`alter table accounts add column if not exists google_email text`,
`create table if not exists sessions(hash text primary key,uid uuid not null references accounts(id) on delete cascade,seen timestamptz not null default now(),expires timestamptz not null)`,
`create index if not exists sessions_uid on sessions(uid)`,
`create table if not exists ledger(uid uuid not null references accounts(id) on delete cascade,key text not null,kind text not null,data jsonb not null,at timestamptz not null default now(),primary key(uid,key))`,
`create index if not exists ledger_match on ledger(at) where kind='match'`,
`create table if not exists friends(uid uuid not null references accounts(id) on delete cascade,code text not null,name text not null default '',primary key(uid,code))`,
`create table if not exists codes(email text not null,kind text not null,hash text not null,pass text,tries int not null default 0,expires timestamptz not null,primary key(email,kind))`,
`create table if not exists moved(old uuid primary key,new uuid not null references accounts(id) on delete cascade)`,
`create table if not exists rooms(code text primary key,owner text not null,data jsonb not null,at timestamptz not null default now())`];
let ready=null;const boot=()=>ready||(ready=tx(async Q=>{await Q('select pg_advisory_xact_lock(77120415)');for(const s of SCHEMA)await Q(s);await Q(`delete from sessions where expires<now()`);await Q(`delete from codes where expires<now()`);await Q(`delete from rooms where at<now()-interval '2 hours'`);await Q(`delete from ledger where kind='round' and at<now()-interval '3 days'`);await Q(`delete from accounts where email is null and fb_id is null and google_id is null and games=0 and seen<now()-interval '60 days'`);}).catch(e=>{ready=null;throw e;}));
const db=async(s,a)=>{await boot();return q(s,a);},dtx=async f=>{await boot();return tx(f);};
// ===== أدوات =====
const hits=new Map();function limit(k,max,ms){const now=Date.now();if(hits.size>20000)for(const [a,b] of hits)if(b.t<now)hits.delete(a);const h=hits.get(k);if(!h||h.t<now){hits.set(k,{n:1,t:now+ms});return;}if(++h.n>max)throw 'محاولات كثيرة، جرب بعد شوية';}
const ipOf=req=>String(req.headers['cf-connecting-ip']||req.headers['true-client-ip']||String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||req.socket.remoteAddress);
const N=16384,P=5;const scrypt=(p,s)=>new Promise((ok,no)=>crypto.scrypt(p,s,32,{N,r:8,p:P,maxmem:64<<20},(e,k)=>e?no(e):ok(k)));
let busy=0;const lane=async f=>{if(busy>20)throw 'الخادم مشغول، جرب بعد شوية';busy++;try{return await f();}finally{busy--;}};
const hashPass=p=>lane(async()=>{const s=crypto.randomBytes(16);return 's1$'+s.toString('base64')+'$'+(await scrypt(p,s)).toString('base64');});
const DUMMY='s1$'+Buffer.alloc(16).toString('base64')+'$'+Buffer.alloc(32).toString('base64');
const checkPass=(p,h)=>lane(async()=>{const [,s,k]=(h||DUMMY).split('$');return crypto.timingSafeEqual(await scrypt(p,Buffer.from(s,'base64')),Buffer.from(k,'base64'))&&!!h;});
const goodEmail=e=>{e=String(e||'').trim().toLowerCase();if(e.length>120||!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(e))throw 'البريد غير صحيح';return e;};
const goodPass=p=>{if(typeof p!=='string'||p.length<8)throw 'كلمة المرور 8 خانات على الأقل';if(p.length>100)throw 'كلمة المرور طويلة هلبا';return p;};
const clean=n=>String(n||'').replace(/[<>&"'\u0000-\u001f]/g,'').trim().slice(0,15);
const secure=req=>req.headers['x-forwarded-proto']?.split(',')[0]==='https';
const cookies=req=>Object.fromEntries(String(req.headers.cookie||'').split(';').map(x=>{const i=x.indexOf('=');return[x.slice(0,i).trim(),x.slice(i+1).trim()];}));
const setCookie=(req,res,n,v,age)=>res.appendHeader('set-cookie',`${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}`+(secure(req)?'; Secure':''));
const MAILER=E.MAIL_URL||'https://api.brevo.com/v3/smtp/email',mailOn=!!(E.BREVO_API_KEY&&E.MAIL_FROM),fbOn=!!(E.FACEBOOK_APP_ID&&E.FACEBOOK_APP_SECRET),gOn=!!(E.GOOGLE_CLIENT_ID&&E.GOOGLE_CLIENT_SECRET);
async function mail(to,subject,text){const r=await fetch(MAILER,{method:'POST',signal:AbortSignal.timeout(10000),headers:{'api-key':E.BREVO_API_KEY,'content-type':'application/json'},body:JSON.stringify({sender:{name:'طرنيب ليبيا',email:E.MAIL_FROM},to:[{email:to}],subject,textContent:text,htmlContent:`<div dir="rtl" style="font:18px sans-serif;text-align:right">${text.replace(/\n/g,'<br>')}</div>`})});if(!r.ok){console.error('mail',r.status,(await r.text()).slice(0,200));throw 'تعذر إرسال البريد، جرب بعد شوية';}}
// ===== الجلسات =====
const DAYS=180,cache=new Map();
async function session(req){if(!cfg)return null;const t=cookies(req).sid;if(!t||t.length!==43)return null;const h=sha(t),c=cache.get(h);if(c&&c.t>Date.now())return c.u;
const [u]=await db(`update sessions s set seen=now(),expires=now()+interval '${DAYS} days' from accounts a where s.hash=$1 and s.expires>now() and a.id=s.uid returning a.id,a.code,a.name,(a.email is null and a.fb_id is null and a.google_id is null) as guest`,[h]);
if(cache.size>5000)cache.clear();cache.set(h,{u:u||null,t:Date.now()+60000});if(u)db('update accounts set seen=now() where id=$1',[u.id]).catch(()=>{});return u||null;}
async function login(req,res,uid){const old=cookies(req).sid;if(old){cache.delete(sha(old));await db('delete from sessions where hash=$1',[sha(old)]);}
const t=crypto.randomBytes(32).toString('base64url');await db(`insert into sessions(hash,uid,expires) values($1,$2,now()+interval '${DAYS} days')`,[sha(t),uid]);setCookie(req,res,'sid',t,DAYS*86400);}
// ===== التقدم =====
const QUESTS={d:[['m',2,40],['b',5,40],['t',15,30]],w:[['m',10,150],['v',3,200],['z',3,120]]};
const libya=()=>new Date(Date.now()+72e5),fmt=d=>d.getUTCFullYear()+'-'+(d.getUTCMonth()+1)+'-'+d.getUTCDate();
const today=()=>fmt(libya()),thisWeek=()=>{const d=libya();d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+1)%7));return fmt(d);};
function freshQuests(x){const o={...x};if(o.day!==today()){o.day=today();o.d={};}if(o.week!==thisWeek()){o.week=thisWeek();o.w={};}o.d={...o.d};o.w={...o.w};return o;}
function bump(a,add){for(const p of ['d','w'])for(const [k,goal,xp] of QUESTS[p]){const v=add[k]||0;if(!v)continue;const b=a.quests[p][k]||0;a.quests[p][k]=b+v;if(b<goal&&b+v>=goal){a.xp+=xp;a.done++;}}}
async function apply(job){let uid=job.uid;const run=()=>dtx(async Q=>{const [a]=await Q('select id,xp,rp,games,wins,best,done,quests from accounts where id=$1 for update',[uid]);if(!a)return false;a.quests=freshQuests(a.quests);let any=false;
for(const e of job.events){if(!(await Q('insert into ledger(uid,key,kind,data) values($1,$2,$3,$4) on conflict do nothing returning key',[uid,e.key,e.kind,e.data])).length)continue;any=true;const d=e.data;
if(e.kind==='round')bump(a,d);else{a.games++;if(d.win)a.wins++;a.best=Math.max(a.best,d.score);a.xp+=20+Math.max(0,d.score)*2+(d.win?30:0);if(!d.solo)a.rp=Math.max(0,a.rp+[25,10,-5,-15][d.place-1]);bump(a,{m:1,v:d.win?1:0});}}
if(any)await Q('update accounts set xp=$2,rp=$3,games=$4,wins=$5,best=$6,done=$7,quests=$8,seen=now() where id=$1',[uid,a.xp,a.rp,a.games,a.wins,a.best,a.done,a.quests]);return true;});
if(await run())return;const [m]=await db('select new from moved where old=$1',[uid]);if(m){uid=m.new;await run();}}
// طابور الحفظ: لو قاعدة البيانات انقطعت تنعاد المحاولة، والمفتاح الفريد يمنع التكرار
const queue=[];let working=null;
function save(uid,events){if(!cfg)return;if(queue.length<20000)queue.push({uid,events});flush();}
function flush(){return working||(working=(async()=>{while(queue.length){try{await apply(queue[0]);queue.shift();}catch(e){if(e.net||/^(08|53|57|40)/.test(e.code||'')){console.error('db retry:',e.message);setTimeout(flush,3000).unref();return;}console.error('db drop:',e.message);queue.shift();}}})().finally(()=>{working=null;}));}
// دمج حساب الضيف في حساب دائم
let onMerge=()=>{};
async function merge(g,t){if(g===t)return false;await flush();const ok=await dtx(async Q=>{const rows=await Q('select * from accounts where id in ($1,$2) order by id for update',[g,t]),a=rows.find(x=>x.id===g),b=rows.find(x=>x.id===t);if(!a||!b||a.email||a.fb_id||a.google_id)return false;
const i=(b.imported&&a.imported)||{},qa=freshQuests(a.quests),qb=freshQuests(b.quests);for(const p of ['d','w'])for(const k in qa[p])qb[p][k]=(qb[p][k]||0)+qa[p][k];
const n=k=>b[k]+Math.max(0,a[k]-(i[k]||0));
await Q('update accounts set xp=$2,rp=$3,games=$4,wins=$5,best=$6,done=$7,quests=$8,settings=coalesce(settings,$9),imported=coalesce(imported,$10) where id=$1',[t,n('xp'),b.rp+a.rp,n('games'),n('wins'),Math.max(a.best,b.best),b.done+a.done,qb,a.settings,a.imported]);
await Q('insert into ledger(uid,key,kind,data,at) select $2,key,kind,data,at from ledger where uid=$1 on conflict do nothing',[g,t]);
await Q('insert into friends(uid,code,name) select $2::uuid,code,name from friends where uid=$1 and code<>$3 on conflict do nothing',[g,t,b.code]);
await Q('insert into friends(uid,code,name) select uid,$2,name from friends where code=$1 and uid<>$3 on conflict do nothing',[a.code,b.code,t]);await Q('delete from friends where code=$1',[a.code]);
await Q('update moved set new=$2 where new=$1',[g,t]);await Q('delete from accounts where id=$1',[g]);await Q('insert into moved(old,new) values($1,$2)',[g,t]);return a.games>0||a.xp>0;});
cache.clear();fcache.clear();onMerge(g,t);return ok;}
// ===== الحساب =====
async function view(uid){const [a]=await db(`select code,name,email,fb_id is not null as fb,google_id is not null as google,photo is not null as photo,photo_v,avatar,xp,rp,games,wins,best,done,quests,settings from accounts where id=$1`,[uid]);if(!a)return null;
const h=await db(`select data,at from ledger where uid=$1 and kind in ('match','old') order by at desc limit 20`,[uid]);
a.guest=!a.email&&!a.fb&&!a.google;a.quests=freshQuests(a.quests);a.losses=a.games-a.wins;a.history=h.map(x=>({d:x.at.getTime(),solo:x.data.solo,place:x.data.place,me:x.data.me,w:x.data.w,p:x.data.p}));a.friends=(await friendsOf(uid)).map(f=>({id:f.code,n:f.name}));return a;}
const fcache=new Map();async function friendsOf(uid){const c=fcache.get(uid);if(c&&c.t>Date.now())return c.f;const f=await db(`select f.code,coalesce(nullif(a.name,''),f.name) as name from friends f left join accounts a on a.code=f.code where f.uid=$1 order by 2 limit 40`,[uid]);if(fcache.size>5000)fcache.clear();fcache.set(uid,{f,t:Date.now()+60000});return f;}
async function create(name,extra={}){for(let i=0;;i++){const id=crypto.randomUUID(),code=!i&&extra.code||crypto.randomBytes(4).toString('hex');const r=await db('insert into accounts(id,code,name) values($1,$2,$3) on conflict(code) do nothing returning id',[id,code,clean(name)]);if(r.length)return id;if(i>5)throw 'جرب مرة ثانية';}}
// استيراد تقدم النسخة القديمة (كان محفوظاً في الجهاز) مرة واحدة وبحدود، ونقاط التصنيف لا تُستورد
async function importOld(uid,l){const num=(x,m)=>Math.max(0,Math.min(m,Math.floor(Number(x)||0))),games=num(l.games,500),im={games,wins:Math.min(games,num(l.wins,500)),xp:num(l.xp,3000)};
await db('update accounts set games=$2,wins=$3,best=$4,xp=$5,imported=$6 where id=$1 and imported is null and games=0 and xp=0',[uid,im.games,im.wins,num(l.best,60),im.xp,im]);
for(const m of (Array.isArray(l.history)?l.history:[]).slice(0,20)){const at=Number(m?.d);if(!(at>16e11&&at<=Date.now())||!Array.isArray(m.p)||m.p.length!==4)continue;const x=v=>Math.max(-999,Math.min(999,Math.floor(Number(v)||0)));
await db(`insert into ledger(uid,key,kind,data,at) values($1,$2,'old',$3,$4) on conflict do nothing`,[uid,'old:'+at,{solo:!!m.solo,place:num(m.place,4)||4,me:num(m.me,3),w:num(m.w,3),p:m.p.map(y=>[clean(y?.[0]),x(y?.[1])])},new Date(at)]);}
for(const f of (Array.isArray(l.friends)?l.friends:[]).slice(0,40))if(/^[0-9a-f]{8}$/.test(f?.id))await db('insert into friends(uid,code,name) values($1,$2,$3) on conflict do nothing',[uid,f.id,clean(f.n)]);}
async function sendCode(email,kind,pass){const code=String(crypto.randomInt(100000,1000000));await db(`insert into codes(email,kind,hash,pass,expires) values($1,$2,$3,$4,now()+interval '15 minutes') on conflict(email,kind) do update set hash=excluded.hash,pass=excluded.pass,tries=0,expires=excluded.expires`,[email,kind,sha(kind+email+code),pass]);
await mail(email,kind==='reg'?'رمز تأكيد حسابك':'رمز استعادة كلمة المرور',(kind==='reg'?'رمز تأكيد حسابك في طرنيب ليبيا: ':'رمز استعادة كلمة المرور في طرنيب ليبيا: ')+code+'\nصالح 15 دقيقة. لا تعطيه لأي شخص.\nلو ما طلبتوش، تجاهل الرسالة.');}
async function useCode(email,kind,code){const [c]=await db('update codes set tries=tries+1 where email=$1 and kind=$2 and expires>now() and tries<5 returning hash,pass',[email,kind]);if(!c||c.hash!==sha(kind+email+String(code||'').trim()))throw 'الرمز غير صحيح أو انتهت مدته';
if(!(await db('delete from codes where email=$1 and kind=$2 and hash=$3 returning email',[email,kind,c.hash])).length)throw 'الرمز مستخدم';return c;}
const dup=e=>{if(e.code==='23505')throw 'هذا الحساب مربوط من قبل';throw e;};
async function handle(path,b,req,res){const act=path.slice(9),feat={email:mailOn,facebook:fbOn,google:gOn};
if(!cfg){if(act==='me')return{on:false,why:E.DATABASE_URL?'DATABASE_URL مكتوب غلط':'DATABASE_URL ناقص في Render'};throw 'الحسابات مش مفعلة توا';}
const o=req.headers.origin;if(o){let h='';try{h=new URL(o).host;}catch(e){}if(h!==req.headers.host)throw 'طلب غير صالح';}
const ip=ipOf(req),u=await session(req),out=async(uid,x={})=>({on:true,feat,acc:uid?await view(uid):null,...x});
if(act==='me')return out(u?.id);
if(act==='guest'){if(u)return out(u.id);limit('g'+ip,60,36e5);const l=b.local||null,pid=String(l?.pid||''),code=pid.length>=16&&pid.length<=64?sha(pid).slice(0,8):null;
const id=await create(b.name,{code});if(l)await importOld(id,l);await login(req,res,id);return out(id);}
if(act==='register'){if(!mailOn)throw 'التسجيل بالبريد مش مفعل توا';const e=goodEmail(b.email),p=goodPass(b.pass);limit('m'+ip,15,36e5);limit('m'+e,4,36e5);const h=await hashPass(p);
if((await db('select 1 as x from accounts where email=$1',[e])).length)await mail(e,'عندك حساب من قبل','عندك حساب بهذا البريد في طرنيب ليبيا. ادخل بكلمة المرور، أو اختار نسيت كلمة المرور.');else await sendCode(e,'reg',h);return{ok:1};}
if(act==='verify'){limit('v'+ip,40,36e5);const e=goodEmail(b.email),c=await useCode(e,'reg',b.code);
if((await db('select 1 as x from accounts where (fb_email=$1 or google_email=$1) and email is null and id<>$2',[e,u?.id||crypto.randomUUID()])).length)throw 'هذا البريد مربوط بحساب Google أو فيسبوك. ادخل بيه، ومنه زيد البريد من «حسابي»';
let id=u?.id;if(id&&(await db('update accounts set email=$2,pass=$3 where id=$1 and email is null returning id',[id,e,c.pass]).catch(dup)).length){}else{id=await create(b.name);try{await db('update accounts set email=$2,pass=$3 where id=$1',[id,e,c.pass]);}catch(x){await db('delete from accounts where id=$1',[id]);dup(x);}}
await login(req,res,id);return out(id,{kept:!!u?.guest});}
if(act==='login'){const e=goodEmail(b.email);limit('l'+ip,60,9e5);limit('l'+e+ip,8,9e5);limit('l'+e,40,9e5);const [a]=await db('select id,pass from accounts where email=$1',[e]);if(!await checkPass(String(b.pass||'').slice(0,100),a?.pass))throw 'البريد أو كلمة المرور غير صحيحة';
const m=u?.guest?await merge(u.id,a.id):false;await login(req,res,a.id);return out(a.id,{merged:m});}
if(act==='forgot'){if(!mailOn)throw 'خدمة البريد مش مفعلة توا';const e=goodEmail(b.email);limit('m'+ip,15,36e5);limit('m'+e,4,36e5);if((await db('select 1 as x from accounts where email=$1',[e])).length)sendCode(e,'reset',null).catch(x=>console.error('forgot',String(x.message||x)));return{ok:1};}
if(act==='reset'){limit('v'+ip,40,36e5);const e=goodEmail(b.email),p=goodPass(b.pass);await useCode(e,'reset',b.code);const [a]=await db('update accounts set pass=$2 where email=$1 returning id',[e,await hashPass(p)]);if(!a)throw 'الحساب غير موجود';
await db('delete from sessions where uid=$1',[a.id]);cache.clear();const m=u?.guest?await merge(u.id,a.id):false;await login(req,res,a.id);return out(a.id,{merged:m});}
if(!u)throw 'سجل دخولك أولاً';
if(act==='logout'){const t=cookies(req).sid;await db(b.all===true?'delete from sessions where uid=$1':'delete from sessions where hash=$1',[b.all===true?u.id:sha(t)]);cache.clear();setCookie(req,res,'sid','',0);return out(null);}
if(act==='update'){limit('u'+u.id,120,36e5);const n=clean(b.name),av=Number.isInteger(b.avatar)&&b.avatar>=0&&b.avatar<4?b.avatar:null,s=b.settings,set=s&&typeof s==='object'?{on:s.on!==false,cv:Math.max(0,Math.min(1,+s.cv||0)),wv:Math.max(0,Math.min(1,+s.wv||0))}:null;
await db(`update accounts set name=coalesce(nullif($2,''),name),avatar=coalesce($3::int,avatar),settings=coalesce($4::jsonb,settings),photo=case when $3::int is null then photo end where id=$1`,[u.id,n,av,set]);cache.clear();return out(u.id);}
if(act==='photo'){limit('p'+u.id,20,36e5);const d=Buffer.from(String(b.data||''),'base64');if(d.length<100||d.length>40000||d[0]!==0xff||d[1]!==0xd8||d[2]!==0xff)throw 'الصورة غير صالحة';await db('update accounts set photo=$2,photo_v=photo_v+1 where id=$1',[u.id,d]);return out(u.id);}
if(act==='friend'){const c=String(b.code||'');if(!/^[0-9a-f]{8}$/.test(c))throw 'الكود 8 خانات';if(c===u.code)throw 'هذا كودك انت';fcache.delete(u.id);
if(b.del)await db('delete from friends where uid=$1 and code=$2',[u.id,c]);else{limit('f'+u.id,40,36e5);const [f]=await db('select name from accounts where code=$1',[c]);if(!f)throw 'ما فيش لاعب بهذا الكود';if((await friendsOf(u.id)).length>=40)throw 'القائمة مليانة';await db('insert into friends(uid,code,name) values($1,$2,$3) on conflict do nothing',[u.id,c,f.name]);}fcache.delete(u.id);return out(u.id);}
if(act==='delete'){if(b.confirm!==true)throw 'أكد الحذف';const [a]=await db('select pass from accounts where id=$1',[u.id]);if(a.pass){limit('l'+u.id,8,9e5);if(!await checkPass(String(b.pass||'').slice(0,100),a.pass))throw 'كلمة المرور غير صحيحة';}
await db('delete from accounts where id=$1',[u.id]);cache.clear();setCookie(req,res,'sid','',0);return out(null);}
throw 'طلب غير صالح';}
// ===== Facebook Login الرسمي (مسار الخادم) =====
const VER=E.FACEBOOK_VERSION||'v26.0',DIALOG=E.FB_DIALOG||'https://www.facebook.com',GRAPH=E.FB_GRAPH||'https://graph.facebook.com';
const base=req=>(E.BASE_URL||E.RENDER_EXTERNAL_URL||(secure(req)?'https://':'http://')+req.headers.host).replace(/\/$/,'');
const go=(res,to)=>{res.writeHead(302,{location:to,'cache-control':'no-store'});res.end();};
const hmac=(k,d)=>crypto.createHmac('sha256',k).update(d).digest();
const GAUTH=E.GOOGLE_AUTH_URL||'https://accounts.google.com/o/oauth2/v2/auth',GTOKEN=E.GOOGLE_TOKEN_URL||'https://oauth2.googleapis.com/token';
// كل مزود يرجع {id,name,email,sure,pic}. sure: المزود هو صاحب البريد فعلاً (gmail أو Workspace)
const PROVIDERS={
facebook:{on:fbOn,id:'fb_id',mail:'fb_email',ask:(st,back)=>`${DIALOG}/${VER}/dialog/oauth?`+new URLSearchParams({client_id:E.FACEBOOK_APP_ID,redirect_uri:back,state:st,response_type:'code',scope:'public_profile,email'}),
async who(code,back){const get=async(p,x)=>{const r=await fetch(`${GRAPH}/${VER}/${p}?`+new URLSearchParams(x),{signal:AbortSignal.timeout(10000)}),j=await r.json();if(!r.ok)throw new Error('facebook '+r.status+' '+(j.error?.type||''));return j;};
const tk=(await get('oauth/access_token',{client_id:E.FACEBOOK_APP_ID,client_secret:E.FACEBOOK_APP_SECRET,redirect_uri:back,code})).access_token;
const f=await get('me',{fields:'id,first_name,name,email,picture.width(128).height(128)',access_token:tk,appsecret_proof:hmac(E.FACEBOOK_APP_SECRET,tk).toString('hex')}),d=f.picture?.data;return{id:f.id,name:f.first_name||f.name,email:f.email,sure:false,pic:d&&!d.is_silhouette?d.url:null};}},
google:{on:gOn,id:'google_id',mail:'google_email',ask:(st,back)=>GAUTH+'?'+new URLSearchParams({client_id:E.GOOGLE_CLIENT_ID,redirect_uri:back,state:st,response_type:'code',scope:'openid email profile',prompt:'select_account'}),
async who(code,back){const r=await fetch(GTOKEN,{method:'POST',signal:AbortSignal.timeout(10000),body:new URLSearchParams({client_id:E.GOOGLE_CLIENT_ID,client_secret:E.GOOGLE_CLIENT_SECRET,redirect_uri:back,code,grant_type:'authorization_code'})}),j=await r.json();if(!r.ok)throw new Error('google '+r.status+' '+j.error);
const c=JSON.parse(Buffer.from(String(j.id_token).split('.')[1],'base64url').toString());if(c.aud!==E.GOOGLE_CLIENT_ID||!['accounts.google.com','https://accounts.google.com'].includes(c.iss)||c.exp*1000<Date.now())throw new Error('google token');
const ok=c.email_verified===true;return{id:c.sub,name:c.given_name||c.name,email:ok?c.email:null,sure:ok&&(/@gmail\.com$/i.test(c.email)||!!c.hd),pic:c.picture};}}};
async function oauth(req,res,url){const [,,name,cb]=url.pathname.split('/'),P=PROVIDERS[name],back=base(req)+'/auth/'+name+'/callback',end=m=>go(res,'/?auth='+m+'&p='+name);
if(!cfg||!P.on)return end('off');
if(!cb){const st=name+'.'+crypto.randomBytes(24).toString('base64url');setCookie(req,res,'ost',st,600);return go(res,P.ask(st,back));}
try{limit('o'+ipOf(req),40,9e5);const st=cookies(req).ost;setCookie(req,res,'ost','',0);if(!st||!st.startsWith(name+'.')||st!==url.searchParams.get('state'))return end('fail');if(!url.searchParams.get('code'))return end('cancel');
const f=await P.who(url.searchParams.get('code'),back);if(!f.id)throw new Error(name+' id');f.id=String(f.id);
const u=await session(req),em=f.email?String(f.email).toLowerCase():null,byId=async()=>(await db(`select id from accounts where ${P.id}=$1`,[f.id]))[0]?.id,bind=async id=>(await db(`update accounts set ${P.id}=$2,${P.mail}=$3,name=case when name='' then $4 else name end where id=$1 and ${P.id} is null returning id`,[id,f.id,em,clean(f.name)])).length>0;
let id=await byId(),msg='ok',fresh=false;
if(!id&&em){const [m]=await db('select id from accounts where email=$1',[em]);if(m&&m.id!==u?.id){if(!f.sure)return end('have_email');if(u&&!u.guest)return end('used');if(!await bind(m.id))return end('have_email');id=m.id;fresh=true;}
else if(!m){const [o]=await db('select id from accounts where (fb_email=$1 or google_email=$1) and id<>$2',[em,u?.id||crypto.randomUUID()]);if(o)return end('have_other');}}
if(id){if(u&&!u.guest&&u.id!==id)return end('used');if(u?.guest&&await merge(u.id,id))msg='merged';}
else{fresh=true;if(u){if(!await bind(u.id).catch(e=>{if(e.code==='23505')return false;throw e;}))return end('other');id=u.id;msg='linked';}
else{id=await create(f.name);try{await bind(id);}catch(e){await db('delete from accounts where id=$1',[id]);if(e.code!=='23505')throw e;id=await byId();}}}
if(fresh&&f.pic)try{const r=await fetch(f.pic,{signal:AbortSignal.timeout(6000)}),d=Buffer.from(await r.arrayBuffer());if(r.ok&&d.length<40000&&d[0]===0xff&&d[1]===0xd8)await db('update accounts set photo=$2,photo_v=photo_v+1 where id=$1 and photo is null',[id,d]);}catch(e){}
cache.clear();await login(req,res,id);end(msg);}catch(e){console.error('oauth',String(e.message||e));end('fail');}}
// طلب حذف البيانات من Meta: توقيع HMAC بسر التطبيق
async function fbDelete(raw,req){const [s,p]=String(new URLSearchParams(raw).get('signed_request')||'').split('.');if(!cfg||!fbOn||!p)throw 'طلب غير صالح';const a=Buffer.from(s,'base64url'),x=hmac(E.FACEBOOK_APP_SECRET,p);if(a.length!==x.length||!crypto.timingSafeEqual(a,x))throw 'طلب غير صالح';
const id=String(JSON.parse(Buffer.from(p,'base64url').toString()).user_id);await db('delete from accounts where fb_id=$1 and email is null and google_id is null',[id]);await db('update accounts set fb_id=null,fb_email=null,photo=null where fb_id=$1',[id]);cache.clear();const c=crypto.randomBytes(6).toString('hex');return{url:base(req)+'/delete-account?code='+c,confirmation_code:c};}
const page=(t,h)=>`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${t}</title><body style="font:17px/1.8 sans-serif;max-width:680px;margin:auto;padding:20px;background:#0a1f17;color:#f3ead2"><h1 style="color:#f2c14e">${t}</h1>${h}<p><a style="color:#f2c14e" href="/">رجوع للعبة</a></p></body></html>`;
const contact=()=>E.CONTACT_EMAIL?`<p>للتواصل: ${clean2(E.CONTACT_EMAIL)}</p>`:'';const clean2=x=>x.replace(/[<>&"']/g,'');
async function get(req,res){const url=new URL(req.url,'http://x'),p=url.pathname;if(/^\/auth\/(facebook|google)(\/callback)?$/.test(p)){await oauth(req,res,url);return true;}
const html=h=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(h);return true;};
if(p==='/account/photo'){const u=await session(req).catch(()=>null),[a]=u?await db('select photo from accounts where id=$1',[u.id]):[];if(!a?.photo){res.writeHead(404);res.end();return true;}res.writeHead(200,{'content-type':'image/jpeg','cache-control':'private, max-age=86400','x-content-type-options':'nosniff'});res.end(a.photo);return true;}
if(p==='/privacy')return html(page('سياسة الخصوصية – طرنيب ليبيا',`<p>نحفظ: اسمك في اللعبة، صورتك لو اخترتها، بريدك لو سجلت به، ومعرّف حسابك وبريده وصورته لو دخلت بـ Google أو فيسبوك، ومستواك ونتائج مبارياتك وأصدقاءك وإعداداتك.</p><p>كلمة المرور تنحفظ بشكل مشفر (hash) وما نقدروش نقروها. نستعمل ملف ارتباط (cookie) واحد باش يبقى دخولك محفوظ، وعنوان الشبكة (IP) مؤقتاً لمنع المحاولات الكثيرة.</p><p>اسمك ونتائجك يظهرون للاعبين الآخرين. ما نبيعوش بياناتك. البيانات محفوظة عند مزود الاستضافة وقاعدة البيانات، ورسائل البريد تطلع عن طريق مزود بريد.</p><p>تقدر تحذف حسابك وكل بياناته في أي وقت من <a style="color:#f2c14e" href="/delete-account">هنا</a>.</p>`+contact()));
if(p==='/delete-account')return html(page('حذف الحساب والبيانات',(url.searchParams.get('code')?'<p><b>تم تنفيذ طلب حذف بيانات فيسبوك.</b> رقم التأكيد: '+clean2(url.searchParams.get('code')).slice(0,20)+'</p>':'')+'<p>من داخل اللعبة: افتح «حسابي» ثم «حذف الحساب نهائياً». ينحذف الاسم والبريد والصورة والمستوى والسجل والأصدقاء فوراً، وما يمكنش استرجاعهم. ممكن يبقى جزء في النسخ الاحتياطية لمدة قصيرة لين تنتهي مدتها.</p>'+contact()));
return false;}
// ===== لوحة الترتيب والطاولات =====
const tops={};async function top(period){const k=period==='week'?'7 days':period==='month'?'30 days':'100 years';if(tops[k]?.t>Date.now())return tops[k].l;const l=await db(`select a.name as n,sum(greatest(0,(l.data->>'score')::int))::int as pts,(count(*) filter (where (l.data->>'win')::boolean))::int as w,count(*)::int as g from ledger l join accounts a on a.id=l.uid where l.kind='match' and not (l.data->>'solo')::boolean and l.at>now()-$1::interval group by a.id,a.name order by 2 desc,3 desc limit 10`,[k]);tops[k]={l,t:Date.now()+15000};return l;}
// نسخة من كل طاولة في قاعدة البيانات: لو الخادم انعاد تشغيله ترجع المباراة. المالك واحد فقط
const ME=crypto.randomUUID(),miss=new Map();
async function saveRoom(code,data){const r=await db(`insert into rooms(code,owner,data) values($1,$2,$3) on conflict(code) do update set data=excluded.data,at=now() where rooms.owner=excluded.owner returning code`,[code,ME,data]);return r.length>0;}
async function loadRoom(code){const now=Date.now();if((miss.get(code)||0)>now)return null;const [r]=await db(`update rooms set owner=$2,at=now() where code=$1 and owner<>$2 and at>now()-interval '1 hour' returning data`,[code,ME]);if(!r){if(miss.size>5000)miss.clear();miss.set(code,now+20000);}return r?.data||null;}
const dropRoom=code=>db('delete from rooms where code=$1 and owner=$2',[code,ME]);
module.exports={on:!!cfg,handle,get,fbDelete,session,friendsOf,save,flush,top,saveRoom,loadRoom,dropRoom,pending:()=>queue.length,onMerge:f=>{onMerge=f;},boot:()=>cfg?boot():null};
