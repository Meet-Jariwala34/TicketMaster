import {randomUUID} from 'node:crypto';
import {json} from 'express';
import sharp from 'sharp';
import {Problem} from '@ticketing/identity';

// Only authenticated draft writes accept the larger envelope.
export const draftBody=json({type:'application/vnd.ticketing.draft+json',limit:'2800kb',inflate:false});

export async function prepareThumbnail(req,res,next) {
  const data=req.body;
  if (!data || typeof data!=='object') return next();
  const {thumbnail}=data;
  delete data.thumbnail;
  if (Buffer.byteLength(JSON.stringify(data))>16384) throw new Problem(413,'BODY_TOO_LARGE');
  if (typeof data.posterAssetId==='string' && data.posterAssetId.startsWith('thumb_')) throw new Problem(400,'INVALID_INPUT');
  if (thumbnail===undefined) return next();
  if (thumbnail===null) {
    req.thumbnail=null;
    data.posterAssetId=null;
    return next();
  }
  try {
    if (typeof thumbnail!=='string') throw Error();
    const match=/^data:image\/(jpeg|png|webp);base64,/.exec(thumbnail);
    if (!match) throw Error();
    const encoded=thumbnail.slice(match[0].length);
    const bytes=Buffer.from(encoded,'base64');
    if(bytes.length>2097152 || bytes.toString('base64')!==encoded) throw Error();
    const input=sharp(bytes,{limitInputPixels:16000000,failOn:'warning'});
    const {format,pages}=await input.metadata();
    if (format!==match[1] || pages>1) throw Error();
    req.thumbnail=await input.rotate().resize(1320,840,{fit:'cover',withoutEnlargement:true})
      .webp({quality:82}).toBuffer();
    data.posterAssetId='thumb_'+randomUUID();
  } catch {throw new Problem(415,'INVALID_THUMBNAIL');}
  next();
}

export async function saveDraft(db,req,write) {
  const result=await write();
  if (req.thumbnail!==undefined || Object.hasOwn(req.body,'posterAssetId')) {
    await db.query('SELECT save_thumbnail($1,$2,$3)',[result.id,result.version,req.thumbnail??null]);
  }
  return result;
}
