import {pendantStores} from '@synthetos/contracts';

function button(address:string,host:string,label:string){
  if(!address) return '';
  const url=URL.parse(address);
  if(!url || url.protocol!=='https:' || url.host!==host || url.username || url.password || url.hash) return '';
  return `<a href="${url.href.replaceAll('&','&amp;').replaceAll('"','&quot;')}" rel="noreferrer">${label}</a>`;
}

// No request data, script, credential or pairing operation belongs on this page.
export function installPage(stores=pendantStores){
  const links=button(stores.apple,'apps.apple.com','App Store')+
    button(stores.google,'play.google.com','Google Play');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>Run Pendant</title><link rel="stylesheet" href="/pendant-install.css">
</head><body>
<header><span aria-hidden="true">⌖</span> Synthetos <b>run</b></header>
<main><img src="/pendant-install.png" width="104" height="104" alt="">
<h1>Run Pendant</h1>
<p>Open the Run Pendant app on your phone and scan the code again.</p></main>
<section><h2>No app yet?</h2>${links || '<p>It is not in the App Store yet.</p>'}</section>
</body></html>`;
}
