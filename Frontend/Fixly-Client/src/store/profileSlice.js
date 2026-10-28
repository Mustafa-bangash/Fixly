import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { getMyProfile, updateMyProfile, uploadMyProfilePhoto, removeMyProfilePhoto } from '../api/profileApi.js';
import { clearUser, logoutSession, syncProfileUser } from './authSlice.js';
import { validateProfilePhoto } from '../utils/profileValidation.js';

function profileRequest(name, operation, message = '') {
  return createAsyncThunk(`profile/${name}`, async (input, { dispatch, getState, signal, requestId, rejectWithValue }) => {
    const userId = getState().auth.user?.id;
    try {
      const result = await operation(input, signal);
      if (!result?.profile || result.profile.id !== userId || result.profile.role !== 'CUSTOMER') {
        throw new Error('Invalid profile response');
      }
      if (!signal.aborted && getState().profile.requestId === requestId) dispatch(syncProfileUser(result.profile));
      return { profile: result.profile, message };
    } catch (error) {
      if (signal.aborted) throw error;
      if ([401, 404].includes(error.response?.status) && getState().auth.user?.id === userId && getState().profile.requestId === requestId) dispatch(clearUser());
      return rejectWithValue(error.response?.data?.message || 'Unable to complete the profile request. Please try again.');
    }
  });
}

export const fetchProfile = profileRequest('fetch', (_, signal) => getMyProfile(signal));
export const saveProfile = profileRequest('save', (patch, signal) => updateMyProfile(patch, signal), 'Profile updated successfully.');
export const uploadProfilePhoto = profileRequest('uploadPhoto', (file, signal) => uploadMyProfilePhoto(file, signal), 'Profile photo updated successfully.');
export const removeProfilePhoto = profileRequest('removePhoto', (_, signal) => removeMyProfilePhoto(signal), 'Profile photo removed successfully.');

// Keep invalid files out of Redux actions as well as the HTTP request.
export const submitProfilePhoto = (file) => (dispatch) => {
  validateProfilePhoto(file);
  return dispatch(uploadProfilePhoto(file));
};

const initialState = { profile: null, loading: false, busy: false, error: '', success: '', requestId: null };
const profileSlice = createSlice({
  name: 'profile',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    for (const request of [fetchProfile, saveProfile, uploadProfilePhoto, removeProfilePhoto]) {
      builder.addCase(request.pending, (state, action) => {
        state.requestId = action.meta.requestId;
        state.loading = request === fetchProfile;
        state.busy = true;
        state.error = '';
        state.success = '';
        if (request === fetchProfile) state.profile = null;
      });
      builder.addCase(request.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.profile = action.payload.profile;
        state.success = action.payload.message;
        state.loading = false;
        state.busy = false;
        state.requestId = null;
      });
      builder.addCase(request.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.loading = false;
        state.busy = false;
        state.requestId = null;
        state.error = action.meta.aborted ? '' : action.payload || 'Unable to complete the profile request. Please try again.';
      });
    }
    builder.addCase(clearUser, () => initialState);
    builder.addCase(logoutSession.fulfilled, () => initialState);
  },
});
export default profileSlice.reducer;
