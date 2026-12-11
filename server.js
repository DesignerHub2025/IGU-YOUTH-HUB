'use strict';
const http=require('node:http'),crypto=require('node:crypto'),path=require('node:path'),fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');const C=require('./core'),build=require('./build');
const HOST=process.env.HOST||'127.0.0.1',PORT=Number(process.env.PORT||8080),SECURE=process.env.COOKIE_SECURE==='1',ORIGIN=process.env.APP_ORIGIN||'';
const raw=[{username:process.env.ADMIN_USER||'admin',password:process.env.ADMIN_PASSWORD,name:process.env.ADMIN_NAME||'مسؤول المنصة',role:'admin'}];
if(process.env.FIELD_PASSWORD)raw.push({username:process.env.FIELD_USER||'field',password:process.env.FIELD_PASSWORD,name:process.env.FIELD_NAME||'التنفيذ الميداني',role:'field'});
if(raw.some(a=>!a.password||a.password.length<12)){console.error('Set ADMIN_PASSWORD (and optional FIELD_PASSWORD) to at least 12 characters.');process.exit(1)}
if(new Set(raw.map(a=>a.username)).size!==raw.length){console.error('Account names must be distinct.');process.exit(1)}
const accounts=raw.map(({password,...a})=>{let salt=crypto.randomBytes(16);return {...a,salt,hash:crypto.scryptSync(password,salt,64)}});for(const a of raw)delete a.password;
const dbFile=process.env.DB_PATH||path.join(__dirname,'data','hub.sqlite');fs.mkdirSync(path.dirname(dbFile),{recursive:true,mode:0o700});const db=new DatabaseSync(dbFile);db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS hub (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);');const get=db.prepare('SELECT data FROM hub WHERE id=1'),set=db.prepare('INSERT INTO hub(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');if(!get.get())set.run(JSON.stringify(C.base()));try{fs.chmodSync(dbFile,0o600)}catch{}
let sessions=new Map(),limits=new Map();const sessionAge=8*60*60*1000;
const read=()=>C.validateState(JSON.parse(get.get().data));
function writeAction(action,actor){db.exec('BEGIN IMMEDIATE');try{let s=read();if(action.type==='config.update'&&action.payload?.registrationOpen&&!action.payload?.approved)throw Error('يرجى اعتماد الضوابط قبل فتح التسجيل للطلبة.');if(action.type==='draw.create'&&!s.config.approved)throw Error('اعتمد الضوابط الفنية أولًا.');s=C.reduce(s,action,actor,max=>crypto.randomInt(max));set.run(JSON.stringify(s));db.exec('COMMIT');return s}catch(e){db.exec('ROLLBACK');throw e}}
function token(req){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('igu_session='))?.slice('igu_session='.length)}
function user(req){const t=token(req);const s=sessions.get(t);if(!s||s.exp<Date.now()){if(t)sessions.delete(t);return null}return s.user}
function safeState(s,u){if(u.role==='admin')return s;return {...s,teams:s.teams.filter(x=>x.status==='confirmed').map(t=>({...t,leader:'',phone:''})),camp:[],enrollments:[],logs:s.logs.filter(x=>x.action==='match.result'||x.action==='match.undo'||x.action==='draw.create'),activities:s.activities.map(a=>({...a}))}}
const baseHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'geolocation=(), camera=(), microphone=()','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"};
function send(res,status,data,headers={}){res.writeHead(status,{...baseHeaders,'Content-Type':'application/json; charset=utf-8',...headers});res.end(JSON.stringify(data))}
function validOrigin(req){if(req.headers['sec-fetch-site']==='cross-site')return false;let origin=req.headers.origin;if(!origin)return true;let expected=ORIGIN||`http://${req.headers.host}`;return origin===expected}
async function body(req){if(!(req.headers['content-type']||'').startsWith('application/json'))throw Error('يجب إرسال البيانات بصيغة JSON.');let arr=[],n=0;for await(const chunk of req){n+=chunk.length;if(n>128*1024)throw Error('حجم الطلب كبير جدًا.');arr.push(chunk)}let data=JSON.parse(Buffer.concat(arr).toString('utf8')||'{}');if(!data||typeof data!=='object'||Array.isArray(data))throw Error('طلب غير صالح.');return data}
function rate(req,key,max,windowMs){let k=key+':'+req.socket.remoteAddress,entry=limits.get(k);let now=Date.now();if(!entry||entry.until<now){entry={n:0,until:now+windowMs};limits.set(k,entry)}entry.n++;return entry.n<=max}
setInterval(()=>{const now=Date.now();for(const [k,x]of sessions)if(x.exp<now)sessions.delete(k);for(const [k,x]of limits)if(x.until<now)limits.delete(k)},60000).unref();
const publicActions=new Set(['team.add','camp.add','activity.enroll']),fieldActions=new Set(['match.result','match.undo']);
const html=build(true);
const server=http.createServer(async(req,res)=>{let url;try{url=new URL(req.url,'http://localhost')}catch{return send(res,400,{error:'طلب غير صالح.'})}let route=url.pathname,method=req.method;
 try{
 if(method==='GET'&&route==='/'){res.writeHead(200,{...baseHeaders,'Content-Type':'text/html; charset=utf-8'});return res.end(html)}
 if(method==='GET'&&route==='/api/public')return send(res,200,C.publicState(read()));
 if(method==='GET'&&route==='/api/state'){let u=user(req);if(!u)return send(res,401,{error:'يجب تسجيل الدخول.'});return send(res,200,{user:u,state:safeState(read(),u)})}
 if(method!=='POST'||!route.startsWith('/api/'))return send(res,404,{error:'غير موجود.'});
 if(!validOrigin(req))return send(res,403,{error:'مصدر الطلب غير مسموح.'});
 if(route==='/api/login'){
  if(!rate(req,'login',10,15*60000))return send(res,429,{error:'محاولات كثيرة. حاول لاحقًا.'});const p=await body(req);let a=accounts.find(x=>x.username===String(p.username)),fallback=accounts[0];let hash=crypto.scryptSync(String(p.password||'').slice(0,256),(a||fallback).salt,64);if(!a||!crypto.timingSafeEqual(hash,(a||fallback).hash))return send(res,401,{error:'بيانات الدخول غير صحيحة.'});const u={name:a.name,username:a.username,role:a.role},t=crypto.randomBytes(32).toString('hex');sessions.delete(token(req));sessions.set(t,{user:u,exp:Date.now()+sessionAge});const s=read();return send(res,200,{user:u,state:safeState(s,u),public:C.publicState(s)},{'Set-Cookie':`igu_session=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${SECURE?'; Secure':''}`});
 }
 if(route==='/api/logout'){sessions.delete(token(req));return send(res,200,{ok:true},{'Set-Cookie':`igu_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${SECURE?'; Secure':''}`})}
 if(route==='/api/register'){if(!rate(req,'registration',20,10*60000))return send(res,429,{error:'عدد طلبات كبير؛ حاول لاحقًا.'});let p=await body(req);if(!publicActions.has(p.type))return send(res,403,{error:'إجراء غير مسموح.'});let s=writeAction(p,'زائر');return send(res,201,{ok:true,public:C.publicState(s)})}
 if(route==='/api/action'){let u=user(req);if(!u)return send(res,401,{error:'يجب تسجيل الدخول.'});let p=await body(req);if(u.role!=='admin'&&!fieldActions.has(p.type))return send(res,403,{error:'لا تملك صلاحية تنفيذ هذا الإجراء.'});let s=writeAction(p,u.name);return send(res,200,{state:safeState(s,u),public:C.publicState(s)})}
 return send(res,404,{error:'غير موجود.'});
 }catch(err){return send(res,400,{error:err instanceof SyntaxError?'طلب JSON غير صالح.':String(err.message||'تعذر تنفيذ الطلب.').slice(0,250)})}
});server.listen(PORT,HOST,()=>console.log(`IGU Youth Hub: http://${HOST}:${PORT} | SQLite: ${dbFile}`));
