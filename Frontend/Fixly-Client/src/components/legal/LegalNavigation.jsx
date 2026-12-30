import { useEffect, useState } from 'react';

export default function LegalNavigation({ sections }) {
  const [current, setCurrent] = useState(sections[0]?.id);

  useEffect(() => {
    const headings = sections.map(({ id }) => document.getElementById(id));
    const root = document.documentElement;

    function updateCurrent() {
      // Switch as the next heading enters the reading area below the sticky header.
      const header = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
      const cutoff = header + Math.min(112, window.innerHeight * 0.15);
      const atEnd = window.scrollY + window.innerHeight >= root.scrollHeight - 1;
      // Several final anchors may share the same maximum scroll position.
      const target = atEnd && headings.find(heading =>
        heading.id === window.location.hash.slice(1) && heading.getBoundingClientRect().top >= header
      );
      const active = atEnd
        ? target || headings.at(-1)
        : headings.findLast(heading => heading.getBoundingClientRect().top <= cutoff);
      setCurrent((active || headings[0]).id);
    }

    const observer = new ResizeObserver(updateCurrent);
    observer.observe(document.body);
    window.addEventListener('scroll', updateCurrent, { passive: true });
    window.addEventListener('resize', updateCurrent);
    window.addEventListener('hashchange', updateCurrent);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', updateCurrent);
      window.removeEventListener('resize', updateCurrent);
      window.removeEventListener('hashchange', updateCurrent);
    };
  }, [sections]);

  const links = (
    <ul className="space-y-1 py-1">
      {sections.map(({ id, title }) => (
        <li key={id}>
          <a href={`#${id}`} aria-current={current === id ? 'location' : undefined}
            className="flex min-h-11 items-center rounded-r-md border-l-2 border-transparent px-3 py-2.5 text-base leading-snug text-muted hover:bg-page hover:text-navy focus-visible:outline-offset-[-2px] aria-[current=location]:border-navy aria-[current=location]:bg-page aria-[current=location]:font-medium aria-[current=location]:text-navy">
            {title}
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    <nav aria-label="On this page" className="mt-6 lg:sticky lg:top-28 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:max-h-[calc(100dvh-8rem)] lg:self-start lg:overflow-y-auto">
      <details className="lg:hidden">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-navy focus-visible:outline-2">On this page</summary>
        {links}
      </details>
      <div className="hidden lg:block">
        <h2 className="mb-3 text-xl font-semibold tracking-tight text-navy">On this page</h2>
        {links}
      </div>
    </nav>
  );
}
