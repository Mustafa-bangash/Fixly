import { configureStore } from '@reduxjs/toolkit';
import uiReducer from './uiSlice.js';
import profileReducer from './profileSlice.js';
import authReducer from './authSlice.js';

// Main Redux store of Fixly Client
export const store = configureStore({
  reducer: {
    ui: uiReducer,
    auth: authReducer,
    profile: profileReducer,
  },
});
