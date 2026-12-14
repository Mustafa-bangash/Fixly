import EmergencyAvailabilitySettings from './components/common/EmergencyAvailabilitySettings.jsx';
import CaseNotificationsPage from './pages/complaints/CaseNotificationsPage.jsx';
import CasesDashboardPage from './pages/complaints/CasesDashboardPage.jsx';
import CaseDetailsPage from './pages/complaints/CaseDetailsPage.jsx';
import ComplaintSubmissionPage from './pages/complaints/ComplaintSubmissionPage.jsx';
import WarrantyRepairTrackingPage from './pages/bookings/WarrantyRepairTrackingPage.jsx';
import WarrantiesPage from './pages/bookings/WarrantiesPage.jsx';
import { useEffect } from 'react';
import {
  Navigate,
  createBrowserRouter,
  RouterProvider,
} from 'react-router-dom';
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
import BookingsPage from './pages/bookings/BookingsPage.jsx';
import CustomerDashboardPage from './pages/customer/CustomerDashboardPage.jsx';
import CustomerRequestsPage from './pages/customer/CustomerRequestsPage.jsx';
import MessagesPage from './pages/customer/CustomerMessagesPage.jsx';
import CustomerHistoryPage from './pages/customer/CustomerHistoryPage.jsx';
import EmergencyPage from './pages/customer/EmergencyPage.jsx';
import CustomerProfilePage from './pages/customer/CustomerProfilePage.jsx';

import { ROUTES } from './utils/routes.js';
import ProviderOnlyRoute from './components/common/ProviderOnlyRoute.jsx';
import ProviderOnboardingPage from './pages/provider/ProviderOnboardingPage.jsx';
import ProviderDashboardPage from './pages/provider/ProviderDashboardPage.jsx';
import ProviderPerformancePage from './pages/provider/ProviderPerformancePage.jsx';
import ProviderRequestsPage from './pages/provider/ProviderRequestsPage.jsx';
import ProviderJobDetailPage from './pages/provider/ProviderJobDetailPage.jsx';
import ProviderBidsPage from './pages/provider/ProviderBidsPage.jsx';
import ProviderEarningsPage from './pages/provider/ProviderEarningsPage.jsx';
import ProviderReviewsPage from './pages/provider/ProviderReviewsPage.jsx';
import { useDispatch } from 'react-redux';
import { restoreSession } from './store/authSlice.js';
import CustomerOnlyRoute from './components/common/CustomerOnlyRoute.jsx';
import CreateRepairRequestPage from './pages/repair-requests/CreateRepairRequestPage.jsx';

const router = createBrowserRouter([
  {
    element: <PublicLayout />,
    children: [
      // Public Pages
      { path: ROUTES.home, element: <LandingPage /> },
      { path: ROUTES.how, element: <HowItWorksPage /> },
      { path: ROUTES.terms, element: <TermsAndConditionsPage /> },
      { path: "/info/terms-and-conditions", element: <TermsAndConditionsPage /> },
      { path: ROUTES.privacy, element: <PrivacyPolicyPage /> },
      { path: "/info/privacy-policy", element: <PrivacyPolicyPage /> },

      // Emergency guidance remains publicly accessible.
      { path: ROUTES.emergency, element: <EmergencyPage /> },

      // Customer Authentication Routes
      {
        path: ROUTES.signup,
        element: <SignUpPage key="customer" role="customer" />,
      },
      {
        path: ROUTES.login,
        element: <SignInPage key="customer" role="customer" />,
      },

      // Provider Authentication Routes
      {
        path: ROUTES.providerSignup,
        element: <SignUpPage key="provider" role="provider" />,
      },
      {
        path: ROUTES.providerLogin,
        element: <SignInPage key="provider" role="provider" />,
      },
      {
        path: ROUTES.providerRegistrationRecovery,
        element: <RecoverProviderRegistrationPage />,
      },

      // Shared Verification & Password Reset
      { path: ROUTES.verifyEmail, element: <VerifyEmailPage /> },
      { path: ROUTES.forgotPassword, element: <ForgotPasswordPage /> },
      { path: ROUTES.resetPassword, element: <ResetPasswordPage /> },

      // Customer Portal
      {
        element: <CustomerOnlyRoute />,
        children: [
          { path: ROUTES.customerNotifications, element: <CaseNotificationsPage /> },
          { path: ROUTES.customerCases, element: <CasesDashboardPage /> },
          { path: ROUTES.customerCaseDetail, element: <CaseDetailsPage /> },
          { path: ROUTES.customerComplaintSubmission, element: <ComplaintSubmissionPage /> },
          { path: ROUTES.customerWarrantyTracking, element: <WarrantyRepairTrackingPage /> },
          { path: ROUTES.customerWarranties, element: <WarrantiesPage /> },
          { path: ROUTES.dashboard, element: <CustomerDashboardPage /> },
          { path: ROUTES.customerBookings, element: <BookingsPage role="customer" /> },
          {
            path: ROUTES.customerBookingDetail,
            children: [
              { index: true, element: <BookingsPage role="customer" /> },
              { path: 'tracking', element: <BookingsPage role="customer" tracking /> },
            ],
          },
          { path: ROUTES.requests, element: <CustomerRequestsPage /> },
          { path: ROUTES.messages, element: <MessagesPage /> },
          { path: ROUTES.history, element: <CustomerHistoryPage /> },
          { path: ROUTES.profile, element: <CustomerProfilePage /> },
          {
            path: ROUTES.createRepairRequest,
            element: <CreateRepairRequestPage />,
          },
        ],
      },

      // Provider Portal
      {
        element: <ProviderOnlyRoute />,
        children: [
          { path: ROUTES.providerNotifications, element: <CaseNotificationsPage role="provider" /> },
          { path: ROUTES.providerCases, element: <CasesDashboardPage role="provider" /> },
          { path: ROUTES.providerCaseDetail, element: <CaseDetailsPage role="provider" /> },
          { path: ROUTES.providerComplaintSubmission, element: <ComplaintSubmissionPage /> },
          { path: ROUTES.providerOnboarding, element: <><EmergencyAvailabilitySettings /><ProviderOnboardingPage /></> },
          { path: ROUTES.providerDashboard, element: <ProviderDashboardPage /> },
          { path: ROUTES.providerPerformance, element: <ProviderPerformancePage /> },
          { path: ROUTES.providerRequests, element: <ProviderRequestsPage /> },
          { path: ROUTES.providerJobDetail, element: <ProviderJobDetailPage /> },
          { path: ROUTES.providerBookings, element: <BookingsPage role="provider" /> },
          {
            path: ROUTES.providerBookingDetail,
            children: [
              { index: true, element: <BookingsPage role="provider" /> },
              { path: 'tracking', element: <BookingsPage role="provider" tracking /> },
            ],
          },
          { path: ROUTES.providerBids, element: <ProviderBidsPage /> },
          { path: ROUTES.providerBidDetail, element: <ProviderBidsPage /> },
          { path: ROUTES.providerMessages, element: <MessagesPage role="PROVIDER" /> },
          { path: ROUTES.providerEarnings, element: <ProviderEarningsPage /> },
          { path: ROUTES.providerWarrantyTracking, element: <WarrantyRepairTrackingPage role="provider" /> },
          { path: ROUTES.providerWarrantyClaims, element: <WarrantiesPage role="provider" /> },
          { path: ROUTES.providerReviews, element: <ProviderReviewsPage /> },
        ],
      },
    ],
  },

  // Fallback — remains outside PublicLayout
  {
    path: "*",
    element: <Navigate to={ROUTES.home} replace />,
  },
]);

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
    <RouterProvider router={router} />
  );
}
