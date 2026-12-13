/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { TempleProvider, useTemple } from './context/TempleContext';
import { HomePage } from './pages/HomePage';
import { AboutPage } from './pages/AboutPage';
import { DeitiesPage } from './pages/DeitiesPage';
import { OnlinePoojaPage } from './pages/OnlinePoojaPage';
import { OnlineAartiPage } from './pages/OnlineAartiPage';
import { LiveDarshanPage } from './pages/LiveDarshanPage';
import { PhotoGalleryPage } from './pages/PhotoGalleryPage';
import { VideoGalleryPage } from './pages/VideoGalleryPage';
import { OnlineDonationPage } from './pages/OnlineDonationPage';
import { FestivalsPage } from './pages/FestivalsPage';
import { ContactPage } from './pages/ContactPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { LoginPage } from './pages/LoginPage';
import { AccountSettingsPage } from './pages/AccountSettingsPage';
import { t } from './data/translations';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function RequireAdminAuth({ children }: { children: React.ReactNode }) {
  const { language, authReady, isAdmin } = useTemple();
  const location = useLocation();

  if (!authReady) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-20 text-center text-sm text-[#5C3A31]">
        {t(language, 'Verifying administrator session...', 'प्रशासक सत्र सत्यापित किया जा रहा है...')}
      </div>
    );
  }

  if (!isAdmin) {
    return <Navigate to="/login" state={{ from: `${location.pathname}${location.search}` }} replace />;
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <TempleProvider>
        <BrowserRouter>
          <ScrollToTop />
          <Layout>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/deities" element={<DeitiesPage />} />
              <Route path="/pooja" element={<OnlinePoojaPage />} />
              <Route path="/aarti" element={<OnlineAartiPage />} />
              <Route path="/live-darshan" element={<LiveDarshanPage />} />
              <Route path="/gallery" element={<PhotoGalleryPage />} />
              <Route path="/videos" element={<VideoGalleryPage />} />
              <Route path="/donate" element={<OnlineDonationPage />} />
              <Route path="/festivals" element={<FestivalsPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/account"
                element={
                  <RequireAdminAuth>
                    <AccountSettingsPage />
                  </RequireAdminAuth>
                }
              />
              <Route
                path="/admin"
                element={
                  <RequireAdminAuth>
                    <AdminDashboardPage />
                  </RequireAdminAuth>
                }
              />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </Layout>
        </BrowserRouter>
      </TempleProvider>
    </ErrorBoundary>
  );
}
