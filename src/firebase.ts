import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

export const ADMIN_1_EMAIL = 'mail2monesh@gmail.com';
export const PRIMARY_ADMIN_EMAIL = ADMIN_1_EMAIL;
export const ADMIN_2_EMAIL = 'maneshsharma934@gmail.com';
export const ADMIN_2_MOBILE_DISPLAY = '+91 9935418739';
export const ADMIN_2_MOBILE_MASKED = '+91 ******8739';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
storage.maxUploadRetryTime = 120000;
storage.maxOperationRetryTime = 30000;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export function isPrimaryAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === ADMIN_1_EMAIL.toLowerCase();
}

export function isSecondaryAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === ADMIN_2_EMAIL.toLowerCase();
}

export function isAuthorizedAdminEmail(email: string | null | undefined): boolean {
  return isPrimaryAdminEmail(email) || isSecondaryAdminEmail(email);
}

export function validateEmailFormat(email: string, language: 'en' | 'hi' = 'en'): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new Error(
      language === 'hi'
        ? 'कृपया एक मान्य ईमेल पता दर्ज करें।'
        : 'Please enter a valid email address.'
    );
  }
  return normalized;
}

export function assertAuthorizedEmail(email: string, language: 'en' | 'hi' = 'en'): string {
  const normalized = validateEmailFormat(email, language);
  if (!isAuthorizedAdminEmail(normalized)) {
    throw new Error(
      language === 'hi'
        ? `केवल अधिकृत एडमिन ईमेल (${ADMIN_1_EMAIL} एवं ${ADMIN_2_EMAIL}) ही एडमिन पोर्टल में लॉगिन कर सकते हैं।`
        : `Access restricted: Only authorized Mandir Admins (${ADMIN_1_EMAIL} or ${ADMIN_2_EMAIL}) have administrative permissions.`
    );
  }
  return normalized;
}

export async function signInWithGoogle() {
  const result = await signInWithPopup(auth, googleProvider);
  if (!isAuthorizedAdminEmail(result.user.email)) {
    const attemptedEmail = result.user.email || 'unknown account';
    await signOut(auth).catch(() => {});
    throw new Error(
      `Access denied for ${attemptedEmail}. Google Admin sign-in is restricted to ${ADMIN_1_EMAIL} and ${ADMIN_2_EMAIL}.`
    );
  }
  return result;
}

export async function loginWithEmailPassword(
  email: string,
  password: string,
  language: 'en' | 'hi' = 'en'
) {
  const cleanEmail = validateEmailFormat(email, language);
  if (!password) {
    throw new Error(
      language === 'hi' ? 'कृपया अपना पासवर्ड दर्ज करें।' : 'Please enter your password.'
    );
  }
  return signInWithEmailAndPassword(auth, cleanEmail, password);
}

// Creates Admin account if email matches either authorized admin Gmail, or a strictly non-admin Standard Devotee account for any other email.
export async function registerUserAccount(
  email: string,
  password: string,
  displayName: string,
  language: 'en' | 'hi' = 'en'
) {
  const cleanEmail = validateEmailFormat(email, language);
  if (password.length < 8) {
    throw new Error(
      language === 'hi'
        ? 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।'
        : 'Password must be at least 8 characters long.'
    );
  }
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  const trimmedName = displayName.trim();
  if (trimmedName) {
    await updateProfile(cred.user, { displayName: trimmedName });
  }
  await sendEmailVerification(cred.user);
  return {
    cred,
    isAdminCandidate: isAuthorizedAdminEmail(cleanEmail),
  };
}

export async function resetAccountPassword(
  email: string,
  language: 'en' | 'hi' = 'en'
) {
  const cleanEmail = validateEmailFormat(email, language);
  await sendPasswordResetEmail(auth, cleanEmail);
}

export async function resendAuthorizedVerification(user: User) {
  await sendEmailVerification(user);
}

export async function updateAuthorizedProfile(updates: {
  displayName?: string;
  photoURL?: string;
}) {
  const current = auth.currentUser;
  if (!current || !isAuthorizedAdminEmail(current.email)) {
    throw new Error('Authorized administrator login required.');
  }
  await updateProfile(current, {
    ...(typeof updates.displayName === 'string' ? { displayName: updates.displayName } : {}),
    ...(typeof updates.photoURL === 'string' ? { photoURL: updates.photoURL } : {}),
  });
  await current.reload();
  return auth.currentUser;
}

export async function changeAuthorizedPassword(params: {
  currentPassword?: string;
  newPassword: string;
  language?: 'en' | 'hi';
}) {
  const language = params.language || 'en';
  const current = auth.currentUser;
  if (!current || !current.email || !isAuthorizedAdminEmail(current.email)) {
    throw new Error('Authorized administrator login required.');
  }
  if (params.newPassword.length < 8) {
    throw new Error(
      language === 'hi'
        ? 'नया पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।'
        : 'New password must be at least 8 characters long.'
    );
  }

  const hasPasswordProvider = current.providerData.some((p) => p.providerId === 'password');

  if (hasPasswordProvider) {
    if (!params.currentPassword) {
      throw new Error(
        language === 'hi'
          ? 'कृपया अपना वर्तमान पासवर्ड दर्ज करें।'
          : 'Please enter your current password.'
      );
    }
    const cred = EmailAuthProvider.credential(current.email, params.currentPassword);
    await reauthenticateWithCredential(current, cred);
    await updatePassword(current, params.newPassword);
    return;
  }

  const cred = EmailAuthProvider.credential(current.email, params.newPassword);
  try {
    await linkWithCredential(current, cred);
  } catch (err) {
    const code = err && typeof err === 'object' ? (err as { code?: string }).code : '';
    if (code === 'auth/requires-recent-login') {
      await reauthenticateWithPopup(current, googleProvider);
      await linkWithCredential(current, cred);
    } else {
      throw err;
    }
  }
}

export async function signOutUser() {
  return signOut(auth);
}

export function isUnauthorizedDomainError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code || '';
  const message = (err as { message?: string }).message || '';
  return code === 'auth/unauthorized-domain' || message.includes('auth/unauthorized-domain');
}

export function formatFirebaseAuthError(err: unknown, language: 'en' | 'hi'): string {
  const code = err && typeof err === 'object' ? (err as { code?: string }).code || '' : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
    return language === 'hi'
      ? `यह वेबसाइट डोमेन (${host || 'current domain'}) अभी Firebase Authentication के Authorized Domains में जुड़ा नहीं है। इसे जोड़ने के बाद लॉगिन तुरंत काम करेगा।`
      : `This website domain (${host || 'current domain'}) is not listed in Firebase Authentication Authorized Domains yet. Add it in Firebase Console to enable sign-in.`;
  }

  if (code === 'auth/operation-not-allowed') {
    return language === 'hi'
      ? 'Firebase Console -> Authentication -> Sign-in method में Email/Password विकल्प अभी सक्रिय नहीं है।'
      : 'Email/Password sign-in is not enabled in Firebase Console -> Authentication -> Sign-in method yet. Enable Email/Password there or use "Continue with Google".';
  }

  if (
    code === 'auth/wrong-password' ||
    code === 'auth/invalid-credential' ||
    code === 'auth/invalid-login-credentials'
  ) {
    return language === 'hi'
      ? 'गलत ईमेल या पासवर्ड। कृपया सही पासवर्ड दर्ज करें या "पासवर्ड भूल गए?" का उपयोग करें।'
      : 'Incorrect email or password. Please check your password or use "Forgot Password?".';
  }

  if (code === 'auth/user-not-found') {
    return language === 'hi'
      ? 'इस ईमेल के लिए अभी पासवर्ड खाता नहीं बना है। नीचे "नया उपयोगकर्ता" चुनें या Google से लॉगिन करें।'
      : 'No password account exists yet for this email. Switch to "Create User" or sign in with Google.';
  }

  if (code === 'auth/email-already-in-use') {
    return language === 'hi'
      ? 'यह ईमेल पहले से पंजीकृत है। कृपया लॉगिन करें या "पासवर्ड भूल गए?" का उपयोग करें।'
      : 'This email is already registered. Please sign in with your password or reset it.';
  }

  if (code === 'auth/weak-password') {
    return language === 'hi'
      ? 'पासवर्ड कमजोर है। कृपया कम से कम 8 अक्षरों का मजबूत पासवर्ड चुनें।'
      : 'Password is too weak. Please choose a stronger password (at least 8 characters).';
  }

  if (code === 'auth/requires-recent-login') {
    return language === 'hi'
      ? 'सुरक्षा कारणों से कृपया साइन आउट करके पुनः लॉगिन करें और फिर पासवर्ड बदलें।'
      : 'For security, please re-authenticate or sign in again before changing your password.';
  }

  if (code === 'auth/too-many-requests') {
    return language === 'hi'
      ? 'बहुत अधिक प्रयास किए गए हैं। कृपया कुछ मिनट बाद पुनः प्रयास करें।'
      : 'Too many attempts detected. Please wait a few minutes and try again.';
  }

  if (code === 'auth/popup-blocked') {
    return language === 'hi'
      ? 'ब्राउज़र ने Google Sign-In पॉपअप ब्लॉक कर दिया है। कृपया पॉपअप अनुमति देकर पुनः प्रयास करें।'
      : 'Your browser blocked the Google Sign-In popup. Please allow popups for this site and try again.';
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return language === 'hi'
      ? 'Google Sign-In पॉपअप पूरा होने से पहले बंद हो गया। कृपया दोबारा प्रयास करें।'
      : 'Google Sign-In was closed before completing. Please try again.';
  }

  return rawMessage || (language === 'hi' ? 'प्रमाणीकरण असफल रहा।' : 'Authentication failed. Please try again.');
}
