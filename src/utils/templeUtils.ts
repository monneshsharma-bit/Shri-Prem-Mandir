export function clampString(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function sanitizeId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned.length >= 2 ? cleaned : `${fallbackPrefix}-${Date.now()}`;
}

export function generateRecordId(prefix: string): string {
  const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
  const ts = Date.now().toString().slice(-5);
  return `${prefix}-${ts}-${rand}`;
}

export function isValidSafeUrl(url: string): boolean {
  if (!url) return true;
  if (url.startsWith('/')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function toYoutubeEmbedUrl(rawUrl: string): string | null {
  if (!rawUrl || !isValidSafeUrl(rawUrl)) return null;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '');
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = u.pathname.slice(1).split('/')[0];
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (u.pathname.startsWith('/embed/')) {
        videoId = u.pathname.replace('/embed/', '').split('/')[0];
      } else if (u.pathname.startsWith('/live/')) {
        videoId = u.pathname.replace('/live/', '').split('/')[0];
      } else if (u.pathname.startsWith('/shorts/')) {
        videoId = u.pathname.replace('/shorts/', '').split('/')[0];
      } else {
        videoId = u.searchParams.get('v') || '';
      }
    }
    if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;
    return `https://www.youtube.com/embed/${videoId}?rel=0`;
  } catch {
    return null;
  }
}

export function detectDeviceSource(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/Macintosh/i.test(ua)) return 'Mac';
  return 'Web Browser';
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function normalizeMediaServerUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, ''));
    }
  } catch {
    // invalid URL ignored
  }
  return '';
}

export function buildWebsiteSettingsFirestorePayload(
  ws: {
    templeName?: string;
    hindiName?: string;
    tagline?: string;
    location?: string;
    welcomeTitle?: string;
    welcomeMessage?: string;
    aboutHistory?: string;
    darshanHours?: string;
    contactPerson?: string;
    mobile?: string;
    whatsapp?: string;
    liveDarshanYoutubeUrl?: string;
    liveDarshanActive?: boolean;
    heroImageUrl?: string;
    aartiBannerUrl?: string;
    gallerySlideDuration?: number;
    cloudinaryCloudName?: string;
    cloudinaryUploadPreset?: string;
    mediaServerUrl?: string;
  },
  overrides?: {
    heroImageUrl?: string;
    aartiBannerUrl?: string;
    gallerySlideDuration?: 3 | 5 | 6 | 10 | 15;
  }
) {
  const rawDuration = Number(overrides?.gallerySlideDuration ?? ws.gallerySlideDuration);
  const validDuration = ([3, 5, 6, 10, 15].includes(rawDuration) ? rawDuration : 6) as
    | 3
    | 5
    | 6
    | 10
    | 15;

  const cloudName = clampString(ws.cloudinaryCloudName || '', 100);
  const uploadPreset = clampString(ws.cloudinaryUploadPreset || '', 100);
  const mediaServer = clampString(normalizeMediaServerUrl(ws.mediaServerUrl), 300);

  return {
    templeName: clampString(ws.templeName || 'Shri Prem Mandir', 120),
    hindiName: clampString(ws.hindiName || 'श्री प्रेम मंदिर', 120),
    tagline: clampString(ws.tagline || '', 200),
    location: clampString(ws.location || 'Mataji Park, Dabouli, Uttar Pradesh, India', 200),
    welcomeTitle: clampString(ws.welcomeTitle || '', 180),
    welcomeMessage: clampString(ws.welcomeMessage || '', 2000),
    aboutHistory: clampString(ws.aboutHistory || '', 4000),
    darshanHours: clampString(ws.darshanHours || '', 200),
    contactPerson: clampString(ws.contactPerson || 'Mr. Manish Sharma', 100),
    mobile: clampString(ws.mobile || '+91 9935418739', 30),
    whatsapp: clampString(ws.whatsapp || '', 30),
    liveDarshanYoutubeUrl: clampString(ws.liveDarshanYoutubeUrl || '', 500),
    liveDarshanActive: Boolean(ws.liveDarshanActive),
    heroImageUrl: clampString(overrides?.heroImageUrl ?? ws.heroImageUrl ?? '', 500),
    aartiBannerUrl: clampString(overrides?.aartiBannerUrl ?? ws.aartiBannerUrl ?? '', 500),
    gallerySlideDuration: validDuration,
    cloudinaryCloudName: cloudName,
    cloudinaryUploadPreset: uploadPreset,
    mediaServerUrl: mediaServer,
  };
}

let runtimeMediaServerOrigin = '';

export function setRuntimeMediaServerOrigin(origin: string): void {
  runtimeMediaServerOrigin = normalizeMediaServerUrl(origin);
}

export function getRuntimeMediaServerOrigin(): string {
  return runtimeMediaServerOrigin;
}

export function resolveMediaUrlWithOrigin(url?: string | null): string {
  if (!url) return '';
  if (url.startsWith('/uploads/media/') && runtimeMediaServerOrigin) {
    return `${runtimeMediaServerOrigin}${url}`;
  }
  return url;
}
