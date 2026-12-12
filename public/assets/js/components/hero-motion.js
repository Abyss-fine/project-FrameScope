export function mountHeroMotion(hero) {
  const backdrop = hero.querySelector('.hero-atmosphere');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let inView = false;
  let video;

  function update() {
    if (reducedMotion.matches || document.hidden || !inView) {
      video?.pause();
      return;
    }

    if (!video) {
      video = document.createElement('video');
      video.className = 'hero-video';
      video.muted = true;
      video.playsInline = true;
      video.loop = true;
      video.hidden = true;
      video.addEventListener('playing', () => { video.hidden = reducedMotion.matches; });
      video.addEventListener('error', () => { video.hidden = true; });
      video.src = new URL('../../images/hero-ink-flow.webm', import.meta.url).href;
      backdrop.append(video);
    }
    if (!video.error && video.paused) video.play().catch(() => {});
  }

  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches && video) video.hidden = true;
    update();
  });
  document.addEventListener('visibilitychange', update);
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    update();
  });
  observer.observe(hero);
}
