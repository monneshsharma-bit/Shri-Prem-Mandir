import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { AdminLoginBox } from '../components/AdminLoginBox';
import { useTemple } from '../context/TempleContext';
import { t } from '../data/translations';

export function LoginPage() {
  const { language, authReady, isAdmin } = useTemple();
  const navigate = useNavigate();
  const location = useLocation();

  const stateFrom = (location.state as { from?: string } | null)?.from;
  const redirectTarget =
    stateFrom && typeof stateFrom === 'string' && stateFrom !== '/login' ? stateFrom : '/admin';

  useEffect(() => {
    if (authReady && isAdmin) {
      navigate(redirectTarget, { replace: true });
    }
  }, [authReady, isAdmin, navigate, redirectTarget]);

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-12 space-y-6">
      <div className="flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4A0E17] hover:text-[#E66C14]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{t(language, 'Back to Temple Home', 'मंदिर मुख्य पृष्ठ पर लौटें')}</span>
        </Link>
        <span className="text-[11px] uppercase tracking-widest text-[#8C2D19] font-semibold">
          {t(language, 'Authorized Admin Only', 'केवल अधिकृत एडमिन')}
        </span>
      </div>

      <AdminLoginBox onSuccess={() => navigate(redirectTarget, { replace: true })} />
    </div>
  );
}
