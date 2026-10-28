import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { getCurrentUser, logoutUser } from '../api/authApi.js';

const getStoredUser = () => {
  try {
    const item = localStorage.getItem('fixly_user');
    return item ? JSON.parse(item) : null;
  } catch {
    return null;
  }
};

const storedUser = getStoredUser();

// Only a confirmed expired session or deleted account clears cached identity.
export const restoreSession = createAsyncThunk('auth/restoreSession', async (_, { rejectWithValue }) => {
  try {
    const result = await getCurrentUser();
    if (!result.user?.id || !result.user?.role) throw new Error('Invalid session response');
    return result.user;
  } catch (error) {
    return rejectWithValue({ confirmedLogout: [401, 404].includes(error.response?.status) });
  }
});

export const logoutSession = createAsyncThunk('auth/logoutSession', async (_, { rejectWithValue }) => {
  try {
    await logoutUser();
  } catch {
    return rejectWithValue('Unable to log out. Please check your connection and try again.');
  }
}, { condition: (_, { getState }) => !getState().auth.loggingOut });

function persistUser(user) {
  try {
    if (user) localStorage.setItem('fixly_user', JSON.stringify(user));
    else localStorage.removeItem('fixly_user');
  } catch {
    // Storage may be unavailable; the cookie remains the session authority.
  }
}

const initialState = {
  user: storedUser,
  isAuthenticated: false,
  authInitialized: false,
  sessionError: '',
  logoutError: '',
  loggingOut: false,
  restoreRequestId: null,
  pendingEmail: '',
  pendingRole: 'customer',
};


const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setUser(state, action) {
      state.user = action.payload;
      state.isAuthenticated = !!action.payload;
      state.authInitialized = true;
      state.sessionError = '';
      state.logoutError = '';
      state.restoreRequestId = null;
      persistUser(action.payload);
    },
    syncProfileUser(state, action) {
      const profile = action.payload;
      // A late profile response must never restore a logged-out/replaced session.
      if (!state.isAuthenticated || state.user?.id !== profile.id) return;
      for (const field of ['fullName', 'phone', 'email', 'profilePhotoUrl', 'isVerified', 'createdAt', 'updatedAt']) {
        if (Object.hasOwn(profile, field)) state.user[field] = profile[field];
      }
      persistUser(state.user);
    },
    clearUser(state) {
      state.user = null;
      state.isAuthenticated = false;
      state.authInitialized = true;
      state.sessionError = '';
      state.logoutError = '';
      state.restoreRequestId = null;
      persistUser(null);
    },
    setPendingAuth(state, action) {
      state.pendingEmail = action.payload.email;
      state.pendingRole = action.payload.role || 'customer';
    },
    setPendingEmail(state, action) {
      state.pendingEmail = action.payload;
    },
    setPendingRole(state, action) {
      state.pendingRole = action.payload || 'customer';
    },
    clearPendingAuth(state) {
      state.pendingEmail = '';
      state.pendingRole = 'customer';
    },
    setAuthInitialized(state, action) {
      state.authInitialized = action.payload;
    },

  },
  extraReducers: (builder) => {
    builder
      .addCase(restoreSession.pending, (state, action) => {
        state.restoreRequestId = action.meta.requestId;
        state.authInitialized = false;
        state.sessionError = '';
      })
      .addCase(restoreSession.fulfilled, (state, action) => {
        if (state.restoreRequestId !== action.meta.requestId) return;
        state.restoreRequestId = null;
        state.user = action.payload;
        state.isAuthenticated = true;
        state.authInitialized = true;
        persistUser(action.payload);
      })
      .addCase(restoreSession.rejected, (state, action) => {
        if (state.restoreRequestId !== action.meta.requestId) return;
        state.restoreRequestId = null;
        state.authInitialized = true;
        if (action.payload?.confirmedLogout) {
          state.user = null;
          state.isAuthenticated = false;
          persistUser(null);
        } else {
          state.sessionError = 'Unable to check your account. Please check your connection and try again.';
        }
      })
      .addCase(logoutSession.pending, (state) => {
        state.loggingOut = true;
        state.logoutError = '';
      })
      .addCase(logoutSession.fulfilled, (state) => {
        state.loggingOut = false;
        state.logoutError = '';
        state.user = null;
        state.isAuthenticated = false;
        state.authInitialized = true;
        state.sessionError = '';
        state.restoreRequestId = null;
        persistUser(null);
      })
      .addCase(logoutSession.rejected, (state, action) => {
        state.loggingOut = false;
        state.logoutError = action.payload || 'Unable to log out. Please try again.';
      });
  },
});

export const {
  syncProfileUser,
  setUser,
  clearUser,
  setPendingAuth,
  setPendingEmail,
  setPendingRole,
  clearPendingAuth,
  setAuthInitialized,
} = authSlice.actions;

export const selectCurrentUser = (state) => state.auth.user;
export const selectIsAuthenticated = (state) => state.auth.isAuthenticated;
export const selectPendingEmail = (state) => state.auth.pendingEmail;
export const selectPendingRole = (state) => state.auth.pendingRole;
export const selectAuthInitialized = (state) => state.auth.authInitialized;


export default authSlice.reducer;

export const selectSessionError = (state) => state.auth.sessionError;
export const selectLogoutError = (state) => state.auth.logoutError;
