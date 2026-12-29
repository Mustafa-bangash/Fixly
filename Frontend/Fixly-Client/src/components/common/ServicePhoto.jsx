const photos = new Map([
  ['Plumbing', ['plumbing', 'Plumber fitting a pipe beneath a sink']],
  ['Electrician', ['electrician', 'Electrician using pliers on wall socket wiring']],
  ['Carpenter', ['carpenter', 'Carpenter sanding the edge of wooden furniture']],
  ['Painter', ['painter', 'Painter rolling yellow paint onto an interior wall']],
  ['Sofa Cleaning', ['sofa', 'Vacuum nozzle cleaning a sofa cushion']],
  ['Washroom Cleaning', ['washroom', 'Cleaner wiping a washroom sink with a sponge']],
  ['Deep House Cleaning', ['deep-house', 'Cleaning team working in a home kitchen']],
  ['Water Tank Cleaning', ['water-tank', 'Worker scrubbing a red water storage tank']],
]);

const sizes = {
  tile: 'aspect-3/2 w-full',
  card: 'h-20 w-[34%] shrink-0 self-center xl:h-24',
  compact: 'h-14 w-[84px] shrink-0',
};

export default function ServicePhoto({ name, size = 'compact' }) {
  const photo = photos.get(name);
  if (!photo) return null;
  const [file, alt] = photo;
  return (
    <img key={file} src={`/services/${file}.webp`} alt={alt} loading="lazy" decoding="async"
      width="600" height="400" className={`block rounded-xl object-cover ${sizes[size]}`}
      onError={event => { event.currentTarget.style.display = 'none'; }} />
  );
}
