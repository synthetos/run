/** @jsxImportSource preact */
import {words} from './pairWords.ts';
type Mode='icon'|'ok'|'busy'|'open';
function dialSize(mode:Mode){
  return {icon:30,ok:150,busy:120,open:130}[mode];
}
export function Dial({mode}:{mode:Mode}){
  const icon=mode==='icon',ok=mode==='ok',busy=mode==='busy';
  const blue=icon?'#7db0f5':mode==='open'?'var(--muted)':'var(--blue)';
  const size=dialSize(mode);
  return <svg aria-hidden="true" class={'dial-'+mode} width={size} height={size} viewBox="0 0 120 120">
    {icon && <><rect width="120" height="120" rx="27" fill="#101a22"/><circle cx="60" cy="60" r="40" fill="#1f303d"/></>}
    {(icon||ok) && Array.from({length:24},(_,i)=>{
      const main=i%6===0;
      const ink=icon?'#e4ebf0':'var(--ink)';
      return <line key={i} transform={'rotate('+i*15+' 60 60)'} x1="60" x2="60"
        y1={icon?9:main?1.6:3.4} y2={icon?(main?16:14):main?8.6:7.4}
        stroke={main?ink:icon?'#6d8496':'var(--field)'} stroke-width={main?2.4:1.8}
        stroke-linecap="round" style={{animationDelay:(60+((i+6)%24)*20)+'ms'}}/>;
    })}
    {busy && <circle cx="60" cy="60" r="46" fill="none" stroke="var(--rule)" stroke-width="4"/>}
    {!icon && <path d="M14 60A46 46 0 1 1 106 60A46 46 0 1 1 14 60" fill="none" pathLength="100"
      stroke={mode==='open'?'var(--field)':blue} stroke-width="4" stroke-linecap="round"
      stroke-dasharray={ok?'100':busy?'18 82':'70 100'}/>}
    <g transform={'translate(60 60) scale('+(icon?1.875:2)+') translate(-52 -28)'} fill="none" stroke-width="3.4" stroke-linecap="round">
      <path d="M44 40V16" stroke={icon?'#e4ebf0':mode==='open'?'var(--field)':'var(--ink)'} stroke-dasharray="0.01 7.14"/>
      <path d="M44 24a8 8 0 0 1 16 0v16" stroke={blue}/>
      <circle cx="60" cy="40" r="3.4" fill={blue}/>
    </g>
  </svg>;
}
export function Phone(){
  return <svg aria-hidden="true" width="26" height="36" viewBox="0 0 26 36" fill="none" stroke="currentColor" stroke-width="1.9">
    <rect x="3" y="2" width="20" height="32" rx="4.5"/><path d="M10 6.5h6M11 29.5h4" stroke-linecap="round"/>
  </svg>;
}
export function ScanPhone(){
  return <svg viewBox="0 0 92 172" width="92" height="172" aria-hidden="true" fill="none">
    <rect x="2" y="2" width="88" height="168" rx="16" fill="var(--sheet)" stroke="var(--ink)" stroke-width="2.4"/>
    <rect x="34" y="9" width="24" height="6" rx="3" fill="var(--ink)"/>
    <g stroke="var(--blue)" stroke-width="3" stroke-linecap="round">
      <path d="M20 58v-10h10M62 48h10v10M72 104v10H62M30 114H20v-10"/></g>
    <g transform="translate(29 64)"><rect width="34" height="34" rx="2" fill="#fff" stroke="var(--rule)"/>
      <path d="M3 3h9v9H3zM22 3h9v9h-9zM3 22h9v9H3z" fill="#0f1a22"/><path d="M5.5 5.5h4v4h-4zM24.5 5.5h4v4h-4zM5.5 24.5h4v4h-4z" fill="#fff"/>
      <path d="M15 4h3v3h-3zM16 16h3v3h-3zM22 22h3v3h-3zM27 27h3v3h-3zM15 26h3v3h-3zM22 16h3v3h-3z" fill="#0f1a22"/></g>
    <rect x="22" y="134" width="48" height="14" rx="7" fill="var(--blue)"/>
    <text x="46" y="144.5" text-anchor="middle" font-family="IBM Plex Sans" font-size="9" font-weight="600" fill="var(--on-blue)">{words.scan}</text>
  </svg>;
}

/** Six bars, never the phone's actual number. */
export function NumberPhone(){
  return <svg viewBox="0 0 92 172" width="70.6" height="132" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="88" height="168" rx="16" fill="var(--sheet)" stroke="var(--ink)" stroke-width="2.4"/>
    <rect x="34" y="9" width="24" height="6" rx="3" fill="var(--ink)"/>
    <rect x="7.5" y="66" width="77" height="41" rx="5" fill="var(--paper)" stroke="var(--rule)" stroke-width="1.5"/>
    {Array.from({length:6},(_,i)=><rect key={i} x={13+i*10.4+(i>2?5:0)} y="78" width="7.4" height="17" rx="2" fill="var(--blue)"/>)}
    <rect x="22" y="134" width="48" height="14" rx="7" stroke="var(--rule)" stroke-width="2"/>
  </svg>;
}
