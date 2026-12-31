import { useEffect, useId, useRef, useState } from 'react';

export default function ProfilePhotoControl({ fullName, photoUrl, children, disabled, pending, onUpload, onRemove }) {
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
    <div ref={containerRef} className="relative flex items-center gap-4" onKeyDown={handleKeyDown} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <div className="grid size-20 shrink-0 place-items-center rounded-full bg-navy text-2xl font-semibold text-white">
        {photoUrl && failedPhoto !== photoUrl
          ? <img src={photoUrl} onError={() => setFailedPhoto(photoUrl)} alt="Your profile" className="size-20 rounded-full object-cover" />
          : <span aria-hidden="true">{initials}</span>}
      </div>
      <div className="min-w-0">
        {children}
        <button ref={triggerRef} type="button" disabled={disabled}
          aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} aria-busy={pending}
          onClick={() => setOpen(current => !current)}
          className="min-h-10 rounded text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand disabled:cursor-wait">
          {pending ? 'Updating…' : 'Change photo'}
        </button>
      </div>
      {pending && <span role="status" className="sr-only">Updating profile photo...</span>}
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} aria-label="Select profile photo" tabIndex={-1} className="hidden" onChange={onUpload} />
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-label="Profile photo actions" className="absolute left-16 top-full z-10 w-40 sm:left-24 rounded-xl border border-line bg-white p-1.5 shadow-lg">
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
