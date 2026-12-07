import { create } from 'zustand';

// Only keep the short-lived signup grant in memory, never in a URL or device storage.
export const useAppleSignupStore = create<{
  signupToken: string | null;
  setSignupToken: (token: string | null) => void;
}>((set) => ({ signupToken: null, setSignupToken: (signupToken) => set({ signupToken }) }));
