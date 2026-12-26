import { useState } from 'react';
import { PRODUCT } from '../content';

const LINKS = [
  { href: '#steps', label: 'Steps', isEvidence: false },
  { href: '#live-refund-agent', label: 'Live agent', isEvidence: false },
  { href: '#results', label: 'Results', isEvidence: false },
  { href: '#evidence', label: 'Deep evidence', isEvidence: true },
] as const;

interface SiteHeaderProps {
  onOpenEvidence?: () => void;
}

export function SiteHeader({ onOpenEvidence }: SiteHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  function handleLinkClick(isEvidence: boolean) {
    setMenuOpen(false);
    if (isEvidence) {
      onOpenEvidence?.();
    }
  }

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <a href="#steps" className="site-header__mark">
          {PRODUCT.name}
        </a>
        <nav aria-label="Sections" className="site-header__nav">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => handleLinkClick(link.isEvidence)}
            >
              {link.label}
            </a>
          ))}
        </nav>
        <div className="site-header__actions">
          <a href={PRODUCT.sourceUrl} className="btn btn--secondary btn--sm site-header__src" target="_blank" rel="noreferrer">
            View source
          </a>
          <button
            type="button"
            className="btn btn--secondary btn--sm site-header__toggle"
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </div>
      </div>
      {menuOpen ? (
        <nav id="mobile-nav" aria-label="Mobile sections" className="mobile-nav">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="mobile-nav__link"
              onClick={() => handleLinkClick(link.isEvidence)}
            >
              {link.label}
            </a>
          ))}
          <a
            href={PRODUCT.sourceUrl}
            className="mobile-nav__link"
            target="_blank"
            rel="noreferrer"
            onClick={() => setMenuOpen(false)}
          >
            View source
          </a>
        </nav>
      ) : null}
    </header>
  );
}
