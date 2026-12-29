import { useEffect, useId, useRef, useState } from 'react';

export default function ProfilePhotoControl({ fullName, photoUrl, disabled, pending, onUpload, onRemove }) {
  const [failedPhoto, setFailedPhoto] = useState(null);
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const inputRef = useRef(null);
  const focusLastRef = useRef(false);
  const menuId = useId();
  const names = fullName.trim().split(/\s+/);
  const initials = `${names[0]?.charAt(0) || ''}${names.length > 1 ? names.at(-1).charAt(0) : ''}`.toUpperCase();

  function closeMenu(restoreFocus = true) {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const items = menuRef.current?.querySelectorAll('button');
    (focusLastRef.current ? items?.[items.length - 1] : items?.[0])?.focus();
    focusLastRef.current = false;
    const handleOutside = event => {
      if (!containerRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [open]);

  function handleKeyDown(event) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (!open) {
        focusLastRef.current = event.key === 'ArrowUp' || event.key === 'End';
        setOpen(true);
        return;
      }
      const items = [...menuRef.current.querySelectorAll('button')];
      const current = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  }

  return (
    <div ref={containerRef} className="relative shrink-0" onKeyDown={handleKeyDown} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label="Manage profile photo"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-busy={pending}
        onClick={() => setOpen(current => !current)}
        className="relative flex h-16 w-16 items-center justify-center rounded-full bg-navy text-xl font-bold text-white outline-none transition-shadow hover:ring-2 hover:ring-brand/30 focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4 disabled:cursor-wait"
      >
        {photoUrl && failedPhoto !== photoUrl
          ? <img src={photoUrl} onError={() => setFailedPhoto(photoUrl)} alt="Your profile" className="h-full w-full rounded-full object-cover" />
          : <span aria-hidden="true">{initials}</span>}
        <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-brand text-white">
          {pending ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none" /> : (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          )}
        </span>
      </button>
      {pending && <span role="status" className="sr-only">Updating profile photo...</span>}
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} aria-label="Select profile photo" tabIndex={-1} className="hidden" onChange={onUpload} />
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-label="Profile photo actions" className="absolute left-0 top-full z-10 mt-3 w-40 rounded-xl border border-line bg-white p-1.5 shadow-lg">
          <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} className="w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium text-navy outline-none hover:bg-page focus:bg-brand-light focus:text-brand" onClick={() => {
            closeMenu();
            inputRef.current?.click();
          }}>{photoUrl ? 'Change Photo' : 'Upload Photo'}</button>
          {photoUrl && <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} className="w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium text-danger outline-none hover:bg-red-50 focus:bg-red-50" onClick={() => {
            closeMenu();
            onRemove();
          }}>Remove Photo</button>}
        </div>
      )}
    </div>
  );
}
