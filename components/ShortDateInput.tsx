'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import {
  applyMaskedDateInput,
  applyMaskedDateKey,
  dateSegmentBounds,
  MaskedDateEdit,
  normalizeShortDate,
  shortDate,
} from '@/lib/date-only';

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  id?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  describedBy?: string;
  invalid?: boolean;
  onCommit?: (value: string, source: 'input' | 'blur' | 'calendar') => void;
  className?: string;
  /** 날짜 표시 및 고정 마스크 구분자: 26-08-20(기본) 또는 26.08.20 */
  separator?: '-' | '.';
}

export function ShortDateInput({
  value,
  onChange,
  label,
  disabled,
  id,
  inputRef,
  describedBy,
  invalid,
  onCommit,
  className,
  separator = '-',
}: Props) {
  const generated = useId();
  const nativeRef = useRef<HTMLInputElement>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const fieldRef = inputRef || ownRef;
  const fieldId = id || generated;
  const [text, setText] = useState<string>(() => shortDate(value, separator));
  const [touched, setTouched] = useState<boolean>(false);
  const textRef = useRef<string>(text);
  textRef.current = text;
  const pendingSelectionRef = useRef<[number, number] | null>(null);
  const pointerDownRef = useRef<boolean>(false);
  const preserveDraft = !!onCommit;

  // 외부에서 날짜가 바뀌면 동기화하되, 사용자가 입력 중인 임시 마스크 텍스트는 덮어쓰지 않는다.
  useEffect(() => {
    const isFocused = typeof document !== 'undefined' && fieldRef.current === document.activeElement;
    if (isFocused && (preserveDraft || value === textRef.current || normalizeShortDate(textRef.current) === value)) {
      return;
    }
    setText(shortDate(value, separator));
    setTouched(false);
  }, [value, preserveDraft, fieldRef, separator]);

  // 마스크 갱신 직후 커서·구간 선택 위치를 복원한다.
  useEffect(() => {
    const pending = pendingSelectionRef.current;
    const el = fieldRef.current;
    if (!pending || !el) return;
    pendingSelectionRef.current = null;
    if (typeof document !== 'undefined' && document.activeElement === el) {
      el.setSelectionRange(pending[0], pending[1]);
    }
  }, [text, fieldRef]);

  const parsed = normalizeShortDate(text);
  const error = touched && !!text && parsed === null;

  function applyEdit(edit: MaskedDateEdit, composing = false): void {
    const changed = edit.text !== textRef.current;
    if (changed) {
      pendingSelectionRef.current = [edit.selectionStart, edit.selectionEnd];
      setText(edit.text);
      setTouched(false);
      const iso = normalizeShortDate(edit.text);
      onChange(iso === null ? edit.text : iso);
      if (!composing && iso && edit.completedLastSegment) {
        onCommit?.(iso, 'input');
      }
      return;
    }
    const el = fieldRef.current;
    if (el && typeof document !== 'undefined' && document.activeElement === el) {
      el.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing || e.key === 'Process' || e.key === 'Unidentified') {
      return;
    }
    const el = e.currentTarget;
    const start = el.selectionStart ?? textRef.current.length;
    const end = el.selectionEnd ?? textRef.current.length;
    const edit = applyMaskedDateKey(textRef.current, start, end, e.key, separator);
    if (!edit) return;
    e.preventDefault();
    applyEdit(edit, false);
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>): void {
    const composing = !!(e.nativeEvent as InputEvent | undefined)?.isComposing;
    applyEdit(applyMaskedDateInput(e.target.value, separator), composing);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>): void {
    const pasted = e.clipboardData?.getData('text') ?? '';
    if (!pasted) return;
    e.preventDefault();
    applyEdit(applyMaskedDateInput(pasted, separator), false);
  }

  function handleFocus(e: React.FocusEvent<HTMLInputElement>): void {
    if (pointerDownRef.current) return;
    const el = e.currentTarget;
    if (textRef.current.length !== 8) return;
    requestAnimationFrame(() => {
      if (typeof document !== 'undefined' && document.activeElement === el && el.value.length === 8) {
        el.setSelectionRange(0, 2);
      }
    });
  }

  function handleMouseUp(e: React.MouseEvent<HTMLInputElement>): void {
    pointerDownRef.current = false;
    const el = e.currentTarget;
    if (el.value.length !== 8 || el.selectionStart !== el.selectionEnd) return;
    const [s, end] = dateSegmentBounds(el.selectionStart ?? 0);
    el.setSelectionRange(s, end);
  }

  function choose(iso: string): void {
    setText(shortDate(iso, separator));
    setTouched(false);
    onChange(iso);
    onCommit?.(iso, 'calendar');
  }

  return (
    <span className="short-date-field">
      <input
        ref={fieldRef}
        id={fieldId}
        className={className}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={8}
        placeholder={`YY${separator}MM${separator}DD`}
        aria-label={label}
        aria-describedby={error ? `${fieldId}-hint` : describedBy}
        aria-invalid={invalid || error}
        disabled={disabled}
        value={text}
        onPointerDown={() => { pointerDownRef.current = true; }}
        onFocus={handleFocus}
        onMouseUp={handleMouseUp}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onChange={handleChange}
        onBlur={e => {
          pointerDownRef.current = false;
          setTouched(true);
          if (parsed !== null) setText(shortDate(parsed, separator));
          if (e.relatedTarget instanceof Node && e.currentTarget.closest('form')?.contains(e.relatedTarget)) {
            if (onCommit) onChange(parsed === null ? text : parsed);
            return;
          }
          onCommit?.(parsed === null ? text : parsed, 'blur');
        }}
      />
      <button
        type="button"
        className="short-date-picker"
        disabled={disabled}
        aria-label={`${label} 달력 열기`}
        title="달력에서 선택"
        onClick={e => {
          e.preventDefault();
          const picker = nativeRef.current;
          if (!picker) return;
          try {
            if (typeof picker.showPicker === 'function') picker.showPicker();
            else fieldRef.current?.focus();
          } catch {
            fieldRef.current?.focus();
          }
        }}
      >
        <CalendarDays size={14} aria-hidden="true" />
      </button>
      <input
        ref={nativeRef}
        type="date"
        className="short-date-native"
        aria-hidden="true"
        tabIndex={-1}
        disabled={disabled}
        value={normalizeShortDate(value) || ''}
        onChange={e => choose(e.target.value)}
        onInput={e => choose(e.currentTarget.value)}
      />
      <span id={`${fieldId}-hint`} className="sr-only">
        {error ? '올바른 날짜를 입력해주세요. ' : ''}
        예: 26{separator}08{separator}20. 연·월·일 2자리씩 숫자로 입력합니다.
      </span>
    </span>
  );
}
