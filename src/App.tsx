/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { TempleProvider } from './context/TempleContext';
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

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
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
              <Route path="/admin" element={<AdminDashboardPage />} />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </Layout>
        </BrowserRouter>
      </TempleProvider>
    </ErrorBoundary>
  );
}
