export default function ImagePlaceholder({ src, alt, ratio = '4/3', loading = 'lazy' }) {
  if (!src) return null;
  return (
    <img key={src} className="block w-full rounded-xl object-cover" src={src} alt={alt}
      loading={loading} decoding="async" style={{ aspectRatio: ratio }}
      onError={event => { event.currentTarget.style.display = 'none'; }} />
  );
}
