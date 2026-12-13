/* IELTS Journey: shared page script (every page except the index, which keeps its own hero code)
   - builds the fixed atmosphere (nebula + glow blobs + sparkles) when <body data-ambient>
   - blurs the header once you scroll, and slides it away when scrolling down
   - fades in anything with class .rv */
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* sparkles: scatter n stars inside `host` (random size, speed, delay) */
  function sparkles(host, n) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < n; i++) {
      const e = document.createElement('i');
      e.className = 'sp';
      const size = 4 + Math.random() * 9;
      e.style.cssText =
        `left:${Math.random() * 100}%;top:${Math.random() * 100}%;` +
        `--s:${size}px;--t:${5 + Math.random() * 6}s;--dl:-${Math.random() * 10}s`;
      frag.appendChild(e);
    }
    host.appendChild(frag);
  }

  /* atmosphere */
  if (document.body.hasAttribute('data-ambient')) {
    const amb = document.createElement('div');
    amb.className = 'ambient';
    amb.setAttribute('aria-hidden', 'true');
    amb.innerHTML =
      '<div class="nebw"><div class="neb neb-a"></div><div class="neb neb-b"></div></div>' +
      '<div class="b lav"></div><div class="b pink"></div><div class="b blue"></div>';
    sparkles(amb, 30);
    document.body.prepend(amb);
  }

  /* header blur + hide on scroll down */
  const hd = document.querySelector('header');
  if (hd) {
    let lastY = scrollY;
    const onScroll = () => {
      const y = Math.max(0, scrollY);
      hd.classList.toggle('s', y > 30);
      if (y <= 80) {
        hd.classList.remove('off');
      } else if (y > lastY + 8) {
        hd.classList.add('off');
      } else if (y < lastY - 8) {
        hd.classList.remove('off');
      }
      lastY = y;
    };
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* fade-in */
  const items = document.querySelectorAll('.rv');
  if (reduce || !('IntersectionObserver' in window)) {
    items.forEach(e => e.classList.add('in'));
  } else {
    const io = new IntersectionObserver(
      es => es.forEach(e => e.isIntersecting && e.target.classList.add('in')),
      { threshold: .15 }
    );
    items.forEach(e => io.observe(e));
  }

  /* pause all animations while the tab is hidden (saves battery + fan noise) */
  document.addEventListener('visibilitychange', () => {
    document.body.classList.toggle('paused', document.hidden);
  });
  window.IJ = { sparkles };   // so lesson pages can reuse it if they want
})();
