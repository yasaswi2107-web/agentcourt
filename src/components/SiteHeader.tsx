import { PRODUCT } from '../content';

const LINKS = [
  { href: '#trial', label: 'The incident' },
  { href: '#live-refund-agent', label: 'Live AI agent' },
  { href: '#heldout', label: 'Results' },
  { href: '#any-tool', label: 'Any tool' },
  { href: '#demo', label: 'Advanced lab' },
];

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <a href="#top" className="site-header__mark">
          {PRODUCT.name}
        </a>
        <nav aria-label="Sections" className="site-header__nav">
          {LINKS.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
        <a href={PRODUCT.sourceUrl} className="btn btn--secondary btn--sm" target="_blank" rel="noreferrer">
          View source
        </a>
      </div>
    </header>
  );
}
