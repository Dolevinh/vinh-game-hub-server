import express from "express";
import helmet from "helmet";
import crypto from "node:crypto";
import path from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const app = express();
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'","'unsafe-inline'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'","data:","https:"],connectSrc:["'self'","https://*.r2.cloudflarestorage.com"],objectSrc:["'none'"]}},crossOriginResourcePolicy:{policy:"cross-origin"}}));
app.use(express.json({limit:"1mb"}));
app.use(express.static("public"));

const {PORT="3000",ADMIN_KEY,R2_ACCOUNT_ID,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,R2_BUCKET,R2_PUBLIC_BASE_URL}=process.env;
const MAX_APK=1024*1024*1024, MAX_COVER=10*1024*1024;
const s3=new S3Client({region:"auto",endpoint:`https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,credentials:{accessKeyId:R2_ACCESS_KEY_ID||"",secretAccessKey:R2_SECRET_ACCESS_KEY||""}});

function adminOnly(req,res,next){
 const a=Buffer.from(req.get("x-admin-key")||""),b=Buffer.from(ADMIN_KEY||"");
 if(!b.length||a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(401).json({error:"Không có quyền quản trị."});
 next();
}
function safeName(n){return path.basename(String(n||"upload")).normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g,"-").slice(0,100)||"upload";}
function cleanId(v){return String(v||"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/đ/g,"d").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,60);}
function publicUrl(k){if(!R2_PUBLIC_BASE_URL)throw Error("Thiếu R2_PUBLIC_BASE_URL");return `${R2_PUBLIC_BASE_URL.replace(/\/$/,"")}/${k.split("/").map(encodeURIComponent).join("/")}`;}
async function readCatalog(){try{const r=await s3.send(new GetObjectCommand({Bucket:R2_BUCKET,Key:"catalog.json"}));return JSON.parse(await r.Body.transformToString());}catch(e){if(e.name==="NoSuchKey"||e.$metadata?.httpStatusCode===404)return [];throw e;}}
async function writeCatalog(a){await s3.send(new PutObjectCommand({Bucket:R2_BUCKET,Key:"catalog.json",Body:JSON.stringify(a,null,2),ContentType:"application/json; charset=utf-8",CacheControl:"public, max-age=30"}));}

app.get("/health",(_q,r)=>r.json({ok:true,service:"VĨNH GAME HUB"}));
app.get("/catalog.json",async(_q,r)=>{try{r.set("Cache-Control","public, max-age=30");r.json(await readCatalog());}catch(e){console.error("CATALOG ERROR:",e);r.status(503).json({error:"Chưa đọc được danh mục."});}});
app.post("/api/admin/check",adminOnly,(_q,r)=>r.json({ok:true,message:"Đăng nhập thành công."}));

// Tao URL PUT co ky; du lieu file di thang tu trinh duyet len R2.
app.post("/api/admin/upload-url",adminOnly,async(req,res)=>{
 try{
  const {kind,filename,contentType,size}=req.body||{},apk=kind==="apk",cover=kind==="cover";
  if(!apk&&!cover)return res.status(400).json({error:"Loại file không hợp lệ."});
  const max=apk?MAX_APK:MAX_COVER;
  if(!Number.isSafeInteger(size)||size<=0||size>max)return res.status(413).json({error:apk?"APK tối đa 1 GB.":"Ảnh bìa tối đa 10 MB."});
  const type=String(contentType||"").toLowerCase();
  if(apk&&!String(filename||"").toLowerCase().endsWith(".apk"))return res.status(400).json({error:"File phải có đuôi .apk."});
  if(cover&&!["image/png","image/jpeg","image/webp"].includes(type))return res.status(400).json({error:"Ảnh bìa chỉ nhận PNG/JPG/WEBP."});
  const token=crypto.randomUUID(),ext=apk?safeName(filename):(type==="image/png"?"png":type==="image/webp"?"webp":"jpg");
  const key=apk?`apks/pending/${token}-${ext}`:`covers/pending/${token}.${ext}`;
  const put=new PutObjectCommand({Bucket:R2_BUCKET,Key:key,ContentType:apk?"application/vnd.android.package-archive":type});
  const uploadUrl=await getSignedUrl(s3,put,{expiresIn:900});
  res.json({ok:true,key,uploadUrl,contentType:apk?"application/vnd.android.package-archive":type,expiresIn:900});
 }catch(e){console.error("PRESIGN ERROR:",e);res.status(500).json({error:"Không tạo được URL upload."});}
});

app.post("/api/admin/complete",adminOnly,async(req,res)=>{
 try{
  const {title,id:rawId,description="",version,versionCode=null,packageName,developer="",changelog="",category="Khác",apkKey,apkSizeBytes,coverKey=""}=req.body||{};
  if(!String(title||"").trim()||!String(version||"").trim())return res.status(400).json({error:"Tên game và phiên bản là bắt buộc."});
  const pkg=String(packageName||"").trim();
  if(!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg))return res.status(400).json({error:"Mã package không hợp lệ. Ví dụ: com.example.game"});
  if(versionCode!==null&&versionCode!==""&&(!Number.isSafeInteger(Number(versionCode))||Number(versionCode)<0))return res.status(400).json({error:"versionCode phải là số nguyên không âm."});
  const id=cleanId(rawId||title)||crypto.randomUUID();
  let apkUrl="",finalApkSize=null;
  if(apkKey){
   if(typeof apkKey!=="string"||!/^apks\/pending\/[a-f0-9-]+-/.test(apkKey))return res.status(400).json({error:"Khóa APK không hợp lệ."});
   const ah=await s3.send(new HeadObjectCommand({Bucket:R2_BUCKET,Key:apkKey}));
   if(!ah.ContentLength||ah.ContentLength>MAX_APK||Number(apkSizeBytes)!==Number(ah.ContentLength))return res.status(400).json({error:"Không tìm thấy APK hoặc dung lượng không khớp."});
   apkUrl=publicUrl(apkKey);finalApkSize=ah.ContentLength;
  }
  let coverUrl="";
  if(coverKey){
   if(typeof coverKey!=="string"||!/^covers\/pending\/[a-f0-9-]+\.(png|jpg|webp)$/.test(coverKey))return res.status(400).json({error:"Khóa ảnh bìa không hợp lệ."});
   const ch=await s3.send(new HeadObjectCommand({Bucket:R2_BUCKET,Key:coverKey}));
   if(!ch.ContentLength||ch.ContentLength>MAX_COVER)return res.status(400).json({error:"Ảnh bìa không hợp lệ."});
   coverUrl=publicUrl(coverKey);
  }
  const list=await readCatalog(),i=list.findIndex(x=>x.id===id),previous=i>=0?list[i]:null;
  if(!apkUrl){
   if(!previous?.apkUrl)return res.status(400).json({error:"Game mới bắt buộc phải tải lên file APK."});
   apkUrl=previous.apkUrl;finalApkSize=previous.apkSizeBytes||null;
  }
  const today=new Date().toISOString().slice(0,10);
  const history=Array.isArray(previous?.versionHistory)?previous.versionHistory.slice():[];
  const versionChanged=!!previous&&(previous.version!==String(version).trim()||previous.apkUrl!==apkUrl);
  if(versionChanged){
   history.unshift({version:previous.version||"",versionCode:previous.versionCode??null,apkUrl:previous.apkUrl||"",apkSizeBytes:previous.apkSizeBytes||null,updatedAt:previous.updatedAt||today});
  }
  const game={
   ...(previous||{}),id,title:String(title).trim(),description:String(description).trim(),
   version:String(version).trim(),versionCode:versionCode===""||versionCode===null?null:Number(versionCode),
   packageName:pkg,developer:String(developer||"").trim(),changelog:String(changelog||"").trim(),
   category:String(category||"Khác").trim(),apkUrl,
   coverUrl:coverUrl||(previous?.coverUrl||""),updatedAt:today,apkSizeBytes:finalApkSize,
   size:finalApkSize?`${(finalApkSize/1048576).toFixed(1)} MB`:(previous?.size||""),versionHistory:history.slice(0,20)
  };
  if(i>=0)list[i]=game;else list.unshift(game);
  await writeCatalog(list);
  res.status(previous?200:201).json({ok:true,game,message:previous?"Đã cập nhật phiên bản game.":"Đã đăng game lên thư viện."});
 }catch(e){console.error("COMPLETE ERROR:",e);res.status(500).json({error:"Đã tải file nhưng không thể cập nhật catalog. Kiểm tra log Render."});}
});

app.delete("/api/admin/games/:id",adminOnly,async(req,res)=>{
 try{const a=await readCatalog(),b=a.filter(g=>g.id!==req.params.id);if(a.length===b.length)return res.status(404).json({error:"Không tìm thấy game."});await writeCatalog(b);res.json({ok:true,message:"Đã gỡ khỏi danh mục. File cũ vẫn nằm trong kho."});}
 catch(e){console.error("DELETE ERROR:",e);res.status(500).json({error:"Không thể gỡ game."});}
});
app.use((e,_q,r,_n)=>{console.error("SERVER ERROR:",e);r.status(500).json({error:"Máy chủ gặp lỗi."});});
app.listen(Number(PORT),()=>console.log(`VĨNH GAME HUB API listening on ${PORT}`));
