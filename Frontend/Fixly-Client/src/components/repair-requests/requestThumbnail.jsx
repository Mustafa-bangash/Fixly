export function renderRequestThumbnail(src, video, onError) {
  return video ? <>
    <video muted playsInline preload="metadata" aria-hidden="true" src={src} onError={onError} className="absolute size-full object-contain" />
    <span className="z-10 rounded-full bg-navy/90 px-3 py-1 text-xs font-semibold text-white">▶ Video</span>
  </> : <img loading="lazy" referrerPolicy="no-referrer" src={src} onError={onError} alt="Repair photo" className="absolute size-full object-contain" />;
}
