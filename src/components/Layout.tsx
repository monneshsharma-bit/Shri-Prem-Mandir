import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Check,
  ChevronDown,
  Globe,
  KeyRound,
  LayoutDashboard,
  LogIn,
  LogOut,
  MapPin,
  Menu,
  Phone,
  Settings,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useTemple } from '../context/TempleContext';
import { LedFootfallCounter } from './LedFootfallCounter';
import { UpiDonationModal } from './UpiDonationModal';
import { ResolvedImg } from '../utils/mediaAssets';
import { DEFAULT_SETTINGS_HI, NAV_LABELS, t } from '../data/translations';
import { DEFAULT_WEBSITE_SETTINGS } from '../data/templeDefaults';

const PUBLIC_ROUTE_PATHS = [
  '/',
  '/about',
  '/deities',
  '/pooja',
  '/aarti',
  '/live-darshan',
  '/gallery',
  '/videos',
  '/donate',
  '/festivals',
  '/contact',
];

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    language,
    setLanguage,
    isAdmin,
    activeAdminProfile,
    logoutAll,
    websiteSettings,
    visitorSummary,
    openDonationModal,
  } = useTemple();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const langMenuRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const routePaths = isAdmin
    ? [...PUBLIC_ROUTE_PATHS, '/admin', '/account']
    : [...PUBLIC_ROUTE_PATHS, '/login'];

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangMenuOpen(false);
        setMoreMenuOpen(false);
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const totalVisitors = visitorSummary.baseCount + visitorSummary.uniqueVisitors;
  const cleanPhone = (websiteSettings.mobile || '+91 9935418739').replace(/\s+/g, '');
  const waDigits = (websiteSettings.whatsapp || '919935418739').replace(/[^0-9]/g, '');
  const waUrl = `https://wa.me/${waDigits.startsWith('91') ? waDigits : `91${waDigits}`}`;

  const displayTempleName =
    language === 'hi' ? websiteSettings.hindiName : websiteSettings.templeName;
  const displayTagline =
    language === 'hi' && websiteSettings.tagline === DEFAULT_WEBSITE_SETTINGS.tagline
      ? DEFAULT_SETTINGS_HI.tagline
      : websiteSettings.tagline;
  const displayLocation =
    language === 'hi' && websiteSettings.location === DEFAULT_WEBSITE_SETTINGS.location
      ? DEFAULT_SETTINGS_HI.location
      : websiteSettings.location;
  const displayDarshanHours =
    language === 'hi' && websiteSettings.darshanHours === DEFAULT_WEBSITE_SETTINGS.darshanHours
      ? DEFAULT_SETTINGS_HI.darshanHours
      : websiteSettings.darshanHours;
  const displayContactPerson =
    language === 'hi' && websiteSettings.contactPerson === DEFAULT_WEBSITE_SETTINGS.contactPerson
      ? DEFAULT_SETTINGS_HI.contactPerson
      : websiteSettings.contactPerson;

  const navLabel = (path: string) =>
    language === 'hi' ? NAV_LABELS[path]?.hi || path : NAV_LABELS[path]?.en || path;

  const profileName =
    activeAdminProfile?.displayName ||
    (activeAdminProfile?.role === 'secondary_admin' ? 'Manish Sharma' : 'Monesh Sharma');
  const profileInitials =
    profileName
      .trim()
      .split(/\s+/)
      .map((part) => part[0]?.toUpperCase() || '')
      .slice(0, 2)
      .join('') || 'MS';

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    setDrawerOpen(false);
    await logoutAll();
    if (location.pathname === '/admin' || location.pathname === '/account') {
      navigate('/login', { replace: true });
    }
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `whitespace-nowrap shrink-0 text-sm font-medium transition-colors pb-0.5 ${
      isActive
        ? 'text-[#F6DF9B] border-b border-[#C59B38]'
        : 'text-[#FBF7EE]/85 hover:text-[#F6DF9B]'
    }`;

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF7EE] text-[#2A0A10]">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-[#3B0A12] border-b border-[#C59B38]/30">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-5">
          {/* Zone 1: Single-line Brand Wordmark */}
          <Link
            to="/"
            onClick={() => {
              setDrawerOpen(false);
              setMoreMenuOpen(false);
              setLangMenuOpen(false);
              setProfileMenuOpen(false);
            }}
            className={`text-lg sm:text-xl font-bold tracking-wide text-[#F6DF9B] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#C59B38] ${
              language === 'hi' ? 'font-hindi' : 'font-display'
            }`}
          >
            {displayTempleName}
          </Link>

          {/* Zone 2: Concise Single-line Navigation Links */}
          <nav className="hidden lg:flex items-center gap-5" aria-label="Primary Navigation">
            <NavLink to="/deities" className={linkClass}>
              {t(language, 'Deities', 'देवी-देवता')}
            </NavLink>
            <NavLink to="/pooja" className={linkClass}>
              {navLabel('/pooja')}
            </NavLink>
            <NavLink to="/aarti" className={linkClass}>
              {navLabel('/aarti')}
            </NavLink>
            <NavLink to="/gallery" className={linkClass}>
              {t(language, 'Gallery', 'गैलरी')}
            </NavLink>
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen((prev) => !prev);
                  setLangMenuOpen(false);
                  setProfileMenuOpen(false);
                }}
                className="flex items-center gap-1 whitespace-nowrap shrink-0 text-sm font-medium text-[#FBF7EE]/85 hover:text-[#F6DF9B] transition-colors py-1"
                aria-expanded={moreMenuOpen}
              >
                <span>{t(language, 'Explore', 'अन्य पृष्ठ')}</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {moreMenuOpen && (
                <div
                  className="absolute right-0 mt-3 w-56 bg-[#2B070D] border border-[#C59B38]/35 shadow-xl py-2 z-50"
                  onMouseLeave={() => setMoreMenuOpen(false)}
                >
                  {routePaths.map((path) => (
                    <Link
                      key={path}
                      to={path}
                      onClick={() => setMoreMenuOpen(false)}
                      className={`block px-4 py-2 text-sm transition-colors ${
                        location.pathname === path
                          ? 'bg-[#4A0E17] text-[#F6DF9B] font-medium'
                          : 'text-[#FBF7EE]/85 hover:bg-[#4A0E17]/70 hover:text-[#F6DF9B]'
                      }`}
                    >
                      {navLabel(path)}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </nav>

          {/* Zone 3: Top-Right Donation Action + Language Switcher + Admin Profile Dropdown / Login */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openDonationModal()}
              className="hidden sm:inline-block px-3.5 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-[#FBF7EE] text-xs sm:text-sm font-semibold tracking-wide transition-colors whitespace-nowrap shrink-0"
            >
              {navLabel('/donate')}
            </button>

            {/* Top-Right Language Switcher */}
            <div className="relative" ref={langMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setLangMenuOpen((prev) => !prev);
                  setMoreMenuOpen(false);
                  setProfileMenuOpen(false);
                }}
                aria-expanded={langMenuOpen}
                aria-haspopup="menu"
                aria-label={t(language, 'Select Website Language', 'वेबसाइट भाषा चुनें')}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 border border-[#C59B38]/60 bg-[#2B070D] hover:bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold whitespace-nowrap transition-colors"
              >
                <Globe className="w-3.5 h-3.5 text-[#C59B38]" />
                <span className="hidden xs:inline">{language === 'hi' ? 'हिन्दी' : 'English'}</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {langMenuOpen && (
                <div
                  role="menu"
                  aria-label="Language options"
                  className="absolute right-0 mt-2 w-44 bg-[#2B070D] border border-[#C59B38]/60 shadow-2xl py-1.5 z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setLanguage('en');
                      setLangMenuOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between transition-colors ${
                      language === 'en'
                        ? 'bg-[#4A0E17] text-[#F6DF9B] font-bold'
                        : 'text-[#FBF7EE]/90 hover:bg-[#4A0E17]/70'
                    }`}
                  >
                    <span>English</span>
                    {language === 'en' && <Check className="w-3.5 h-3.5 text-[#25FF4A]" />}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setLanguage('hi');
                      setLangMenuOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left text-xs font-hindi flex items-center justify-between border-t border-[#C59B38]/20 transition-colors ${
                      language === 'hi'
                        ? 'bg-[#4A0E17] text-[#F6DF9B] font-bold'
                        : 'text-[#FBF7EE]/90 hover:bg-[#4A0E17]/70'
                    }`}
                  >
                    <span>हिन्दी (Hindi)</span>
                    {language === 'hi' && <Check className="w-3.5 h-3.5 text-[#25FF4A]" />}
                  </button>
                </div>
              )}
            </div>

            {/* Top-Right Profile Avatar Icon & Account Menu (when Admin logged in) OR Login Link */}
            {isAdmin && activeAdminProfile ? (
              <div className="relative" ref={profileMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen((prev) => !prev);
                    setLangMenuOpen(false);
                    setMoreMenuOpen(false);
                  }}
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  aria-label={t(language, 'Admin Account Menu', 'एडमिन खाता मेनू')}
                  className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 border border-[#C59B38]/70 bg-[#2B070D] hover:bg-[#4A0E17] text-[#F6DF9B] rounded-full transition-colors"
                >
                  <span className="w-7 h-7 rounded-full bg-[#E66C14] text-white text-xs font-bold flex items-center justify-center overflow-hidden border border-[#F6DF9B]/50 shrink-0">
                    {activeAdminProfile.photoURL ? (
                      <ResolvedImg
                        src={activeAdminProfile.photoURL}
                        alt={profileName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>{profileInitials}</span>
                    )}
                  </span>
                  <span className="hidden md:inline text-xs font-semibold max-w-[115px] truncate">
                    {profileName}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#C59B38]" />
                </button>

                {profileMenuOpen && (
                  <div
                    role="menu"
                    aria-label="User profile options"
                    className="absolute right-0 mt-2 w-60 bg-[#2B070D] border border-[#C59B38]/65 shadow-2xl py-2 z-50 text-xs"
                  >
                    <div className="px-4 py-2.5 border-b border-[#C59B38]/25">
                      <p className="font-semibold text-[#F6DF9B] truncate">{profileName}</p>
                      <p className="text-[11px] text-[#E8D5A7]/80 font-mono-nums truncate">
                        {activeAdminProfile.email}
                      </p>
                    </div>

                    <Link
                      to="/account"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2.5 text-[#FBF7EE]/90 hover:bg-[#4A0E17] hover:text-[#F6DF9B]"
                    >
                      <Settings className="w-3.5 h-3.5 text-[#C59B38]" />
                      <span>{t(language, 'Account Settings', 'खाता सेटिंग्स')}</span>
                    </Link>

                    <Link
                      to="/account#password"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2.5 text-[#FBF7EE]/90 hover:bg-[#4A0E17] hover:text-[#F6DF9B]"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#C59B38]" />
                      <span>
                        {activeAdminProfile.authMethod === 'mobile_otp'
                          ? t(language, 'Mobile OTP Security', 'मोबाइल OTP सुरक्षा')
                          : t(language, 'Change Password', 'पासवर्ड बदलें')}
                      </span>
                    </Link>

                    <Link
                      to="/account#profile"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2.5 text-[#FBF7EE]/90 hover:bg-[#4A0E17] hover:text-[#F6DF9B]"
                    >
                      <UserIcon className="w-3.5 h-3.5 text-[#C59B38]" />
                      <span>{t(language, 'Profile Information', 'प्रोफ़ाइल जानकारी')}</span>
                    </Link>

                    <Link
                      to="/admin"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2.5 text-[#FBF7EE]/90 hover:bg-[#4A0E17] hover:text-[#F6DF9B] border-t border-[#C59B38]/20"
                    >
                      <LayoutDashboard className="w-3.5 h-3.5 text-[#E66C14]" />
                      <span>{t(language, 'Admin Dashboard', 'एडमिन डैशबोर्ड')}</span>
                    </Link>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left text-[#FCA5A5] hover:bg-[#4A0E17] hover:text-white border-t border-[#C59B38]/25 font-semibold"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t(language, 'Log Out', 'लॉग आउट')}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#C59B38]/60 bg-[#2B070D] hover:bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold whitespace-nowrap transition-colors"
              >
                <LogIn className="w-3.5 h-3.5 text-[#E66C14]" />
                <span className="hidden sm:inline">{t(language, 'Admin Login', 'एडमिन लॉगिन')}</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="lg:hidden p-2 text-[#F6DF9B] hover:bg-[#4A0E17] transition-colors"
              aria-label={t(language, 'Open Navigation Menu', 'मेनू खोलें')}
            >
              {drawerOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Full Navigation Drawer */}
        {drawerOpen && (
          <div className="lg:hidden bg-[#2B070D] border-t border-[#C59B38]/25 px-4 py-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {routePaths.map((path) => (
                <Link
                  key={path}
                  to={path}
                  onClick={() => setDrawerOpen(false)}
                  className={`px-3 py-2.5 text-sm border transition-colors ${
                    location.pathname === path
                      ? 'border-[#C59B38] bg-[#4A0E17] text-[#F6DF9B] font-medium'
                      : 'border-[#C59B38]/15 text-[#FBF7EE]/90 hover:border-[#C59B38]/40'
                  }`}
                >
                  {navLabel(path)}
                </Link>
              ))}
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-2.5 bg-[#4A0E17] border border-[#C59B38]/40 text-[#FCA5A5] text-xs font-semibold flex items-center justify-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t(language, 'Log Out', 'लॉग आउट')}</span>
              </button>
            )}
          </div>
        )}
      </header>

      {/* Main Page Content */}
      <main className="flex-1">{children}</main>

      {/* Footer */}
      <footer className="bg-[#2B070D] text-[#FBF7EE] border-t border-[#C59B38]/35 mt-16">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-14">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-12 border-b border-[#C59B38]/20">
            {/* Temple Identity */}
            <div className="md:col-span-4 space-y-3">
              <p className="font-hindi text-xl text-[#F6DF9B] font-semibold">
                {websiteSettings.hindiName}
              </p>
              <h2 className="font-display text-2xl font-bold text-[#FBF7EE]">
                {websiteSettings.templeName}
              </h2>
              <p className="text-sm text-[#E8D5A7]/80 leading-relaxed max-w-sm">
                {displayTagline}
              </p>
              <div className="pt-2 flex items-start gap-2 text-sm text-[#E8D5A7]">
                <MapPin className="w-4 h-4 text-[#C59B38] shrink-0 mt-0.5" />
                <span>{displayLocation}</span>
              </div>
              <p className="text-xs text-[#E8D5A7]/75 pt-1">{displayDarshanHours}</p>
            </div>

            {/* Quick Links Column 1 */}
            <div className="md:col-span-2 space-y-2.5">
              <h3 className="font-display text-xs uppercase tracking-widest text-[#C59B38] font-semibold">
                {t(language, 'Mandir Portals', 'मंदिर मुख्य लिंक')}
              </h3>
              <ul className="space-y-2 text-sm text-[#FBF7EE]/85">
                <li><Link to="/" className="hover:text-[#F6DF9B]">{navLabel('/')}</Link></li>
                <li><Link to="/about" className="hover:text-[#F6DF9B]">{navLabel('/about')}</Link></li>
                <li><Link to="/deities" className="hover:text-[#F6DF9B]">{navLabel('/deities')}</Link></li>
                <li><Link to="/pooja" className="hover:text-[#F6DF9B]">{navLabel('/pooja')}</Link></li>
                <li><Link to="/aarti" className="hover:text-[#F6DF9B]">{navLabel('/aarti')}</Link></li>
                <li><Link to="/live-darshan" className="hover:text-[#F6DF9B]">{navLabel('/live-darshan')}</Link></li>
              </ul>
            </div>

            {/* Quick Links Column 2 */}
            <div className="md:col-span-2 space-y-2.5">
              <h3 className="font-display text-xs uppercase tracking-widest text-[#C59B38] font-semibold">
                {t(language, 'Seva & Media', 'सेवा एवं मीडिया')}
              </h3>
              <ul className="space-y-2 text-sm text-[#FBF7EE]/85">
                <li><Link to="/gallery" className="hover:text-[#F6DF9B]">{navLabel('/gallery')}</Link></li>
                <li><Link to="/videos" className="hover:text-[#F6DF9B]">{navLabel('/videos')}</Link></li>
                <li><Link to="/donate" className="hover:text-[#F6DF9B]">{navLabel('/donate')}</Link></li>
                <li><Link to="/festivals" className="hover:text-[#F6DF9B]">{navLabel('/festivals')}</Link></li>
                <li><Link to="/contact" className="hover:text-[#F6DF9B]">{navLabel('/contact')}</Link></li>
                <li>
                  <Link to={isAdmin ? '/admin' : '/login'} className="hover:text-[#F6DF9B]">
                    {isAdmin ? navLabel('/admin') : navLabel('/login')}
                  </Link>
                </li>
              </ul>
            </div>

            {/* Contact & Single-Column Total Visits Counter */}
            <div className="md:col-span-4 space-y-4">
              <h3 className="font-display text-xs uppercase tracking-widest text-[#C59B38] font-semibold">
                {t(language, 'Temple Office & Contact', 'मंदिर कार्यालय एवं संपर्क')}
              </h3>
              <div className="bg-[#3B0A12] border border-[#C59B38]/25 p-5 space-y-2.5">
                <p className="text-sm font-semibold text-[#F6DF9B]">{displayContactPerson}</p>
                <p className="text-sm text-[#FBF7EE]/90 font-mono-nums">
                  {t(language, 'Mobile', 'मोबाइल')}: {websiteSettings.mobile}
                </p>
                <p className="text-sm text-[#FBF7EE]/90">
                  {t(language, 'Email', 'ईमेल')}:{' '}
                  <a
                    href="mailto:maneshsharma934@gmail.com"
                    className="text-[#F6DF9B] hover:underline break-all"
                  >
                    maneshsharma934@gmail.com
                  </a>
                </p>
                <p className="text-sm text-[#FBF7EE]/90 font-mono-nums">
                  {t(language, 'WhatsApp', 'व्हाट्सएप')}: {websiteSettings.whatsapp}
                </p>
                <div className="pt-2 flex flex-wrap gap-2.5">
                  <a
                    href={`tel:${cleanPhone}`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#C59B38] text-[#2B070D] text-xs font-semibold hover:bg-[#d8af4b] transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>{t(language, 'Call Now', 'अभी कॉल करें')}</span>
                  </a>
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D] transition-colors"
                  >
                    <span>{t(language, 'WhatsApp', 'व्हाट्सएप')}</span>
                  </a>
                </div>
              </div>

              <div className="border border-[#C59B38]/25 bg-[#3B0A12]/70 p-4 flex flex-col items-center gap-2.5 text-center">
                <p className="text-[11px] uppercase tracking-widest text-[#E8D5A7]/85 font-semibold">
                  {t(language, 'Total Visits', 'कुल दर्शन')}
                </p>
                <LedFootfallCounter targetCount={totalVisitors} compact />
              </div>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#E8D5A7]/70">
            <p>
              © {new Date().getFullYear()} {displayTempleName} · {displayLocation}
            </p>
            <p>{t(language, 'Jai Shri Ram · Har Har Mahadev', 'जय श्री राम · हर हर महादेव')}</p>
          </div>
          <div className="pt-4 mt-4 border-t border-[#C59B38]/15 flex justify-end pr-16 xl:pr-0">
            <p className="text-xs italic tracking-wide text-[#C59B38]/90 font-medium text-right">
              Developed by Mr. Monesh Sharma
            </p>
          </div>
        </div>
      </footer>

      {/* Permanent Floating Green WhatsApp Icon — Bottom Right on Every Page */}
      <a
        href={waUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t(language, 'Chat on WhatsApp with Shri Prem Mandir', 'श्री प्रेम मंदिर व्हाट्सएप संपर्क')}
        title={t(language, 'WhatsApp Shri Prem Mandir (+91 9935418739)', 'व्हाट्सएप श्री प्रेम मंदिर (+91 9935418739)')}
        className="fixed bottom-5 right-5 z-50 w-12 h-12 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-white shadow-lg flex items-center justify-center transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366]"
      >
        <svg viewBox="0 0 32 32" className="w-6 h-6 fill-current" aria-hidden="true">
          <path d="M16.01 3.2C8.94 3.2 3.2 8.94 3.2 16.01c0 2.26.59 4.46 1.71 6.4L3.1 28.9l6.65-1.74a12.75 12.75 0 0 0 6.26 1.64h.01c7.07 0 12.81-5.74 12.81-12.81 0-3.42-1.33-6.64-3.75-9.06A12.73 12.73 0 0 0 16.01 3.2Zm7.45 18.08c-.31.88-1.82 1.68-2.51 1.79-.64.1-1.45.14-2.34-.15-.54-.17-1.24-.4-2.13-.79-3.75-1.62-6.2-5.41-6.39-5.66-.19-.25-1.53-2.04-1.53-3.89 0-1.85.97-2.76 1.31-3.13.34-.37.75-.47 1-.47h.72c.23 0 .54-.09.85.65.31.75 1.07 2.61 1.16 2.8.09.19.16.41.03.66-.13.25-.19.41-.38.63-.19.22-.4.49-.57.66-.19.19-.39.4-.17.78.22.38.98 1.61 2.1 2.61 1.44 1.28 2.66 1.68 3.04 1.87.38.19.6.16.82-.1.22-.25.95-1.1 1.2-1.48.25-.38.5-.31.85-.19.35.13 2.21 1.04 2.59 1.23.38.19.63.28.72.44.09.16.09.92-.22 1.8Z" />
        </svg>
      </a>

      {/* Global Manish Sharma UPI Donation Barcode Modal */}
      <UpiDonationModal />
    </div>
  );
}
