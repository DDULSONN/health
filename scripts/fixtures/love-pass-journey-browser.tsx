import { createRoot } from 'react-dom/client';
import DatingLovePassPage from '@/app/dating/love-pass/page';
import PaymentSuccessPage from '@/app/payments/success/page';
import Header from '@/components/Header';
import MobileBottomTabBar from '@/components/MobileBottomTabBar';

const root = document.getElementById('root');
if (root) createRoot(root).render(window.location.pathname === '/payments/success' ? <PaymentSuccessPage /> : (
  <>
    <Header />
    <div className="flex-1 pb-20 md:pb-0"><DatingLovePassPage /></div>
    <MobileBottomTabBar />
  </>
));
