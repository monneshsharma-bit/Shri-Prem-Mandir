export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';
export type PaymentMethod = 'Paytm' | 'UPI' | 'Google Pay' | 'PhonePe' | 'Card';
export type PaymentStatus = 'gateway_unconfigured' | 'pending_verification' | 'verified' | 'failed';
export type MediaStatus = 'pending' | 'approved' | 'rejected';
export type AartiPeriod = 'morning' | 'evening' | 'special';
export type StreamType = 'youtube_live' | 'recorded_video';

export interface PoojaBooking {
  bookingId: string;
  devoteeName: string;
  mobile: string;
  email: string;
  deityId: string;
  deityName: string;
  poojaType: string;
  poojaDate: string;
  gotra: string;
  specialPrayer: string;
  amount: number;
  status: BookingStatus;
  userId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DonationRecord {
  donationId: string;
  donorName: string;
  mobile: string;
  email: string;
  panNumber: string;
  purpose: string;
  paymentMethod: PaymentMethod;
  amount: number;
  paymentStatus: PaymentStatus;
  gatewayOrderId: string;
  userId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DeityProfile {
  id: string;
  name: string;
  hindiName: string;
  title: string;
  description: string;
  mantra: string;
  aartiTiming: string;
  specialDay: string;
  imageUrl: string;
  order: number;
  updatedAt?: unknown;
}

export type SlideDurationSeconds = 3 | 5 | 6 | 10 | 15;

export interface GalleryPhoto {
  id: string;
  title: string;
  album: string;
  caption: string;
  imageUrl: string;
  thumbnailUrl?: string;
  sortOrder?: number;
  fileSize?: number;
  mimeType?: string;
  sourceDevice: string;
  status: MediaStatus;
  isSliderFeatured: boolean;
  uploadedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GalleryVideo {
  id: string;
  title: string;
  album: string;
  description: string;
  videoUrl: string;
  youtubeUrl: string;
  thumbnailUrl: string;
  sortOrder?: number;
  fileSize?: number;
  mimeType?: string;
  loopPlayback: boolean;
  status: MediaStatus;
  uploadedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FestivalEvent {
  id: string;
  title: string;
  hindiTitle: string;
  date: string;
  time: string;
  category: string;
  description: string;
  imageUrl: string;
  isFeatured: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AartiItem {
  id: string;
  name: string;
  hindiName: string;
  period: AartiPeriod;
  timing: string;
  description: string;
  streamType: StreamType;
  youtubeUrl: string;
  recordedVideoUrl: string;
  isLiveNow: boolean;
  order: number;
  updatedAt?: unknown;
}

export interface VisitorSummary {
  baseCount: number;
  uniqueVisitors: number;
  dailyDate: string;
  dailyCount: number;
  monthlyKey: string;
  monthlyCount: number;
  updatedAt?: unknown;
}

export interface WebsiteSettings {
  templeName: string;
  hindiName: string;
  tagline: string;
  location: string;
  welcomeTitle: string;
  welcomeMessage: string;
  aboutHistory: string;
  darshanHours: string;
  contactPerson: string;
  mobile: string;
  whatsapp: string;
  liveDarshanYoutubeUrl: string;
  liveDarshanActive: boolean;
  heroImageUrl: string;
  aartiBannerUrl: string;
  gallerySlideDuration?: SlideDurationSeconds;
  updatedAt?: unknown;
}

export interface GatewayStatus {
  liveEnabled: boolean;
  provider: string;
  credentialsConfigured: boolean;
  supportedChannels: PaymentMethod[];
  message: string;
}

export interface TempleNotification {
  id: string;
  title: string;
  hindiTitle: string;
  programDate: string;
  message: string;
  isArchived: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ImageTargetType = 'deity' | 'setting' | 'festival' | 'gallery' | 'video' | 'page_banner';

export interface ImageSlotRecord {
  slotId: string;
  targetType: ImageTargetType;
  targetId: string;
  label: string;
  currentUrl: string;
  previousUrl: string;
  historyUrls: string[];
  updatedBy: string;
  updatedAt?: unknown;
}

export type AdminRole = 'primary_admin' | 'secondary_admin' | 'media_uploader';

export interface AdminEmailRecord {
  emailKey: string;
  email: string;
  role: AdminRole;
  displayName?: string;
  grantedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AdminAccessRequest {
  requestId: string;
  uid: string;
  email: string;
  displayName: string;
  message: string;
  requestedRole: 'media_uploader' | 'admin';
  status: AccessRequestStatus;
  reviewedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
