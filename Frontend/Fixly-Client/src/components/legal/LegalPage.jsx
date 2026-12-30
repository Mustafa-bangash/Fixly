import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import LegalNavigation from './LegalNavigation.jsx';

export default function LegalPage({ title, introduction, metadata, sections, children }) {
  const { hash } = useLocation();

  // On a direct link, font loading can move the target after the initial scroll.
  useLayoutEffect(() => {
    const id = hash.slice(1);
    if (!sections.some(section => section.id === id)) return;
    const heading = document.getElementById(id);
    heading.scrollIntoView();
    let active = true;
    document.fonts.ready.then(() => {
      if (active) heading.scrollIntoView();
    });
    return () => { active = false; };
  }, [hash, sections]);

  return (
    <article className="-my-8 bg-white py-10 text-base leading-[1.7] text-ink lg:py-14 [overflow-wrap:anywhere] [box-shadow:0_0_0_100vmax_white] [clip-path:inset(0_-100vmax)]">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(15rem,1fr)_minmax(0,2.5fr)] lg:gap-x-16">
        <div className="max-w-[70ch] lg:col-start-2 lg:text-[17px]">
          <h1 className="text-4xl leading-tight font-bold tracking-tight text-navy lg:text-[44px]">{title}</h1>
          <p className="mt-4 text-lg leading-relaxed text-muted">{introduction}</p>
          <p className="mt-4 text-[15px] leading-relaxed text-muted">{metadata}</p>
          {children}
        </div>
        <LegalNavigation key={sections[0].id} sections={sections} />
        <div className="max-w-[70ch] lg:col-start-2 lg:text-[17px]">
          <LegalSections sections={sections} />
        </div>
      </div>
    </article>
  );
}

export function LegalSections({ sections }) {
  return sections.map(({ id, title, content }) => (
    <section key={id} aria-labelledby={id} className="mt-8 border-t border-line pt-7 sm:mt-10 sm:pt-9">
      <h2 id={id} tabIndex={-1} className="mb-4 scroll-mt-4 text-[22px] leading-snug font-semibold tracking-tight text-navy sm:text-2xl">{title}</h2>
      <div className="space-y-4 [&_strong]:font-semibold">{content}</div>
    </section>
  ));
}
