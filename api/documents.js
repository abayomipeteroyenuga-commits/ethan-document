import { neon } from "@neondatabase/serverless";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { randomUUID } from "node:crypto";

const sql = neon(process.env.DATABASE_URL);
const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
const s3 = new S3Client({
  region: process.env.AWS_REGION,
  endpoint: process.env.AWS_ENDPOINT_URL_S3,
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
  }
});
const BUCKET = process.env.NEON_STORAGE_BUCKET;
const MAX_BYTES = 50 * 1024 * 1024;
const MIME_EXT = new Map([
  ["application/pdf","pdf"],["text/plain","txt"],["text/csv","csv"],
  ["text/html","html"],["application/rtf","rtf"],
  ["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"],
  ["image/gif","gif"],["application/vnd.openxmlformats-officedocument.wordprocessingml.document","docx"],
  ["application/msword","doc"],["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","xlsx"],
  ["application/vnd.ms-excel","xls"],["application/vnd.openxmlformats-officedocument.presentationml.presentation","pptx"],
  ["application/vnd.ms-powerpoint","ppt"]
]);
function send(res,status,body){res.status(status).setHeader("Cache-Control","no-store").json(body)}
async function authenticatedUser(req){
  const header=req.headers.authorization||"";
  const token=header.startsWith("Bearer ")?header.slice(7):"";
  if(!token) throw Object.assign(new Error("Sign in required"),{status:401});
  const {payload}=await jwtVerify(token,jwks,{algorithms:["EdDSA"]});
  const id=payload.sub||payload.user_id||payload.userId;
  if(typeof id!=="string"||!id) throw Object.assign(new Error("Invalid account token"),{status:401});
  return id;
}
function safeName(value){return String(value||"Document").replace(/[\\/:*?"<>|\u0000-\u001f]/g,"-").trim().slice(0,255)||"Document"}
export default async function handler(req,res){
  try{
    const userId=await authenticatedUser(req);
    if(req.method==="GET"){
      if(req.query.action==="download"){
        const id=String(req.query.id||"");
        const rows=await sql`SELECT id, storage_key, name FROM ethan_document.documents WHERE id=${id} AND owner_id=${userId} AND status='ready' AND is_trashed=false LIMIT 1`;
        if(!rows.length) return send(res,404,{error:"Document not found"});
        const url=await getSignedUrl(s3,new GetObjectCommand({Bucket:BUCKET,Key:rows[0].storage_key,ResponseContentDisposition:`attachment; filename="${safeName(rows[0].name)}"`}),{expiresIn:180});
        return send(res,200,{url,expiresIn:180});
      }
      const rows=await sql`SELECT id,name,mime_type,size_bytes,is_starred,is_trashed,folder_id,created_at,updated_at FROM ethan_document.documents WHERE owner_id=${userId} AND status='ready' AND is_trashed=false ORDER BY created_at DESC LIMIT 500`;
      return send(res,200,{documents:rows});
    }
    if(req.method==="POST"){
      const body=req.body||{};
      if(body.action==="presign"){
        const name=safeName(body.name), mime=String(body.mimeType||"application/octet-stream"), size=Number(body.size);
        if(!MIME_EXT.has(mime)) return send(res,415,{error:"This file type is not supported"});
        if(!Number.isSafeInteger(size)||size<1||size>MAX_BYTES) return send(res,413,{error:"Files must be between 1 byte and 50 MB"});
        const id=randomUUID(), key=`${userId}/${id}.${MIME_EXT.get(mime)}`;
        await sql`INSERT INTO ethan_document.documents (id,owner_id,name,storage_key,mime_type,size_bytes,status) VALUES (${id},${userId},${name},${key},${mime},${size},'pending')`;
        const url=await getSignedUrl(s3,new PutObjectCommand({Bucket:BUCKET,Key:key,ContentType:mime}),{expiresIn:300});
        return send(res,200,{id,url,method:"PUT",headers:{"Content-Type":mime},expiresIn:300});
      }
      if(body.action==="confirm"){
        const id=String(body.id||"");
        const rows=await sql`SELECT id,storage_key,size_bytes,mime_type FROM ethan_document.documents WHERE id=${id} AND owner_id=${userId} AND status='pending' LIMIT 1`;
        if(!rows.length) return send(res,404,{error:"Pending upload not found"});
        const head=await s3.send(new HeadObjectCommand({Bucket:BUCKET,Key:rows[0].storage_key}));
        if(!head.ContentLength||head.ContentLength!==Number(rows[0].size_bytes)||head.ContentLength>MAX_BYTES||head.ContentType!==rows[0].mime_type){
          await s3.send(new DeleteObjectCommand({Bucket:BUCKET,Key:rows[0].storage_key}));
          await sql`UPDATE ethan_document.documents SET status='failed' WHERE id=${id} AND owner_id=${userId}`;
          return send(res,400,{error:"Uploaded file validation failed"});
        }
        await sql`UPDATE ethan_document.documents SET status='ready',updated_at=now() WHERE id=${id} AND owner_id=${userId}`;
        return send(res,200,{success:true,id});
      }
      return send(res,400,{error:"Unknown action"});
    }
    if(req.method==="PATCH"){
      const {id,action,value}=req.body||{};
      if(!id) return send(res,400,{error:"Document id required"});
      if(action==="rename"){
        const name=safeName(value);
        const rows=await sql`UPDATE ethan_document.documents SET name=${name},updated_at=now() WHERE id=${id} AND owner_id=${userId} AND status='ready' RETURNING id,name`;
        return rows.length?send(res,200,{document:rows[0]}):send(res,404,{error:"Document not found"});
      }
      if(action==="star"){
        const starred=Boolean(value);
        const rows=await sql`UPDATE ethan_document.documents SET is_starred=${starred},updated_at=now() WHERE id=${id} AND owner_id=${userId} AND status='ready' RETURNING id,is_starred`;
        return rows.length?send(res,200,{document:rows[0]}):send(res,404,{error:"Document not found"});
      }
      return send(res,400,{error:"Unknown action"});
    }
    if(req.method==="DELETE"){
      const id=String(req.query.id||req.body?.id||"");
      const rows=await sql`SELECT storage_key FROM ethan_document.documents WHERE id=${id} AND owner_id=${userId} LIMIT 1`;
      if(!rows.length) return send(res,404,{error:"Document not found"});
      await s3.send(new DeleteObjectCommand({Bucket:BUCKET,Key:rows[0].storage_key}));
      await sql`DELETE FROM ethan_document.documents WHERE id=${id} AND owner_id=${userId}`;
      return send(res,200,{success:true});
    }
    res.setHeader("Allow","GET, POST, PATCH, DELETE");
    return send(res,405,{error:"Method not allowed"});
  }catch(error){
    const status=error.status|| (error.code==="ERR_JWT_EXPIRED"||error.code==="ERR_JWS_INVALID"?401:500);
    console.error("Ethan Document API error:",status,error.message);
    return send(res,status,{error:status===401?"Your session has expired. Please sign in again.":"The document request could not be completed"});
  }
}