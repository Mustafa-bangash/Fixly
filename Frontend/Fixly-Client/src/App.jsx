import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import socket from './services/socket';
import PublicLayout from './layouts/PublicLayout.jsx';

// Public & Landing Pages
import LandingPage from './pages/LandingPage.jsx';
import HowItWorksPage from './pages/HowItWorksPage.jsx';
import TermsAndConditionsPage from './pages/TermsAndConditionsPage.jsx';
import PrivacyPolicyPage from './pages/PrivacyPolicyPage.jsx';

// Authentication Pages
import SignUpPage from './pages/auth/SignUpPage.jsx';
import VerifyEmailPage from './pages/auth/VerifyEmailPage.jsx';
import RecoverProviderRegistrationPage from './pages/auth/RecoverProviderRegistrationPage.jsx';
import SignInPage from './pages/auth/SignInPage.jsx';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage.jsx';
import ResetPasswordPage from './pages/auth/ResetPasswordPage.jsx';

// Customer Portal Pages
import CustomerDashboardPage from './pages/customer/CustomerDashboardPage.jsx';
import CustomerRequestsPage from './pages/customer/CustomerRequestsPage.jsx';
import CustomerMessagesPage from './pages/customer/CustomerMessagesPage.jsx';
import CustomerHistoryPage from './pages/customer/CustomerHistoryPage.jsx';
import EmergencyPage from './pages/customer/EmergencyPage.jsx';
import CustomerProfilePage from './pages/customer/CustomerProfilePage.jsx';

import { ROUTES } from './utils/routes.js';
import ProviderOnlyRoute from './components/common/ProviderOnlyRoute.jsx';
import ProviderOnboardingPage from './pages/provider/ProviderOnboardingPage.jsx';
import ProviderDashboardPage from './pages/provider/ProviderDashboardPage.jsx';
import ProviderRequestsPage from './pages/provider/ProviderRequestsPage.jsx';
import ProviderJobDetailPage from './pages/provider/ProviderJobDetailPage.jsx';
import ProviderEarningsPage from './pages/provider/ProviderEarningsPage.jsx';
import ProviderReviewsPage from './pages/provider/ProviderReviewsPage.jsx';
import { useDispatch } from 'react-redux';
import { restoreSession } from './store/authSlice.js';
import CustomerOnlyRoute from './components/common/CustomerOnlyRoute.jsx';
import CreateRepairRequestPage from './pages/repair-requests/CreateRepairRequestPage.jsx';

export default function App() {
  const dispatch = useDispatch();

  useEffect(() => {
    const restoration = dispatch(restoreSession());
    return () => restoration.abort();
  }, [dispatch]);

  useEffect(() => {
    const handleConnect = () => {
      console.log('Socket connected:', socket.id);
    };

    const handleDisconnect = () => {
      console.log('Socket disconnected');
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
    };
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<PublicLayout />}>
          {/* Public Pages */}
          <Route path={ROUTES.home} element={<LandingPage />} />
          <Route path={ROUTES.how} element={<HowItWorksPage />} />
          <Route path={ROUTES.terms} element={<TermsAndConditionsPage />} />
          <Route path="/info/terms-and-conditions" element={<TermsAndConditionsPage />} />
          <Route path={ROUTES.privacy} element={<PrivacyPolicyPage />} />
          <Route path="/info/privacy-policy" element={<PrivacyPolicyPage />} />

          {/* Emergency guidance remains publicly accessible. */}
          <Route path={ROUTES.emergency} element={<EmergencyPage />} />

          {/* Customer Authentication Routes */}
          <Route path={ROUTES.signup} element={<SignUpPage key="customer" role="customer" />} />
          <Route path={ROUTES.login} element={<SignInPage key="customer" role="customer" />} />

          {/* Provider Authentication Routes */}
          <Route path={ROUTES.providerSignup} element={<SignUpPage key="provider" role="provider" />} />
          <Route path={ROUTES.providerLogin} element={<SignInPage key="provider" role="provider" />} />

          <Route path={ROUTES.providerRegistrationRecovery} element={<RecoverProviderRegistrationPage />} />

          {/* Shared Verification & Password Reset */}
          <Route path={ROUTES.verifyEmail} element={<VerifyEmailPage />} />
          <Route path={ROUTES.forgotPassword} element={<ForgotPasswordPage />} />
          <Route path={ROUTES.resetPassword} element={<ResetPasswordPage />} />


          <Route element={<CustomerOnlyRoute />}>
            <Route path={ROUTES.dashboard} element={<CustomerDashboardPage />} />
            <Route path={ROUTES.requests} element={<CustomerRequestsPage />} />
            <Route path={ROUTES.messages} element={<CustomerMessagesPage />} />
            <Route path={ROUTES.history} element={<CustomerHistoryPage />} />
            <Route path={ROUTES.profile} element={<CustomerProfilePage />} />
            <Route
              path={ROUTES.createRepairRequest}
              element={<CreateRepairRequestPage />}
            />
          </Route>

          <Route element={<ProviderOnlyRoute />}>
            <Route path={ROUTES.providerOnboarding} element={<ProviderOnboardingPage />} />
            <Route path={ROUTES.providerDashboard} element={<ProviderDashboardPage />} />
            <Route path={ROUTES.providerRequests} element={<ProviderRequestsPage />} />
            <Route path={ROUTES.providerJobDetail} element={<ProviderJobDetailPage />} />
            <Route path={ROUTES.providerEarnings} element={<ProviderEarningsPage />} />
            <Route path={ROUTES.providerReviews} element={<ProviderReviewsPage />} />
          </Route>

          {/* Fallback */}
          <Route path="*" element={<Navigate to={ROUTES.home} replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}