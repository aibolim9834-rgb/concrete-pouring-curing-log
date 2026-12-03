'use client';

import React,{useEffect,useId,useRef,useState} from 'react';
import {CalendarDays} from 'lucide-react';
import {hyphenateShortDate,normalizeShortDate,shortDate} from '@/lib/date-only';

interface Props {
  value:string;onChange:(value:string)=>void;label:string;disabled?:boolean;
  id?:string;inputRef?:React.RefObject<HTMLInputElement | null>;describedBy?:string;invalid?:boolean;
  onCommit?:(value:string,source:'input'|'blur'|'calendar')=>void;className?:string;
  /** How the date is shown and auto-formatted while typing: 26-08-20 (default) or 26.08.20. Every form is still accepted. */
  separator?:'-'|'.';
}
export function ShortDateInput({value,onChange,label,disabled,id,inputRef,describedBy,invalid,onCommit,className,separator='-'}:Props) {
  const generated=useId(),nativeRef=useRef<HTMLInputElement>(null),ownRef=useRef<HTMLInputElement>(null);
  const fieldRef=inputRef || ownRef,fieldId=id || generated;
  const [text,setText]=useState(()=>shortDate(value,separator)),[touched,setTouched]=useState(false);
  const textRef = useRef(text); textRef.current = text;
  const preserveDraft=!!onCommit;
  // While typing, a value that only echoes the text (26-09-1 → 2026-09-01) must not rewrite it, or the next digit lands after a padded 0.
  useEffect(()=>{if(fieldRef.current===document.activeElement && (preserveDraft || normalizeShortDate(textRef.current)===value))return;setText(shortDate(value,separator));setTouched(false);},[value,preserveDraft,fieldRef,separator]);
  const parsed=normalizeShortDate(text),error=touched && !!text && parsed===null;
  // Only text typed at the end is reformatted, so deleting or fixing a middle digit behaves as typed.
  function typed(field:HTMLInputElement,event:Event){
    const e=event as InputEvent,composing=!!e.isComposing,raw=field.value;
    input(composing || (e.inputType || '').startsWith('delete') || field.selectionEnd!==raw.length?raw:hyphenateShortDate(raw,separator),composing);
  }
  function input(raw:string,composing:boolean){setText(raw);setTouched(false);const iso=normalizeShortDate(raw);onChange(iso===null?raw:iso);if(!composing && iso && /^(?:\d{6}|\d{2}[-./]\d{2}[-./]\d{2}|\d{4}-\d{2}-\d{2})$/.test(raw.trim()))onCommit?.(iso,'input');}
  function choose(iso:string){setText(shortDate(iso,separator));setTouched(false);onChange(iso);onCommit?.(iso,'calendar');}
  return <span className="short-date-field">
    <input ref={fieldRef} id={fieldId} className={className} type="text" inputMode="numeric" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={10} placeholder={`YY${separator}MM${separator}DD`} aria-label={label} aria-describedby={error?`${fieldId}-hint`:describedBy} aria-invalid={invalid || error} disabled={disabled} value={text} onInput={e=>typed(e.currentTarget,e.nativeEvent)} onChange={e=>typed(e.target,e.nativeEvent)} onBlur={e=>{setTouched(true);if(parsed!==null)setText(shortDate(parsed,separator));if(e.relatedTarget instanceof Node && e.currentTarget.closest('form')?.contains(e.relatedTarget)){if(onCommit)onChange(parsed===null?text:parsed);return;}onCommit?.(parsed===null?text:parsed,'blur');}}/>
    <button type="button" className="short-date-picker" disabled={disabled} aria-label={`${label} 달력 열기`} title="달력에서 선택" onClick={e=>{e.preventDefault();const picker=nativeRef.current;if(!picker)return;try{if(typeof picker.showPicker==='function')picker.showPicker();else fieldRef.current?.focus();}catch{fieldRef.current?.focus();}}}><CalendarDays size={14} aria-hidden="true"/></button>
    <input ref={nativeRef} type="date" className="short-date-native" aria-hidden="true" tabIndex={-1} disabled={disabled} value={normalizeShortDate(value) || ''} onChange={e=>choose(e.target.value)} onInput={e=>choose(e.currentTarget.value)}/>
    <span id={`${fieldId}-hint`} className="sr-only">{error?'올바른 날짜를 입력해주세요. ':''}예: 26{separator}08{separator}20 또는 260820. 연도 00~99는 2000~2099년입니다.</span>
  </span>;
}
