import Lenis from 'https://cdn.jsdelivr.net/npm/lenis@1.1.20/+esm';

const TOTAL_FRAMES = 240;
const FRAME_PATH = (index) => `./frames/frame_${String(index).padStart(6, '0')}.jpg`;

// Touch / Device Detection
const isTouchDevice = () => {
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches
  );
};

// DOM Elements
const canvas = document.getElementById('animation-canvas');
const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
const loader = document.getElementById('loader');
const loaderPercent = document.getElementById('loader-percent');
const loaderBar = document.getElementById('loader-bar');
const loaderStatus = document.getElementById('loader-status');
const siteHeader = document.querySelector('.site-header');
const scrollProgressBar = document.getElementById('scroll-progress-bar');

// Mobile Menu Elements
const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
const mobileNavDrawer = document.getElementById('mobile-nav-drawer');
const mobileNavLinks = document.querySelectorAll('.mobile-nav-link');

// Floating Connect Speed-Dial Hub
const floatingConnectHub = document.getElementById('floating-connect-hub');
const floatingConnectBtn = document.getElementById('floating-connect-btn');

// Modal Elements
const certModal = document.getElementById('cert-modal');
const modalTitle = document.getElementById('modal-title');
const modalBody = document.getElementById('modal-body');
const modalCelebrate = document.getElementById('modal-celebrate');
const modalVerify = document.getElementById('modal-verify');
const modalDownload = document.getElementById('modal-download');
const modalClose = document.getElementById('modal-close');
const modalBackdrop = document.querySelector('.modal-backdrop');
const legalPdfLink = document.getElementById('legal-pdf-link');
const celebrationStage = document.getElementById('celebration-stage');
const celebrationCanvas = document.getElementById('celebration-canvas');
const celebrationBalloons = document.getElementById('celebration-balloons');
const celebrationToast = document.getElementById('celebration-toast');

// Form Elements
const contactForm = document.getElementById('contact-form');
const submitBtn = document.getElementById('submit-btn');
const formFeedback = document.getElementById('form-feedback');

// State
const images = new Array(TOTAL_FRAMES + 1);
const frameBitmaps = new Array(TOTAL_FRAMES + 1);
const inFlightFrames = new Set();
const remainingQueue = [];
let loadedCount = 0;
let totalAssetsCount = TOTAL_FRAMES;
let currentFrame = 1;
let targetFrame = 1;
let lastDrawnFrame = -1;
let isFirstFrameReady = false;
let isLoaderHidden = false;
let needsForcedRedraw = false;
let lastRenderTime = 0;
let isMobileMenuOpen = false;
let lastCanvasViewportW = 0;
let lastCanvasViewportH = 0;
let cachedMaxScroll = 1;
let lastScrolledState = null;

function updateScrollMetrics() {
  cachedMaxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
}

// 1. Initialize Smooth Scroll with Lenis (Silky Flow on Mobile, Tablet & 120Hz/60Hz Displays)
let lenis;
let targetProgress = 0;
const isTouch = isTouchDevice();

try {
  if (typeof Lenis === 'function') {
    lenis = new Lenis({
      duration: isTouch ? 0.68 : 0.85,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      gestureOrientation: 'vertical',
      smoothWheel: true,
      wheelMultiplier: 1.0,
      touchMultiplier: 1.15,
      syncTouch: true,
      syncTouchLerp: 0.085,
      touchInertiaExponent: 1.5,
      autoRaf: false,
    });

    lenis.on('scroll', (e) => {
      if (typeof e.progress === 'number' && !isNaN(e.progress)) {
        targetProgress = Math.max(0, Math.min(1, e.progress));
      }
    });
  } else {
    throw new Error('Lenis class unavailable');
  }
} catch (err) {
  console.warn('Lenis fallback active:', err);
  lenis = {
    raf: () => {},
    scrollTo: (target) => {
      target?.scrollIntoView({ behavior: 'smooth' });
    },
    resize: () => {},
    progress: 0,
  };
}

// Mobile Menu Open/Close Controls
function toggleMobileMenu(forceState) {
  const nextState = typeof forceState === 'boolean' ? forceState : !isMobileMenuOpen;
  isMobileMenuOpen = nextState;

  if (mobileMenuToggle) {
    mobileMenuToggle.classList.toggle('active', isMobileMenuOpen);
    mobileMenuToggle.setAttribute('aria-expanded', String(isMobileMenuOpen));
  }

  if (mobileNavDrawer) {
    mobileNavDrawer.classList.toggle('active', isMobileMenuOpen);
    mobileNavDrawer.setAttribute('aria-hidden', String(!isMobileMenuOpen));
  }

  if (isMobileMenuOpen) {
    document.body.classList.add('mobile-menu-open');
    if (lenis && typeof lenis.stop === 'function') lenis.stop();
  } else {
    document.body.classList.remove('mobile-menu-open');
    if (lenis && typeof lenis.start === 'function') lenis.start();
  }
}

mobileMenuToggle?.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMobileMenu();
});

// Close mobile menu when clicking any nav link
mobileNavLinks.forEach((link) => {
  link.addEventListener('click', () => {
    toggleMobileMenu(false);
  });
});

// Close mobile menu on outside click or escape
document.addEventListener('click', (e) => {
  if (isMobileMenuOpen && mobileNavDrawer && !mobileNavDrawer.contains(e.target) && !mobileMenuToggle?.contains(e.target)) {
    toggleMobileMenu(false);
  }
});

// Smooth anchor scrolling for all internal hash links
document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
  anchor.addEventListener('click', (e) => {
    const href = anchor.getAttribute('href');
    if (href === '#' || !href) return;
    const target = document.querySelector(href);
    if (target) {
      e.preventDefault();
      toggleMobileMenu(false);

      const headerOffset = window.innerWidth <= 768 ? 70 : 80;
      if (lenis && typeof lenis.scrollTo === 'function') {
        lenis.scrollTo(target, { offset: -headerOffset, duration: 0.85 });
      } else {
        const top = target.getBoundingClientRect().top + window.pageYOffset - headerOffset;
        window.scrollTo({ top, behavior: 'smooth' });
      }
    }
  });
});

// 2. Resize Canvas Handling (Clamped DPR & Address-Bar Jitter Guard for Mobile/Tablet GPUs)
function resizeCanvas(force = false) {
  const displayWidth = window.innerWidth;
  const displayHeight = window.innerHeight;
  const isMobile = displayWidth <= 768;
  const isTablet = displayWidth > 768 && displayWidth <= 1024;

  // Ignore minor vertical-only height changes caused by mobile browser URL bar show/hide
  if (
    !force &&
    (isMobile || isTablet) &&
    lastCanvasViewportW === displayWidth &&
    Math.abs(displayHeight - lastCanvasViewportH) < 110
  ) {
    return;
  }

  lastCanvasViewportW = displayWidth;
  lastCanvasViewportH = displayHeight;

  const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.0 : isTablet ? 1.2 : 1.35);
  const targetWidth = Math.round(displayWidth * dpr);
  const targetHeight = Math.round(displayHeight * dpr);

  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = isMobile ? 'low' : 'medium';
    needsForcedRedraw = true;
  }
}

// 3. Aspect Ratio Cover Drawing with Pre-Decoded ImageBitmap Support
function drawFrame(frameSource) {
  if (!frameSource) return;

  const cWidth = canvas.width;
  const cHeight = canvas.height;
  const iWidth = frameSource.width || frameSource.naturalWidth;
  const iHeight = frameSource.height || frameSource.naturalHeight;
  if (!iWidth || !iHeight) return;

  const canvasAspect = cWidth / cHeight;
  const imgAspect = iWidth / iHeight;

  let renderWidth, renderHeight, offsetX, offsetY;

  if (canvasAspect > imgAspect) {
    renderWidth = cWidth;
    renderHeight = cWidth / imgAspect;
    offsetX = 0;
    offsetY = (cHeight - renderHeight) / 2;
  } else {
    renderHeight = cHeight;
    renderWidth = cHeight * imgAspect;
    offsetX = (cWidth - renderWidth) / 2;
    offsetY = 0;
  }

  ctx.drawImage(
    frameSource,
    Math.round(offsetX),
    Math.round(offsetY),
    Math.round(renderWidth),
    Math.round(renderHeight)
  );
}

// 4. Fallback for Nearest Loaded Frame (Preferring GPU-Ready ImageBitmap)
function getRenderableFrame(index) {
  if (frameBitmaps[index]) return frameBitmaps[index];
  if (images[index] && images[index].isReady) return images[index];

  for (let offset = 1; offset < TOTAL_FRAMES; offset++) {
    const prev = index - offset;
    if (prev >= 1) {
      if (frameBitmaps[prev]) return frameBitmaps[prev];
      if (images[prev] && images[prev].isReady) return images[prev];
    }
    const next = index + offset;
    if (next <= TOTAL_FRAMES) {
      if (frameBitmaps[next]) return frameBitmaps[next];
      if (images[next] && images[next].isReady) return images[next];
    }
  }
  return null;
}

// 5. Load Single Frame with Retry, Generous Timeout & Pre-Decoded GPU ImageBitmap
const FRAME_LOAD_TIMEOUT_MS = 20000;

async function attemptLoadFrame(index, isPriority = false) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    if (isPriority && 'fetchPriority' in img) {
      img.fetchPriority = 'high';
    }

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(result);
    };

    const timeoutId = setTimeout(() => {
      finish(null);
    }, FRAME_LOAD_TIMEOUT_MS);

    img.onload = async () => {
      try {
        if ('decode' in img) {
          await img.decode();
        }
        if (typeof createImageBitmap === 'function') {
          frameBitmaps[index] = await createImageBitmap(img);
        }
      } catch {
        // Safe decode fallback to HTMLImageElement
      }
      img.isReady = true;
      images[index] = img;
      finish(frameBitmaps[index] || img);
    };

    img.onerror = () => {
      finish(null);
    };

    img.src = FRAME_PATH(index);
  });
}

async function loadSingleFrame(index, isPriority = false) {
  if (images[index]?.isReady) return frameBitmaps[index] || images[index];
  if (inFlightFrames.has(index)) return null;
  inFlightFrames.add(index);

  let result = await attemptLoadFrame(index, isPriority);
  if (!result) {
    result = await attemptLoadFrame(index, isPriority);
  }

  inFlightFrames.delete(index);
  loadedCount++;
  updateLoaderProgress();
  return result;
}

// Preload and decode every <img> on the page (avatar, projects, and all 33 certificate thumbnails)
async function preloadPageImage(imgEl) {
  const src = imgEl.currentSrc || imgEl.src || imgEl.getAttribute('src');
  if (!src) {
    loadedCount++;
    updateLoaderProgress();
    return;
  }

  imgEl.loading = 'eager';
  imgEl.decoding = 'async';

  await new Promise((resolve) => {
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      if (typeof imgEl.decode === 'function') {
        imgEl.decode().catch(() => {}).finally(resolve);
      } else {
        resolve();
      }
      return;
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(finish, FRAME_LOAD_TIMEOUT_MS);

    const pre = new Image();
    pre.decoding = 'async';
    pre.onload = async () => {
      try {
        if (typeof pre.decode === 'function') await pre.decode();
      } catch {
        // ignore
      }
      finish();
    };
    pre.onerror = finish;
    pre.src = src;
  });

  loadedCount++;
  updateLoaderProgress();
}

// 6. Update Loader UI (Wait for 100% Frames, Page Images & Fonts Before Revealing)
const LOADER_SAFETY_TIMEOUT_MS = 120000;

function hideLoader() {
  if (!isLoaderHidden && loader) {
    if (loaderPercent) loaderPercent.textContent = '100%';
    if (loaderBar) loaderBar.style.width = '100%';
    if (loaderStatus) loaderStatus.textContent = 'EXPERIENCE READY';
    loader.classList.add('loaded');
    isLoaderHidden = true;
    document.body.style.overflow = '';
    updateScrollMetrics();
    if (lenis && typeof lenis.start === 'function') lenis.start();
    if (lenis && typeof lenis.resize === 'function') lenis.resize();
  }
}

function updateLoaderProgress() {
  const percent = Math.min(100, Math.round((loadedCount / totalAssetsCount) * 100));
  if (loaderPercent) loaderPercent.textContent = `${percent}%`;
  if (loaderBar) loaderBar.style.width = `${percent}%`;
  if (loaderStatus) {
    if (percent < 80) {
      loaderStatus.textContent = `LOADING 3D FRAMES (${Math.min(loadedCount, TOTAL_FRAMES)}/${TOTAL_FRAMES})`;
    } else if (percent < 100) {
      loaderStatus.textContent = 'DECODING CERTIFICATES & IMAGES';
    } else {
      loaderStatus.textContent = 'FINALIZING EXPERIENCE';
    }
  }
}

// Emergency safety fallback only if a network request stalls for 120 seconds
setTimeout(hideLoader, LOADER_SAFETY_TIMEOUT_MS);

// 7. Full Asset Preloader: 100% of Frames + All Images + WebFonts Before Dismissing Loader
async function preloadFrames() {
  document.body.style.overflow = 'hidden';
  if (lenis && typeof lenis.stop === 'function') lenis.stop();

  const pageImages = Array.from(document.querySelectorAll('img')).filter((img) => Boolean(img.getAttribute('src')));
  totalAssetsCount = TOTAL_FRAMES + pageImages.length;

  // Step 1: Immediately fetch & render Frame 1 first
  const firstFrame = await loadSingleFrame(1, true);
  if (firstFrame) {
    isFirstFrameReady = true;
    resizeCanvas(true);
    drawFrame(firstFrame);
  }

  // Step 2: Load remaining 239 frames in parallel HTTP/2 pool
  const frameQueue = [];
  for (let i = 2; i <= TOTAL_FRAMES; i += 2) frameQueue.push(i);
  for (let i = 3; i <= TOTAL_FRAMES; i += 2) frameQueue.push(i);

  const isCompact = isTouchDevice() || window.innerWidth <= 1024;
  const frameConcurrency = isCompact ? 10 : 16;

  const frameWorkers = Array.from({ length: frameConcurrency }, async () => {
    while (frameQueue.length > 0) {
      const frameIndex = frameQueue.shift();
      if (frameIndex !== undefined && !images[frameIndex]?.isReady) {
        await loadSingleFrame(frameIndex, frameIndex <= 30);
      }
    }
  });

  // Step 3: Load & decode ALL page images (avatar, projects, all 33 certificate thumbnails)
  const imageQueue = [...pageImages];
  const imageConcurrency = isCompact ? 6 : 10;
  const imageWorkers = Array.from({ length: imageConcurrency }, async () => {
    while (imageQueue.length > 0) {
      const imgEl = imageQueue.shift();
      if (imgEl) {
        await preloadPageImage(imgEl);
      }
    }
  });

  // Wait for ALL 240 frames, ALL page images, and WebFonts before hiding loader
  const fontsReady = document.fonts?.ready ? document.fonts.ready.catch(() => {}) : Promise.resolve();
  await Promise.all([...frameWorkers, ...imageWorkers, fontsReady]);

  // Brief yield so final decoded bitmap & layout settle before fade-out
  await new Promise((r) => setTimeout(r, 120));
  hideLoader();
}

// 8. Animation & Render Loop with Zero Layout Thrash & Silky Flow
function render(time) {
  if (lenis && typeof lenis.raf === 'function') {
    lenis.raf(time);
  }

  const scrollY = window.scrollY || window.pageYOffset || 0;
  const isScrolled = scrollY > 30;
  if (isScrolled !== lastScrolledState) {
    siteHeader?.classList.toggle('scrolled', isScrolled);
    lastScrolledState = isScrolled;
  }

  let progress = targetProgress;
  if (lenis && typeof lenis.progress === 'number' && !isNaN(lenis.progress) && lenis.progress >= 0) {
    progress = Math.max(0, Math.min(1, lenis.progress));
  } else {
    progress = Math.max(0, Math.min(1, scrollY / cachedMaxScroll));
  }

  // GPU-composited scroll progress bar
  if (scrollProgressBar) {
    scrollProgressBar.style.transform = `scaleX(${progress})`;
  }

  targetFrame = 1 + progress * (TOTAL_FRAMES - 1);

  // Smooth time-delta normalized damping tuned for fluid flow across 60Hz/90Hz/120Hz displays
  const dt = lastRenderTime ? Math.min((time - lastRenderTime) / 1000, 0.05) : 0.016;
  lastRenderTime = time;

  const dampingSpeed = isTouch ? 15 : 19;
  const damping = 1 - Math.exp(-dampingSpeed * dt);
  currentFrame += (targetFrame - currentFrame) * damping;

  if (Math.abs(targetFrame - currentFrame) < 0.02) {
    currentFrame = targetFrame;
  }

  const clampedFrame = Math.max(1, Math.min(TOTAL_FRAMES, currentFrame));
  const roundedFrame = Math.round(clampedFrame);

  if (roundedFrame !== lastDrawnFrame || needsForcedRedraw) {
    const frameSource = getRenderableFrame(roundedFrame);
    if (frameSource) {
      drawFrame(frameSource);
      lastDrawnFrame = roundedFrame;
      needsForcedRedraw = false;
    }
  }

  requestAnimationFrame(render);
}

// 9. Floating Speed-Dial Connect Hub Toggle
floatingConnectBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  floatingConnectHub?.classList.toggle('active');
});

document.addEventListener('click', (e) => {
  if (floatingConnectHub?.classList.contains('active') && !floatingConnectHub.contains(e.target)) {
    floatingConnectHub.classList.remove('active');
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    floatingConnectHub?.classList.remove('active');
    toggleMobileMenu(false);
    closeModal();
  }
});

// 10. Certificate Filter Tabs & Show More Expansion
const certFilterBtns = document.querySelectorAll('.cert-filter-btn');
const certCards = document.querySelectorAll('.cert-card');
const certsSection = document.getElementById('certificates');
const toggleCertsBtn = document.getElementById('toggle-certs-btn');
const toggleCertsText = document.getElementById('toggle-certs-text');
const certExpandWrap = document.querySelector('.cert-expand-wrap');
const collapsedCertCount = document.querySelectorAll('.cert-card.cert-collapsed-item').length;
const defaultMoreLabel = collapsedCertCount > 0 ? `VIEW MORE (${collapsedCertCount} MORE)` : 'VIEW MORE';
let isCertsExpanded = false;

toggleCertsBtn?.addEventListener('click', () => {
  isCertsExpanded = !isCertsExpanded;
  certsSection?.classList.toggle('expanded', isCertsExpanded);
  if (toggleCertsText) {
    toggleCertsText.textContent = isCertsExpanded ? 'VIEW LESS' : defaultMoreLabel;
  }
  updateScrollMetrics();
  if (lenis && typeof lenis.resize === 'function') {
    lenis.resize();
  }
});

certFilterBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    certFilterBtns.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');

    // Scroll active chip into view horizontally on mobile
    btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });

    const filter = btn.getAttribute('data-filter');

    if (filter === 'all') {
      if (certExpandWrap) certExpandWrap.style.display = 'flex';
      certCards.forEach((card) => {
        card.classList.remove('hidden');
        card.style.display = '';
      });
    } else {
      if (certExpandWrap) certExpandWrap.style.display = 'none';
      certCards.forEach((card) => {
        const categories = (card.getAttribute('data-category') || '').split(/\s+/);
        if (categories.includes(filter)) {
          card.classList.remove('hidden');
          card.style.display = 'flex';
        } else {
          card.classList.add('hidden');
          card.style.display = 'none';
        }
      });
    }

    updateScrollMetrics();
    if (lenis && typeof lenis.resize === 'function') {
      lenis.resize();
    }
  });
});

// 11. Modal Handlers for Certificates & Legal Terms (Mobile & Tablet Optimized)
function openModal(src, title, type, previewSrc, verifyUrl) {
  if (!certModal) return;
  modalTitle.textContent = title || 'Document';
  if (modalVerify) {
    if (verifyUrl) {
      modalVerify.href = verifyUrl;
      modalVerify.hidden = false;
    } else {
      modalVerify.href = '#';
      modalVerify.hidden = true;
    }
  }
  if (modalDownload) {
    modalDownload.href = src;
    modalDownload.setAttribute('download', title || 'document');
  }
  modalBody.innerHTML = '';

  const isMobile = window.innerWidth <= 768;

  if (type === 'image') {
    const img = document.createElement('img');
    img.src = src;
    img.alt = title || 'Certificate Preview';
    img.loading = 'eager';
    modalBody.appendChild(img);
  } else if (type === 'pdf') {
    // On Android/mobile browsers, native iframe PDF embedding can be unsupported or cramped.
    // Provide a rich responsive image preview with a direct 1-tap view action.
    if (isMobile && previewSrc) {
      const wrap = document.createElement('div');
      wrap.className = 'modal-mobile-pdf-wrap';

      const img = document.createElement('img');
      img.src = previewSrc;
      img.alt = title || 'Certificate Document Preview';
      img.className = 'modal-mobile-preview-img';

      const actionBtn = document.createElement('a');
      actionBtn.href = src;
      actionBtn.target = '_blank';
      actionBtn.rel = 'noopener';
      actionBtn.className = 'btn-pill modal-mobile-pdf-btn';
      actionBtn.innerHTML = `<span>VIEW FULL DOCUMENT (PDF)</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3"/></svg>`;

      wrap.appendChild(img);
      wrap.appendChild(actionBtn);
      modalBody.appendChild(wrap);
    } else {
      const iframe = document.createElement('iframe');
      iframe.src = src;
      iframe.title = title || 'Document Viewer';
      modalBody.appendChild(iframe);
    }
  }

  certModal.classList.add('active');
  certModal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  if (lenis && typeof lenis.stop === 'function') lenis.stop();
}

function stopCelebration() {
  if (celebrationTimerId) {
    clearTimeout(celebrationTimerId);
    celebrationTimerId = null;
  }
  if (celebrationBurstTimerId) {
    clearTimeout(celebrationBurstTimerId);
    celebrationBurstTimerId = null;
  }
  if (celebrationRafId) {
    cancelAnimationFrame(celebrationRafId);
    celebrationRafId = null;
  }
  celebrationStage?.classList.remove('active');
  celebrationStage?.setAttribute('aria-hidden', 'true');
  celebrationToast?.classList.remove('active');
  celebrationToast?.setAttribute('aria-hidden', 'true');
  modalCelebrate?.classList.remove('celebrating');
  if (celebrationBalloons) celebrationBalloons.innerHTML = '';
  if (celebrationCanvas) {
    const cctx = celebrationCanvas.getContext('2d');
    if (cctx) cctx.clearRect(0, 0, celebrationCanvas.width, celebrationCanvas.height);
  }
}

let celebrationTimerId = null;
let celebrationBurstTimerId = null;
let celebrationRafId = null;

function playCelebrationAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ac = new AudioCtx();
    const now = ac.currentTime;

    // Popper "pop!" impulse
    const popOsc = ac.createOscillator();
    const popGain = ac.createGain();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(220, now);
    popOsc.frequency.exponentialRampToValueAtTime(52, now + 0.11);
    popGain.gain.setValueAtTime(0.28, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    popOsc.connect(popGain).connect(ac.destination);
    popOsc.start(now);
    popOsc.stop(now + 0.14);

    // Light clapping bursts over ~2.8s
    const sampleRate = ac.sampleRate;
    const clapBuffer = ac.createBuffer(1, Math.floor(sampleRate * 0.08), sampleRate);
    const data = clapBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleRate * 0.022));
    }

    for (let i = 0; i < 14; i++) {
      const t = now + 0.12 + i * 0.18 + (Math.random() * 0.05);
      const src = ac.createBufferSource();
      src.buffer = clapBuffer;
      const filter = ac.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100 + Math.random() * 700;
      filter.Q.value = 1.4;
      const g = ac.createGain();
      const fade = i > 10 ? 0.45 : 1;
      g.gain.setValueAtTime(0.11 * fade, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      src.connect(filter).connect(g).connect(ac.destination);
      src.start(t);
    }

    setTimeout(() => {
      ac.close().catch(() => {});
    }, 3900);
  } catch {
    // Audio optional
  }
}

function triggerCelebration(durationMs = 4000) {
  stopCelebration();
  if (!celebrationStage || !celebrationCanvas || !celebrationBalloons) return;

  playCelebrationAudio();

  celebrationStage.classList.add('active');
  celebrationStage.setAttribute('aria-hidden', 'false');
  celebrationToast?.classList.add('active');
  celebrationToast?.setAttribute('aria-hidden', 'false');
  modalCelebrate?.classList.add('celebrating');

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  celebrationCanvas.width = vw * dpr;
  celebrationCanvas.height = vh * dpr;
  const cctx = celebrationCanvas.getContext('2d');
  cctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const colors = ['#fbbf24', '#38bdf8', '#34d399', '#f472b6', '#a78bfa', '#ffffff', '#fb7185'];
  const particles = [];

  function spawnPopperBurst(originX, originY, baseAngle, spread, count) {
    for (let i = 0; i < count; i++) {
      const angle = baseAngle + (Math.random() - 0.5) * spread;
      const speed = 9 + Math.random() * 14;
      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        w: 6 + Math.random() * 7,
        h: 4 + Math.random() * 5,
        color: colors[Math.floor(Math.random() * colors.length)],
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.28,
        tilt: Math.random() * Math.PI,
        tiltSpeed: 0.08 + Math.random() * 0.12,
        isCircle: Math.random() < 0.22,
      });
    }
  }

  const isCompactViewport = vw <= 1024;
  const sidePopCount = isCompactViewport ? 60 : 95;
  const topPopCount = isCompactViewport ? 35 : 55;
  const followPopCount = isCompactViewport ? 40 : 65;

  // Twin side party poppers + top center burst
  spawnPopperBurst(vw * 0.08, vh * 0.92, -Math.PI / 3, 0.75, sidePopCount);
  spawnPopperBurst(vw * 0.92, vh * 0.92, (-2 * Math.PI) / 3, 0.75, sidePopCount);
  spawnPopperBurst(vw * 0.5, vh * 0.22, Math.PI / 2, Math.PI * 1.4, topPopCount);

  celebrationBurstTimerId = setTimeout(() => {
    spawnPopperBurst(vw * 0.16, vh * 0.85, -Math.PI / 2.6, 0.8, followPopCount);
    spawnPopperBurst(vw * 0.84, vh * 0.85, -Math.PI + Math.PI / 2.6, 0.8, followPopCount);
  }, 850);

  // Liquid-glass translucent balloons
  const balloonTints = [
    'rgba(251, 191, 36, 0.62)',
    'rgba(56, 189, 248, 0.60)',
    'rgba(16, 185, 129, 0.62)',
    'rgba(244, 114, 182, 0.60)',
    'rgba(167, 139, 250, 0.62)',
    'rgba(255, 255, 255, 0.45)',
  ];

  const balloonCount = isCompactViewport ? 11 : 18;
  for (let i = 0; i < balloonCount; i++) {
    const b = document.createElement('div');
    b.className = 'glass-balloon';
    b.style.left = `${4 + Math.random() * 90}%`;
    b.style.backgroundColor = balloonTints[i % balloonTints.length];
    b.style.setProperty('--dur', `${3.1 + Math.random() * 0.85}s`);
    b.style.setProperty('--delay', `${Math.random() * 0.65}s`);
    b.style.setProperty('--sway', `${(Math.random() - 0.5) * 80}px`);
    b.style.setProperty('--rot', `${(Math.random() - 0.5) * 18}deg`);
    celebrationBalloons.appendChild(b);
  }

  // Floating clapping badges
  const clapCount = isCompactViewport ? 8 : 12;
  for (let i = 0; i < clapCount; i++) {
    const clap = document.createElement('div');
    clap.className = 'floating-clap-badge';
    clap.textContent = '👏';
    clap.style.left = `${6 + Math.random() * 86}%`;
    clap.style.setProperty('--dur', `${2.8 + Math.random() * 1.0}s`);
    clap.style.setProperty('--delay', `${Math.random() * 0.85}s`);
    clap.style.setProperty('--sway', `${(Math.random() - 0.5) * 60}px`);
    celebrationBalloons.appendChild(clap);
  }

  const startTime = performance.now();
  function animateConfetti(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / durationMs, 1);
    const fadeOut = progress > 0.82 ? Math.max(0, (1 - progress) / 0.18) : 1;

    cctx.clearRect(0, 0, vw, vh);
    cctx.save();
    cctx.globalAlpha = fadeOut;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.vx *= 0.985;
      p.vy = p.vy * 0.985 + 0.28;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.rotSpeed;
      p.tilt += p.tiltSpeed;

      cctx.save();
      cctx.translate(p.x, p.y);
      cctx.rotate(p.rot);
      cctx.scale(1, Math.cos(p.tilt));
      cctx.fillStyle = p.color;
      if (p.isCircle) {
        cctx.beginPath();
        cctx.arc(0, 0, p.w * 0.45, 0, Math.PI * 2);
        cctx.fill();
      } else {
        cctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      cctx.restore();
    }

    cctx.restore();
    if (elapsed < durationMs) {
      celebrationRafId = requestAnimationFrame(animateConfetti);
    }
  }
  celebrationRafId = requestAnimationFrame(animateConfetti);

  celebrationTimerId = setTimeout(stopCelebration, durationMs);
}

modalCelebrate?.addEventListener('click', () => {
  triggerCelebration(4000);
});

function closeModal() {
  if (!certModal) return;
  stopCelebration();
  if (document.activeElement && certModal.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  certModal.classList.remove('active');
  certModal.setAttribute('aria-hidden', 'true');
  modalBody.innerHTML = '';
  document.body.style.overflow = '';
  if (lenis && typeof lenis.start === 'function') lenis.start();
}

document.querySelectorAll('.cert-verify-link').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.stopPropagation();
  });
});

document.querySelectorAll('.cert-card').forEach((card) => {
  card.addEventListener('click', () => {
    const src = card.getAttribute('data-src');
    const title = card.getAttribute('data-title');
    const type = card.getAttribute('data-type') || 'pdf';
    const verifyUrl = card.getAttribute('data-verify') || '';
    const thumbImg = card.querySelector('.cert-thumb-img');
    const previewSrc = thumbImg ? thumbImg.src : null;
    if (src) {
      openModal(src, title, type, previewSrc, verifyUrl);
    }
  });
});

// Legal Notice PDF Modal Trigger
legalPdfLink?.addEventListener('click', (e) => {
  e.preventDefault();
  openModal('./legal-notice.pdf', 'Intellectual Property, Copyright & Legal Terms Notice — Aryan Sharma', 'pdf', './portfolio_thumbnail.png');
});

modalClose?.addEventListener('click', closeModal);
modalBackdrop?.addEventListener('click', closeModal);

// 12. Contact Form Interactive Submission
contactForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const originalHtml = submitBtn.innerHTML;
  submitBtn.innerHTML = `<span>SENDING...</span>`;
  submitBtn.disabled = true;

  setTimeout(() => {
    submitBtn.innerHTML = originalHtml;
    submitBtn.disabled = false;
    formFeedback.textContent = '✓ Thank you! Your message has been sent to Aryan Sharma.';
    formFeedback.className = 'form-feedback success';
    contactForm.reset();

    setTimeout(() => {
      formFeedback.className = 'form-feedback';
    }, 5000);
  }, 900);
});

// 13. Dynamic Viewport, Orientation & Resize Handlers
let resizeDebounceTimer;
function handleResize() {
  clearTimeout(resizeDebounceTimer);
  resizeDebounceTimer = setTimeout(() => {
    resizeCanvas();
    updateScrollMetrics();
    if (lenis && typeof lenis.resize === 'function') {
      lenis.resize();
    }
  }, 120);
}

window.addEventListener('resize', handleResize, { passive: true });
window.addEventListener('orientationchange', () => {
  setTimeout(() => {
    resizeCanvas(true);
    updateScrollMetrics();
    if (lenis && typeof lenis.resize === 'function') {
      lenis.resize();
    }
  }, 160);
});

window.addEventListener('DOMContentLoaded', () => {
  resizeCanvas(true);
  updateScrollMetrics();
  preloadFrames();
  requestAnimationFrame(render);
});
