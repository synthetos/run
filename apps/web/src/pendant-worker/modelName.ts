// A model is a label, never an identifier. Reject hidden characters before
// trimming so an invalid name cannot be transformed into a plausible one.
export function modelName(kind:2|3, suffix:Uint8Array){
  if(kind===2) return 'iPhone';
  const fallback='Android phone';
  if(!suffix.length || suffix.length>48) return fallback;
  try{
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(suffix);
    if(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(text)) return fallback;
    return text.trim()||fallback;
  }catch{return fallback;}
}
