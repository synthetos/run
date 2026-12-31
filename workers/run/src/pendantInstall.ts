import {pendantStores} from '@synthetos/contracts';

function button(address:string,host:string,label:string){
  if(!address) return '';
  const url=URL.parse(address);
  if(!url || url.protocol!=='https:' || url.host!==host || url.username || url.password || url.hash) return '';
  return `<a href="${url.href.replaceAll('&','&amp;').replaceAll('"','&quot;')}" rel="noreferrer">${label}</a>`;
}

// The top bar's lockup, inline so the page needs no script and no extra file. The colours come from the
// stylesheet, and the test holds the shapes to apps/web/src/brand/run-wordmark.svg.
const crosshair=`<svg class="crosshair" width="24" height="24" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="14" cy="14" r="9"/><path d="M14 0v9m0 10v9M0 14h9m10 0h9"/></svg>`;
const wordmark=`<svg class="wordmark" height="27" viewBox="-2 2 66 46" role="img" aria-label="Run">
<g fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
<path d="M4 40V16M4 25a9 9 0 0 1 9-9"/><path d="M20 16v16a8 8 0 0 0 16 0V16M36 16v24"/>
<path d="M44 40V16" stroke-dasharray="0.01 7.14"/><path class="feed" d="M44 24a8 8 0 0 1 16 0v16"/></g>
<circle class="tool" cx="60" cy="40" r="3.4"/></svg>`;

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
<header>${crosshair}<span>Synthetos</span>${wordmark}</header>
<main><img src="/pendant-install.png" width="104" height="104" alt="">
<h1>Run Pendant</h1>
<p>Open the Run Pendant app on your phone and scan the code again.</p></main>
<section><h2>No app yet?</h2>${links || '<p>It is not in the App Store yet.</p>'}</section>
</body></html>`;
}
