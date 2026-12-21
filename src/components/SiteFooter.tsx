import { PIPELINE, PRODUCT } from '../content';

function host(url: string): string {
  return url.replace(/^https:\/\//, '');
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <p className="site-footer__mark">{PRODUCT.name}</p>
        <p className="site-footer__line">
          <strong>Court adjourned.</strong> <em>{PRODUCT.tagline}</em>
        </p>
        <p className="mono site-footer__pipe">{PIPELINE.map((stage) => stage.label).join(' → ')}</p>
        <div className="site-footer__links">
          <a href={PRODUCT.liveUrl} target="_blank" rel="noreferrer">
            {host(PRODUCT.liveUrl)}
          </a>
          <a href={PRODUCT.sourceUrl} target="_blank" rel="noreferrer">
            {host(PRODUCT.sourceUrl)}
          </a>
        </div>
      </div>
    </footer>
  );
}
