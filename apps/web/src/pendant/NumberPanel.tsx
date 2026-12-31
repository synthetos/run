/** @jsxImportSource preact */
import {useLayoutEffect,useRef,useState} from 'preact/hooks';
import type {PageState} from './pairPage.ts';
import {NumberPhone} from './PairMarks.tsx';
import {words as w} from './pairWords.ts';

type Props={state:Extract<PageState,{phase:'digits'}>;cancel:()=>void};

export function NumberPanel({state,cancel}:Props){
  const [value,set]=useState('');
  const input=useRef<HTMLInputElement>(null);
  useLayoutEffect(()=>{input.current?.focus({preventScroll:true});},[]);
  const wrong=state.left<3;
  const send=()=>{if(value.length===6) state.answer(value);};
  return <>
    <div class="pair-body pair-entry">
      <div class="pair-who"><NumberPhone/><b>{state.name??w.android}</b></div>
      <label for="pair-input" aria-live="polite">{wrong?w.check:w.question}</label>
      <div class="pair-field" data-error={wrong}>
        {Array.from({length:6},(_,i)=><span aria-hidden="true" class={value.length===i?'at':undefined} key={i}>{value[i]}</span>)}
        <input id="pair-input" type="text" inputmode="numeric" autoComplete="off" ref={input}
          aria-invalid={wrong} value={value}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();send();}}}
          onInput={e=>set(e.currentTarget.value=e.currentTarget.value.replace(/[^0-9]/g,'').slice(0,6))}/>
      </div>
      <div class="pair-time">{wrong && <span>{w.tries(state.left)}</span>}
        <progress max={60} value={state.seconds} aria-label={w.ends(state.seconds)}/>
        <span>{w.ends(state.seconds)}</span></div>
    </div>
    <div class="pair-foot">
      <button type="button" onClick={cancel}>{w.cancel}</button>
      <button type="button" class="pair-main" disabled={value.length!==6} onClick={send}>{w.submit}</button>
    </div>
  </>;
}
