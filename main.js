import Lenis from './libs/lenis.mjs';

const TOTAL_FRAMES = 240;
const FRAME_PATH = (index) => `./frames/frame_${String(index).padStart(6, '0')}.jpg`;

// Touch & iOS / Low-Memory Device Detection
const isTouchDevice = () => {
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches
  );
};

const isIOSDevice = () => {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
};

const isTouch = isTouchDevice();
const isIOS = isIOSDevice();
const isLowMemoryDevice =
  isIOS ||
  isTouch ||
  window.innerWidth <= 1024 ||
  (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4);

// DOM Elements
const canvas = document.getElementById('animation-canvas');
const ctx =
  canvas instanceof HTMLCanvasElement
    ? canvas.getContext('2d', isIOS ? { alpha: false } : { alpha: false, desynchronized: true })
    : null;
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

// Memory-Bounded Frame Engine State
// Mobile/iOS uses step=2 (120 keyframes, ~9MB compressed) + LRU cache of 12 downscaled surfaces (~38MB RAM total)
// instead of keeping 240 full 1600x900 Image+ImageBitmap pairs (~2.7GB) which exceeds iOS WebKit Jetsam limits.
const FRAME_STRIDE = isLowMemoryDevice ? 2 : 1;
const activeFrameIndices = [];
for (let i = 1; i <= TOTAL_FRAMES; i += FRAME_STRIDE) {
  activeFrameIndices.push(i);
}
if (activeFrameIndices[activeFrameIndices.length - 1] !== TOTAL_FRAMES) {
  activeFrameIndices.push(TOTAL_FRAMES);
}

const MAX_DECODED_CACHE = isIOS ? 12 : isLowMemoryDevice ? 22 : TOTAL_FRAMES;
const frameBlobs = new Array(TOTAL_FRAMES + 1);
const anchorFrames = new Map();
const decodedLRU = new Map();
const pendingDecodeQueue = [];
const decodingSet = new Set();
let activeDecodeWorkers = 0;

let loadedCount = 0;
let totalAssetsCount = activeFrameIndices.length;
let currentFrame = 1;
let targetFrame = 1;
let lastDrawnFrame = -1;
let lastRequestedKeyframe = 1;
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

// 1. Initialize Smooth Scroll with Lenis (Native iOS/Touch Momentum + Silky Desktop Wheel)
function createLenisFallback() {
  return {
    raf: (_time) => {},
    scrollTo: (target, _options) => {
      const el = typeof target === 'string' ? document.querySelector(target) : target;
      if (el instanceof Element) {
        el.scrollIntoView({ behavior: 'smooth' });
      } else if (typeof target === 'number') {
        window.scrollTo({ top: target, behavior: 'smooth' });
      }
    },
    resize: () => {},
    stop: () => {},
    start: () => {},
    progress: 0,
  };
}

let lenis;
let targetProgress = 0;

try {
  if (typeof Lenis === 'function') {
    lenis = new Lenis({
      duration: isTouch ? 0.65 : 0.85,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      gestureOrientation: 'vertical',
      smoothWheel: true,
      wheelMultiplier: 1.0,
      syncTouch: false,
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
  lenis = createLenisFallback();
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
  if (
    isMobileMenuOpen &&
    mobileNavDrawer &&
    e.target instanceof Node &&
    !mobileNavDrawer.contains(e.target) &&
    !mobileMenuToggle?.contains(e.target)
  ) {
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
        const top = target.getBoundingClientRect().top + (window.scrollY || 0) - headerOffset;
        window.scrollTo({ top, behavior: 'smooth' });
      }
    }
  });
});

// 2. Resize Canvas Handling (Clamped DPR & Address-Bar Jitter Guard for Mobile/Tablet GPUs)
function resizeCanvas(force = false) {
  if (!(canvas instanceof HTMLCanvasElement) || !ctx) return;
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
  if (!frameSource || !(canvas instanceof HTMLCanvasElement) || !ctx) return;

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

// 4. Memory-Bounded Decode, LRU Eviction & Nearest Keyframe Lookup
function releaseSurface(surface) {
  if (!surface) return;
  try {
    if (typeof ImageBitmap !== 'undefined' && surface instanceof ImageBitmap) {
      surface.close();
    } else if (surface instanceof HTMLCanvasElement) {
      surface.width = 0;
      surface.height = 0;
    }
  } catch {
    // Safe release
  }
}

function setLRUFrame(index, surface) {
  if (decodedLRU.has(index)) {
    decodedLRU.delete(index);
  }
  decodedLRU.set(index, surface);

  while (decodedLRU.size > MAX_DECODED_CACHE) {
    const oldestKey = decodedLRU.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = decodedLRU.get(oldestKey);
    decodedLRU.delete(oldestKey);
    releaseSurface(evicted);
  }
}

function rasterizeScaledSurface(source, maxW, maxH) {
  const sw = source.width || source.naturalWidth || 1600;
  const sh = source.height || source.naturalHeight || 900;
  const scale = Math.min(1, maxW / sw, maxH / sh);
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const offscreen = document.createElement('canvas');
  offscreen.width = w;
  offscreen.height = h;
  const octx = offscreen.getContext('2d', { alpha: false });
  if (!octx) return offscreen;
  octx.drawImage(source, 0, 0, w, h);
  return offscreen;
}

async function decodeBlobToSurface(blob, maxW = 0, maxH = 0) {
  if (!blob) return null;

  // Prefer createImageBitmap when available (fast worker-thread decode)
  if (typeof createImageBitmap === 'function') {
    let bmp = null;
    try {
      bmp = await createImageBitmap(blob);
      if (maxW > 0 && maxH > 0) {
        const scaled = rasterizeScaledSurface(bmp, maxW, maxH);
        bmp.close();
        return scaled;
      }
      return bmp;
    } catch {
      try { bmp?.close(); } catch { /* ignore */ }
    }
  }

  // Fallback to ObjectURL + HTMLImageElement -> scaled canvas (revoking URL immediately)
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    if ('decode' in img) {
      await img.decode().catch(() => {});
    }
    const scaled = rasterizeScaledSurface(img, maxW || 1600, maxH || 900);
    img.src = '';
    return scaled;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function snapToKeyframe(index) {
  if (FRAME_STRIDE === 1) return Math.max(1, Math.min(TOTAL_FRAMES, Math.round(index)));
  const clamped = Math.max(1, Math.min(TOTAL_FRAMES, Math.round(index)));
  if (clamped === TOTAL_FRAMES) return TOTAL_FRAMES;
  const snapped = 1 + Math.round((clamped - 1) / FRAME_STRIDE) * FRAME_STRIDE;
  return Math.max(1, Math.min(TOTAL_FRAMES, snapped));
}

function enqueueWindowDecode(centerKeyframe) {
  if (!isLowMemoryDevice) return;
  lastRequestedKeyframe = centerKeyframe;
  const offsets = [0, 2, -2, 4, -4, 6, -6];
  for (let i = offsets.length - 1; i >= 0; i--) {
    const candidate = snapToKeyframe(centerKeyframe + offsets[i]);
    if (
      frameBlobs[candidate] &&
      !decodedLRU.has(candidate) &&
      !decodingSet.has(candidate) &&
      !pendingDecodeQueue.includes(candidate)
    ) {
      pendingDecodeQueue.unshift(candidate);
    }
  }
  pumpDecodeQueue();
}

function pumpDecodeQueue() {
  const maxConcurrent = isIOS ? 1 : 2;
  while (activeDecodeWorkers < maxConcurrent && pendingDecodeQueue.length > 0) {
    const keyframe = pendingDecodeQueue.shift();
    if (!keyframe || decodedLRU.has(keyframe) || decodingSet.has(keyframe)) continue;
    const blob = frameBlobs[keyframe];
    if (!blob) continue;

    decodingSet.add(keyframe);
    activeDecodeWorkers++;
    decodeBlobToSurface(blob, 854, 480)
      .then((surface) => {
        if (surface) {
          setLRUFrame(keyframe, surface);
          if (Math.abs(keyframe - lastRequestedKeyframe) <= 4) {
            needsForcedRedraw = true;
          }
        }
      })
      .finally(() => {
        decodingSet.delete(keyframe);
        activeDecodeWorkers--;
        if (pendingDecodeQueue.length > 0) pumpDecodeQueue();
      });
  }
}

function getRenderableFrame(index) {
  const key = snapToKeyframe(index);

  if (decodedLRU.has(key)) {
    const hit = decodedLRU.get(key);
    // Touch MRU entry only on low-memory bounded LRU
    if (isLowMemoryDevice) {
      decodedLRU.delete(key);
      decodedLRU.set(key, hit);
    }
    return hit;
  }

  enqueueWindowDecode(key);

  if (anchorFrames.has(key)) {
    return anchorFrames.get(key);
  }

  for (let offset = FRAME_STRIDE; offset < TOTAL_FRAMES; offset += FRAME_STRIDE) {
    const prev = key - offset;
    if (prev >= 1) {
      if (decodedLRU.has(prev)) return decodedLRU.get(prev);
      if (anchorFrames.has(prev)) return anchorFrames.get(prev);
    }
    const next = key + offset;
    if (next <= TOTAL_FRAMES) {
      if (decodedLRU.has(next)) return decodedLRU.get(next);
      if (anchorFrames.has(next)) return anchorFrames.get(next);
    }
  }
  return anchorFrames.get(1) || decodedLRU.get(1) || null;
}

// 5. Fetch Frame Blob Safely with AbortController Timeout
const FRAME_FETCH_TIMEOUT_MS = 10000;

async function attemptFetchFrameBlob(index) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = setTimeout(() => {
    controller?.abort();
  }, FRAME_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(FRAME_PATH(index), {
      signal: controller?.signal,
      cache: 'force-cache',
    });
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchFrameBlob(index) {
  if (!frameBlobs[index]) {
    let blob = await attemptFetchFrameBlob(index);
    if (!blob) {
      blob = await attemptFetchFrameBlob(index);
    }
    if (blob) {
      frameBlobs[index] = blob;
    }
  }
  loadedCount++;
  updateLoaderProgress();
  return frameBlobs[index] || null;
}

// Preload every unique page <img> URL cleanly without duplicating DOM Image elements in RAM
async function preloadUniqueImageUrl(src, imgEls) {
  imgEls.forEach((el) => {
    el.loading = 'eager';
    el.decoding = 'async';
  });

  const primary = imgEls[0];
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(finish, 8000);

    if (primary.complete && primary.naturalWidth > 0) {
      finish();
      return;
    }

    const pre = new Image();
    pre.decoding = 'async';
    pre.onload = finish;
    pre.onerror = finish;
    pre.src = src;
  });

  loadedCount++;
  updateLoaderProgress();
}

// 6. Update Loader UI (Guaranteed Non-Blocking Completion Across iOS & Desktop)
const LOADER_SAFETY_TIMEOUT_MS = isLowMemoryDevice ? 30000 : 50000;

function hideLoader() {
  if (!isLoaderHidden && loader) {
    if (loaderPercent) loaderPercent.textContent = '100%';
    if (loaderBar) loaderBar.style.width = '100%';
    if (loaderStatus) loaderStatus.textContent = 'EXPERIENCE READY';
    loader.classList.add('loaded');
    isLoaderHidden = true;
    document.body.style.overflow = '';
    needsForcedRedraw = true;
    updateScrollMetrics();
    if (lenis && typeof lenis.start === 'function') lenis.start();
    if (lenis && typeof lenis.resize === 'function') lenis.resize();
  }
}

function updateLoaderProgress() {
  const percent = Math.min(100, Math.round((loadedCount / Math.max(1, totalAssetsCount)) * 100));
  if (loaderPercent) loaderPercent.textContent = `${percent}%`;
  if (loaderBar) loaderBar.style.width = `${percent}%`;
  if (loaderStatus) {
    const frameTarget = activeFrameIndices.length;
    if (percent < 78) {
      loaderStatus.textContent = `LOADING 3D FRAMES (${Math.min(loadedCount, frameTarget)}/${frameTarget})`;
    } else if (percent < 100) {
      loaderStatus.textContent = 'PREPARING CERTIFICATES & UI';
    } else {
      loaderStatus.textContent = 'FINALIZING EXPERIENCE';
    }
  }
}

// Emergency safety fallback if a cellular/network stream stalls
setTimeout(hideLoader, LOADER_SAFETY_TIMEOUT_MS);

// 7. Full Asset Preloader: Memory-Safe Blobs + Anchor Surfaces + Page Images + Fonts (Timeout-Capped)
async function preloadFrames() {
  document.body.style.overflow = 'hidden';
  if (lenis && typeof lenis.stop === 'function') lenis.stop();

  try {
    const rawPageImages = Array.from(document.querySelectorAll('img')).filter((img) => Boolean(img.getAttribute('src')));
    const uniqueImgGroups = new Map();
    for (const img of rawPageImages) {
      const src = img.currentSrc || img.getAttribute('src');
      if (!src) continue;
      if (!uniqueImgGroups.has(src)) uniqueImgGroups.set(src, []);
      uniqueImgGroups.get(src).push(img);
    }

    totalAssetsCount = activeFrameIndices.length + uniqueImgGroups.size;

    // Step 1: Fetch & decode Frame 1 immediately behind preloader
    const firstBlob = await fetchFrameBlob(1);
    if (firstBlob) {
      const firstSurface = await decodeBlobToSurface(
        firstBlob,
        isLowMemoryDevice ? 854 : 0,
        isLowMemoryDevice ? 480 : 0
      );
      if (firstSurface) {
        setLRUFrame(1, firstSurface);
        if (isLowMemoryDevice) {
          anchorFrames.set(1, rasterizeScaledSurface(firstSurface, 512, 288));
        }
        resizeCanvas(true);
        drawFrame(firstSurface);
      }
    }

    // Step 2: Fetch remaining frame blobs into lightweight compressed Blob store (~9MB mobile / ~18MB desktop)
    const remainingFrames = activeFrameIndices.slice(1);
    const frameConcurrency = isLowMemoryDevice ? 5 : 12;
    const frameWorkers = Array.from({ length: frameConcurrency }, async () => {
      while (remainingFrames.length > 0) {
        const frameIndex = remainingFrames.shift();
        if (frameIndex !== undefined) {
          await fetchFrameBlob(frameIndex);
        }
      }
    });

    // Step 3: Warm all unique page images (avatar, projects, all 33 certificate thumbnails)
    const imgEntries = Array.from(uniqueImgGroups.entries());
    const imageConcurrency = isLowMemoryDevice ? 4 : 8;
    const imageWorkers = Array.from({ length: imageConcurrency }, async () => {
      while (imgEntries.length > 0) {
        const entry = imgEntries.shift();
        if (entry) {
          await preloadUniqueImageUrl(entry[0], entry[1]);
        }
      }
    });

    // Wait for all frame blobs & images, plus capped WebFont readiness (never block on blocked font CDNs)
    const fontsReady = document.fonts?.ready
      ? Promise.race([document.fonts.ready.catch(() => {}), new Promise((r) => setTimeout(r, 2500))])
      : Promise.resolve();

    await Promise.all([...frameWorkers, ...imageWorkers, fontsReady]);

    // Step 4: Pre-decode anchor surfaces (16 mini anchors on iOS/mobile -> ~9MB) or all 240 frames on Desktop
    if (isLowMemoryDevice) {
      const anchorStep = Math.max(1, Math.floor(activeFrameIndices.length / 16));
      for (let idx = 0; idx < activeFrameIndices.length; idx += anchorStep) {
        const frameNum = activeFrameIndices[idx];
        if (!anchorFrames.has(frameNum) && frameBlobs[frameNum]) {
          const surface = await decodeBlobToSurface(frameBlobs[frameNum], 512, 288);
          if (surface) anchorFrames.set(frameNum, surface);
        }
      }
      if (!anchorFrames.has(TOTAL_FRAMES) && frameBlobs[TOTAL_FRAMES]) {
        const lastSurface = await decodeBlobToSurface(frameBlobs[TOTAL_FRAMES], 512, 288);
        if (lastSurface) anchorFrames.set(TOTAL_FRAMES, lastSurface);
      }
      // Warm initial first frames so opening scroll has zero decode delay
      for (const warmIdx of activeFrameIndices.slice(1, 5)) {
        if (frameBlobs[warmIdx] && !decodedLRU.has(warmIdx)) {
          const s = await decodeBlobToSurface(frameBlobs[warmIdx], 854, 480);
          if (s) setLRUFrame(warmIdx, s);
        }
      }
    } else {
      const decodeQueue = activeFrameIndices.slice(1);
      const decodeWorkers = Array.from({ length: 6 }, async () => {
        while (decodeQueue.length > 0) {
          const frameNum = decodeQueue.shift();
          if (frameNum && frameBlobs[frameNum] && !decodedLRU.has(frameNum)) {
            const surface = await decodeBlobToSurface(frameBlobs[frameNum], 0, 0);
            if (surface) setLRUFrame(frameNum, surface);
            // Release raw desktop blob once Bitmap is pinned
            frameBlobs[frameNum] = null;
          }
        }
      });
      await Promise.all(decodeWorkers);
      frameBlobs[1] = null;
    }

    await new Promise((r) => setTimeout(r, 90));
  } finally {
    hideLoader();
  }
}

// 8. Animation & Render Loop with Zero Layout Thrash & Silky Flow
function render(time) {
  if (lenis && typeof lenis.raf === 'function') {
    lenis.raf(time);
  }

  const scrollY = window.scrollY || 0;
  const isScrolled = scrollY > 30;
  if (isScrolled !== lastScrolledState) {
    siteHeader?.classList.toggle('scrolled', isScrolled);
    lastScrolledState = isScrolled;
  }

  let progress = targetProgress;
  if (!isTouch && lenis && typeof lenis.progress === 'number' && !isNaN(lenis.progress) && lenis.progress >= 0) {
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
  const isActive = floatingConnectHub?.classList.toggle('active');
  floatingConnectBtn.setAttribute('aria-expanded', String(Boolean(isActive)));
});

document.addEventListener('click', (e) => {
  if (
    floatingConnectHub?.classList.contains('active') &&
    e.target instanceof Node &&
    !floatingConnectHub.contains(e.target)
  ) {
    floatingConnectHub.classList.remove('active');
    floatingConnectBtn?.setAttribute('aria-expanded', 'false');
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    floatingConnectHub?.classList.remove('active');
    floatingConnectBtn?.setAttribute('aria-expanded', 'false');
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
let lastFocusedElement = null;

function openModal(src, title, type, previewSrc = '', verifyUrl = '') {
  if (!certModal || !modalBody) return;
  lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (modalTitle) modalTitle.textContent = title || 'Document';
  if (modalVerify instanceof HTMLAnchorElement) {
    if (verifyUrl) {
      modalVerify.href = verifyUrl;
      modalVerify.hidden = false;
    } else {
      modalVerify.href = '#';
      modalVerify.hidden = true;
    }
  }
  if (modalDownload instanceof HTMLAnchorElement) {
    modalDownload.href = src;
    modalDownload.setAttribute('download', title || 'document');
  }
  modalBody.replaceChildren();

  const isMobile = window.innerWidth <= 768;

  if (type === 'image') {
    const img = document.createElement('img');
    img.src = src;
    img.alt = title || 'Certificate Preview';
    img.loading = 'eager';
    modalBody.appendChild(img);
  } else if (type === 'pdf') {
    // On iOS/mobile browsers, native iframe PDF embedding can fail or clip pages.
    // Provide a rich responsive image preview with a direct 1-tap view action.
    if ((isMobile || isIOS) && previewSrc) {
      const wrap = document.createElement('div');
      wrap.className = 'modal-mobile-pdf-wrap';

      const img = document.createElement('img');
      img.src = previewSrc;
      img.alt = title || 'Certificate Document Preview';
      img.className = 'modal-mobile-preview-img';

      const actionBtn = document.createElement('a');
      actionBtn.href = src;
      actionBtn.target = '_blank';
      actionBtn.rel = 'noopener noreferrer';
      actionBtn.className = 'btn-pill modal-mobile-pdf-btn';

      const labelSpan = document.createElement('span');
      labelSpan.textContent = 'VIEW FULL DOCUMENT (PDF) ↗';
      actionBtn.appendChild(labelSpan);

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
  modalClose?.focus();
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
  if (celebrationBalloons) celebrationBalloons.replaceChildren();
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
  if (!(celebrationCanvas instanceof HTMLCanvasElement)) return;
  celebrationCanvas.width = vw * dpr;
  celebrationCanvas.height = vh * dpr;
  const cctx = celebrationCanvas.getContext('2d');
  if (!cctx) return;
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
  if (document.activeElement instanceof HTMLElement && certModal.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  certModal.classList.remove('active');
  certModal.setAttribute('aria-hidden', 'true');
  modalBody?.replaceChildren();
  document.body.style.overflow = '';
  if (lenis && typeof lenis.start === 'function') lenis.start();
  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
    lastFocusedElement = null;
  }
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
    const previewSrc = thumbImg instanceof HTMLImageElement ? thumbImg.src : '';
    if (src) {
      openModal(src, title, type, previewSrc, verifyUrl);
    }
  });
});

// Legal Notice PDF Modal Trigger
legalPdfLink?.addEventListener('click', (e) => {
  e.preventDefault();
  openModal('./legal-notice.pdf', 'Intellectual Property, Copyright & Legal Terms Notice — Aryan Sharma', 'pdf', './portfolio_thumbnail.png', '');
});

modalClose?.addEventListener('click', closeModal);
modalBackdrop?.addEventListener('click', closeModal);

// 12. Contact Form Interactive Submission (Honeypot, Cooldown & Optional Env Endpoint)
const submitBtnText = document.getElementById('submit-btn-text');
let lastContactSubmitAt = 0;

function getFieldValue(form, selector) {
  const el = form.querySelector(selector);
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value.trim() : '';
}

contactForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!(contactForm instanceof HTMLFormElement) || !formFeedback) return;

  const honeypot = getFieldValue(contactForm, 'input[name="company_website"]');
  if (honeypot) {
    contactForm.reset();
    return;
  }

  const now = Date.now();
  if (now - lastContactSubmitAt < 10000) {
    formFeedback.textContent = 'Please wait a few seconds before sending another message.';
    formFeedback.className = 'form-feedback';
    return;
  }

  const nameVal = getFieldValue(contactForm, '#name');
  const emailVal = getFieldValue(contactForm, '#email');
  const phoneVal = getFieldValue(contactForm, '#phone');
  const msgVal = getFieldValue(contactForm, '#message');

  if (!nameVal || !emailVal || !msgVal) {
    formFeedback.textContent = 'Please complete your name, email, and project details.';
    formFeedback.className = 'form-feedback';
    return;
  }

  const originalText = submitBtnText ? submitBtnText.textContent : 'SEND MESSAGE';
  if (submitBtnText) submitBtnText.textContent = 'SENDING...';
  if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = true;

  const endpoint = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_CONTACT_ENDPOINT : '';
  try {
    if (endpoint && !endpoint.includes('your_form_id')) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name: nameVal, email: emailVal, phone: phoneVal, message: msgVal }),
      });
      if (!res.ok) throw new Error('Submission failed');
    } else {
      await new Promise((r) => setTimeout(r, 650));
    }

    lastContactSubmitAt = Date.now();
    formFeedback.textContent = '✓ Thank you! Your message has been received.';
    formFeedback.className = 'form-feedback success';
    contactForm.reset();
  } catch {
    formFeedback.textContent = 'Could not submit automatically — please email aaddisharmarkczw@gmail.com directly.';
    formFeedback.className = 'form-feedback';
  } finally {
    if (submitBtnText) submitBtnText.textContent = originalText;
    if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = false;
    setTimeout(() => {
      if (formFeedback) formFeedback.className = 'form-feedback';
    }, 5000);
  }
});

// 13. Mobile Testimonials Snap Carousel Controls & Pagination Dots
function setupTestimonialsCarousel() {
  const track = document.getElementById('testimonials-grid');
  const dotsWrap = document.getElementById('testimonials-dots');
  const counterEl = document.getElementById('testimonials-counter');
  const prevBtn = document.getElementById('testimonials-prev');
  const nextBtn = document.getElementById('testimonials-next');
  if (!track || !dotsWrap) return;

  const cards = Array.from(track.querySelectorAll('.testimonial-card'));
  if (!cards.length) return;

  dotsWrap.replaceChildren();
  const dots = cards.map((_, idx) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = idx === 0 ? 'testimonial-dot active' : 'testimonial-dot';
    dot.setAttribute('aria-label', `View review ${idx + 1}`);
    dot.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
    dot.addEventListener('click', () => {
      goToReview(idx);
    });
    dotsWrap.appendChild(dot);
    return dot;
  });

  let activeReviewIdx = 0;

  function setActiveDot(idx) {
    activeReviewIdx = Math.max(0, Math.min(cards.length - 1, idx));
    dots.forEach((dot, i) => {
      const isAct = i === activeReviewIdx;
      dot.classList.toggle('active', isAct);
      dot.setAttribute('aria-selected', String(isAct));
    });
    if (counterEl) {
      counterEl.textContent = `${String(activeReviewIdx + 1).padStart(2, '0')} / ${String(cards.length).padStart(2, '0')}`;
    }
  }

  function goToReview(idx) {
    const clamped = Math.max(0, Math.min(cards.length - 1, idx));
    const card = cards[clamped];
    if (!card) return;
    const targetLeft = clamped === 0 ? 0 : Math.max(0, card.offsetLeft - 2);
    track.scrollTo({ left: targetLeft, behavior: 'smooth' });
    setActiveDot(clamped);
  }

  let scrollTicking = false;
  track.addEventListener(
    'scroll',
    () => {
      if (scrollTicking) return;
      scrollTicking = true;
      requestAnimationFrame(() => {
        scrollTicking = false;
        const firstCard = cards[0];
        const gap = cards[1] ? cards[1].offsetLeft - (firstCard.offsetLeft + firstCard.offsetWidth) : 14;
        const step = Math.max(1, firstCard.offsetWidth + Math.max(0, gap));
        const idx = Math.round(track.scrollLeft / step);
        if (idx !== activeReviewIdx) {
          setActiveDot(idx);
        }
      });
    },
    { passive: true }
  );

  prevBtn?.addEventListener('click', () => {
    goToReview(activeReviewIdx - 1 < 0 ? cards.length - 1 : activeReviewIdx - 1);
  });

  nextBtn?.addEventListener('click', () => {
    goToReview((activeReviewIdx + 1) % cards.length);
  });
}

// 14. Dynamic Viewport, Orientation & Resize Handlers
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

function initPortfolio() {
  resizeCanvas(true);
  setupTestimonialsCarousel();
  updateScrollMetrics();

  // Keep scroll bounds and Lenis limit synced with any dynamic height changes down to the footer
  if (typeof ResizeObserver === 'function' && document.body) {
    let bodyResizeTick = false;
    const bodyObserver = new ResizeObserver(() => {
      if (bodyResizeTick) return;
      bodyResizeTick = true;
      requestAnimationFrame(() => {
        bodyResizeTick = false;
        updateScrollMetrics();
        if (lenis && typeof lenis.resize === 'function') {
          lenis.resize();
        }
      });
    });
    bodyObserver.observe(document.body);
  }

  window.addEventListener('load', () => {
    updateScrollMetrics();
    if (lenis && typeof lenis.resize === 'function') {
      lenis.resize();
    }
  });

  preloadFrames();
  requestAnimationFrame(render);
}

window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    hideLoader();
    resizeCanvas(true);
    updateScrollMetrics();
    needsForcedRedraw = true;
  }
});

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initPortfolio);
} else {
  initPortfolio();
}
