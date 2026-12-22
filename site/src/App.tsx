import React, { useEffect, useState } from 'react';
import { BentoHighlightsSection } from './components/BentoHighlightsSection';
import { DetailModal, type ModalPayload } from './components/DetailModal';
import { EcosystemTreemapSection } from './components/EcosystemTreemapSection';
import { Footer } from './components/Footer';
import { HeroGallery } from './components/HeroGallery';
import { MemoryHudSection } from './components/MemoryHudSection';
import { MissionsTimelineSection } from './components/MissionsTimelineSection';
import { Navbar } from './components/Navbar';
import { ReleaseHighlights } from './components/ReleaseHighlights';
import { RuntimeRigSection } from './components/RuntimeRigSection';
import { UiMotionShowcaseSection } from './components/UiMotionShowcaseSection';
import type { Lang } from './data/content';

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      const saved = localStorage.getItem('corda-site-lang');
      return saved === 'en' ? 'en' : 'zh';
    } catch {
      return 'zh';
    }
  });
  const [modalPayload, setModalPayload] = useState<ModalPayload>(null);

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    try {
      localStorage.setItem('corda-site-lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  const modalOpen = Boolean(modalPayload);

  return (
    <div className="corda-site">
      <Navbar lang={lang} onToggleLang={() => setLang((l) => (l === 'zh' ? 'en' : 'zh'))} />

      <main>
        <HeroGallery
          lang={lang}
          onOpenSpecDialog={(mode) => setModalPayload({ kind: 'spec', mode })}
        />

        <ReleaseHighlights lang={lang} />

        <BentoHighlightsSection
          lang={lang}
          modalOpen={modalOpen}
          onInspectFeature={(item) => setModalPayload({ kind: 'feature', item })}
        />

        <UiMotionShowcaseSection lang={lang} modalOpen={modalOpen} />

        <MissionsTimelineSection lang={lang} />

        <MemoryHudSection lang={lang} modalOpen={modalOpen} />

        <RuntimeRigSection lang={lang} modalOpen={modalOpen} />

        <EcosystemTreemapSection lang={lang} />
      </main>

      <Footer
        lang={lang}
        onOpenSpecDialog={(mode) => setModalPayload({ kind: 'spec', mode })}
      />

      <DetailModal
        payload={modalPayload}
        lang={lang}
        onClose={() => setModalPayload(null)}
      />
    </div>
  );
};
