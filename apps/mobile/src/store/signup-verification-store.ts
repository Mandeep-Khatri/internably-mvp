import { create } from 'zustand';

type SignupAttempt = { email: string; id: string; ageConfirmed: true };

type SignupVerificationState = {
  attempt: SignupAttempt | null;
  setAttempt: (attempt: SignupAttempt) => void;
  clearAttempt: () => void;
};

// Keep the pending signup credential in memory, out of navigation URLs and disk storage.
export const useSignupVerificationStore = create<SignupVerificationState>((set) => ({
  attempt: null,
  setAttempt: (attempt) => set({ attempt }),
  clearAttempt: () => set({ attempt: null }),
}));
