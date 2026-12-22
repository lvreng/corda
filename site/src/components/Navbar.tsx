import React, { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';
import type { Lang } from '../data/content';

interface NavbarProps {
  lang: Lang;
  onToggleLang: () => void;
}

export const CordaEmblem: React.FC<{ size?: number }> = ({ size = 28 }) => (
  <span className="brand-emblem" style={{ width: size, height: size }} aria-hidden="true">
    <svg width={Math.round(size * 0.72)} height={Math.round(size * 0.72)} viewBox="0 0 32 32" fill="none">
      <g stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" fill="none">
        <path d="M 25.67 23.63 A 11.4 11.4 0 1 1 25.67 8.37" />
        <path d="M 23.07 21.29 A 7.9 7.9 0 1 1 23.07 10.71" />
        <path d="M 20.47 18.94 A 4.4 4.4 0 1 1 20.47 13.06" />
      </g>
      <circle cx="17.2" cy="16" r="2.1" fill="#ffcf6a" />
    </svg>
  </span>
);

export const Navbar: React.FC<NavbarProps> = ({ lang, onToggleLang }) => {
  const [solid, setSolid] = useState(false);

  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setSolid(window.scrollY > 10);
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const links =
    lang === 'zh'
      ? [
          { href: '#highlights', label: '架构图谱', primary: true },
          { href: '#motion-lab', label: '光学特效' },
          { href: '#workflows', label: '示例流程' },
          { href: '#architecture', label: '记忆中枢' },
          { href: '#runtime', label: '并发引擎' },
          { href: '#ecosystem', label: '系统版图' },
        ]
      : [
          { href: '#highlights', label: 'Architecture', primary: true },
          { href: '#motion-lab', label: 'Motion Lab' },
          { href: '#workflows', label: 'Demo Flows' },
          { href: '#architecture', label: 'Memory HUD' },
          { href: '#runtime', label: 'Runtime' },
          { href: '#ecosystem', label: 'System Map' },
        ];

  return (
    <header className={`site-nav ${solid ? 'is-solid' : ''}`}>
      <div className="wrap nav-inner">
        <a href="#top" className="nav-brand" aria-label="Corda Home">
          <CordaEmblem size={28} />
          <span className="nav-brand-name">Corda</span>
          <span className="nav-brand-ver">2.0</span>
        </a>

        <nav className="nav-links" aria-label={lang === 'zh' ? '主导航' : 'Primary navigation'}>
          {links.map((l) => (
            <a key={l.href} href={l.href} className={`nav-link ${l.primary ? 'is-mobile-keep' : ''}`}>
              {l.label}
            </a>
          ))}
          <a
            href="https://github.com/lvreng/corda"
            target="_blank"
            rel="noopener noreferrer"
            className="nav-link is-mobile-keep"
          >
            GitHub
          </a>
        </nav>

        <button
          type="button"
          className="lang-pill"
          onClick={onToggleLang}
          aria-label={lang === 'zh' ? 'Switch to English' : '切换为中文'}
        >
          <Globe size={13.5} />
          <span className={lang === 'zh' ? 'is-active' : ''}>中</span>
          <span className="lang-sep">/</span>
          <span className={lang === 'en' ? 'is-active' : ''}>EN</span>
        </button>
      </div>
    </header>
  );
};
