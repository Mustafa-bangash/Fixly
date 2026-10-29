import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import {
  restoreSession,
  selectSessionError,
  selectAuthInitialized,
  selectCurrentUser,
  selectIsAuthenticated,
} from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';

export default function ProviderOnlyRoute() {
  const dispatch = useDispatch();
  const sessionError = useSelector(selectSessionError);
  const authInitialized = useSelector(selectAuthInitialized);
  const user = useSelector(selectCurrentUser);
  const isAuthenticated = useSelector(selectIsAuthenticated);
  const location = useLocation();

  if (!authInitialized) {
    return (
      <p className="py-12 text-center text-muted">
        Checking your account...
      </p>
    );
  }

  if (sessionError) {
    return (
      <div className="py-12 text-center text-muted" role="alert">
        <p>{sessionError}</p>
        <button
          type="button"
          className="mt-3 font-semibold text-brand hover:underline"
          onClick={() => dispatch(restoreSession())}
        >
          Try again
        </button>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <Navigate
        to={ROUTES.providerLogin}
        state={{ from: location }}
        replace
      />
    );
  }

  if (user.role !== 'PROVIDER') {
    return <Navigate to={ROUTES.home} replace />;
  }

  return <Outlet />;
}
