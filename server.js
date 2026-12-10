import express from "express";
import helmet from "helmet";
import multer from "multer";
import crypto from "node:crypto";
import path from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";

const app = express();
app.use(helmet({crossOriginResourcePolicy:{policy:"cross-origin"}}));
app.use(express.json({limit:"1mb"}));
app.use(express.static("public"));

const {PORT="3000",ADMIN_KEY,R2_ACCOUNT_ID,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,R2_BUCKET,R2_PUBLIC_BASE_URL}=process.env;
const s3 = new S3Client({
  region:"auto", endpoint:`https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials:{accessKeyId:R2_ACCESS_KEY_ID||"",secretAccessKey:R2_SECRET_ACCESS_KEY||""}
});
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:700*1024*1024,files:2}});
function adminOnly(req,res,next){
  const a=Buffer.from(req.get("x-admin-key")||""), b=Buffer.from(ADMIN_KEY||"");
  if(!b.length||a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(401).json({error:"Không có quyền quản trị."});
  next();
}
async function readCatalog(){
  try { const o=await s3.send(new GetObjectCommand({Bucket:R2_BUCKET,Key:"catalog.json"})); return JSON.parse(await o.Body.transformToString()); }
  catch(e){if(e.name==="NoSuchKey"||e.$metadata?.httpStatusCode===404)return [];throw e;}
}
async function writeCatalog(items){
  await s3.send(new PutObjectCommand({Bucket:R2_BUCKET,Key:"catalog.json",Body:JSON.stringify(items,null,2),ContentType:"application/json; charset=utf-8",CacheControl:"public, max-age=30"}));
}
function safeName(n){return path.basename(n).normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g,"-").slice(0,100)||"upload";}
function publicUrl(key){return `${R2_PUBLIC_BASE_URL.replace(/\/$/,"")}/${key.split("/").map(encodeURIComponent).join("/")}`;}

app.get("/health",(_q,r)=>r.json({ok:true,service:"VĨNH GAME HUB"}));
app.get("/catalog.json",async(_q,r)=>{try{r.set("Cache-Control","public, max-age=30");r.json(await readCatalog());}catch(e){console.error(e);r.status(503).json({error:"Chưa đọc được danh mục."});}});
app.post("/api/admin/check",adminOnly,(_q,r)=>r.json({ok:true}));
app.post("/api/admin/games",adminOnly,upload.fields([{name:"apk",maxCount:1},{name:"cover",maxCount:1}]),async(req,res)=>{
 try{
  const apk=req.files?.apk?.[0]; if(!apk)return res.status(400).json({error:"Chưa chọn APK."});
  if(!apk.originalname.toLowerCase().endsWith(".apk"))return res.status(400).json({error:"File phải có đuôi .apk."});
  const {title,description="",version,category="Khác",updatedAt=new Date().toISOString().slice(0,10)}=req.body;
  if(!title?.trim()||!version?.trim())return res.status(400).json({error:"Tên game và phiên bản là bắt buộc."});
  const id=(req.body.id||title).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/đ/g,"d").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,60)||crypto.randomUUID();
  const apkKey=`apks/${id}/${Date.now()}-${safeName(apk.originalname)}`;
  await s3.send(new PutObjectCommand({Bucket:R2_BUCKET,Key:apkKey,Body:apk.buffer,ContentType:"application/vnd.android.package-archive"}));
  let coverUrl="";
  const cover=req.files?.cover?.[0];
  if(cover){
   if(!["image/png","image/jpeg","image/webp"].includes(cover.mimetype))return res.status(400).json({error:"Ảnh bìa chỉ nhận PNG/JPG/WEBP."});
   const ext=cover.mimetype==="image/png"?"png":cover.mimetype==="image/webp"?"webp":"jpg";
   const ck=`covers/${id}/${Date.now()}.${ext}`;
   await s3.send(new PutObjectCommand({Bucket:R2_BUCKET,Key:ck,Body:cover.buffer,ContentType:cover.mimetype}));
   coverUrl=publicUrl(ck);
  }
  const catalog=await readCatalog();
  const game={id,title:title.trim(),description:description.trim(),version:version.trim(),category:category.trim(),apkUrl:publicUrl(apkKey),coverUrl,updatedAt,apkSizeBytes:apk.size};
  const ix=catalog.findIndex(x=>x.id===id); if(ix>=0)catalog[ix]=game;else catalog.unshift(game);
  await writeCatalog(catalog);res.status(201).json({ok:true,game,message:"Đã đăng game lên thư viện."});
 }catch(e){console.error(e);res.status(500).json({error:"Đăng game thất bại. Kiểm tra cấu hình kho lưu trữ."});}
});
app.delete("/api/admin/games/:id",adminOnly,async(req,res)=>{
 try{const list=await readCatalog(),next=list.filter(x=>x.id!==req.params.id);if(next.length===list.length)return res.status(404).json({error:"Không tìm thấy game."});await writeCatalog(next);res.json({ok:true,message:"Đã gỡ khỏi danh mục. File APK cũ vẫn nằm trong kho."});}
 catch(e){console.error(e);res.status(500).json({error:"Không thể gỡ game."});}
});
app.listen(Number(PORT),()=>console.log(`VĨNH GAME HUB API listening on ${PORT}`));
