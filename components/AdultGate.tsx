'use client';

import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ShieldAlert, ArrowLeft } from 'lucide-react';

interface AdultGateProps {
  onBack: () => void;
}

export default function AdultGate({ onBack }: AdultGateProps) {
  const { googleLogin } = useAuth();
  const [signingIn, setSigningIn] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setSigningIn(true);
    setErrMsg(null);
    const res = await googleLogin();
    if (!res.success && res.message) {
      setErrMsg(res.message);
    }
    setSigningIn(false);
  };

  return (
    <div className="min-h-screen bg-[#070709] text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-[#111115] border border-white/10 p-8 shadow-2xl text-center flex flex-col items-center gap-4">
        <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <div className="space-y-1.5">
          <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wider uppercase bg-red-500/20 text-red-300 border border-red-500/30">
            18+ Restricted Content
          </span>
          <h1 className="text-xl font-bold text-white pt-1">Sign in with Google to view</h1>
          <p className="text-sm text-neutral-400 leading-relaxed">
            This title is marked 18+. Please sign in with your Google (Gmail) account to continue.
          </p>
        </div>

        {errMsg && (
          <p className="text-xs text-red-400 bg-red-950/50 border border-red-500/30 rounded-lg px-3 py-2 w-full">
            {errMsg}
          </p>
        )}

        <div className="flex flex-col gap-2.5 w-full pt-2">
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={signingIn}
            className="w-full py-3 px-4 rounded-xl bg-white text-black font-semibold text-sm hover:bg-neutral-200 transition-colors disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2.5"
          >
            <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
          </button>

          <button
            type="button"
            onClick={onBack}
            className="w-full py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-300 text-sm font-medium transition-colors cursor-pointer flex items-center justify-center gap-2"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Go Back</span>
          </button>
        </div>
      </div>
    </div>
  );
}

