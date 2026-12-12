import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Lock, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface LoginViewProps {
  onBackToLanding?: () => void;
  onOpenTrialSignup?: () => void;
}

export function LoginView({ onBackToLanding, onOpenTrialSignup }: LoginViewProps) {
  const { loginWithCredentials, verifyLoginCode, resendLoginCode, loginWithGoogle, authError, clearAuthError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [otpChallengeToken, setOtpChallengeToken] = useState<string | null>(null);
  const [otpEmailMasked, setOtpEmailMasked] = useState('');
  const [otpCode, setOtpCode] = useState('');

  const displayError = error || authError || '';

  const handleCredentialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    clearAuthError();
    setSubmitting(true);
    try {
      const result = await loginWithCredentials(email, password);
      if (result.requiresVerification && result.challengeToken) {
        setOtpChallengeToken(result.challengeToken);
        setOtpEmailMasked(result.emailMasked || email);
        setOtpCode('');
        setInfoMsg(`A 6-digit verification code was sent to ${result.emailMasked || email}.`);
      }
    } catch (err: any) {
      setError(err.message || 'Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpChallengeToken) return;
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      await verifyLoginCode(otpChallengeToken, otpCode);
    } catch (err: any) {
      setError(err.message || 'Invalid verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpChallengeToken) return;
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      const next = await resendLoginCode(otpChallengeToken);
      if (next.challengeToken) setOtpChallengeToken(next.challengeToken);
      setInfoMsg(`A fresh 6-digit verification code was sent to ${next.emailMasked || otpEmailMasked}.`);
    } catch (err: any) {
      setError(err.message || 'Failed to resend code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    clearAuthError();
    setSubmitting(true);
    try {
      await loginWithGoogle();
    } catch (err: any) {
      setError(err.message || 'Google Sign-In failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-stretch">
      {/* Left Architectural Visual Panel */}
      <div className="hidden lg:flex lg:w-1/2 relative bg-slate-900 overflow-hidden">
        <img
          src="/src/assets/images/digitace_login_banner_1794898537452.jpg"
          alt="Digitace Tech Solutions Corporate Atrium"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-85"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-slate-950/20 flex flex-col justify-between p-12 text-white">
          <div className="flex items-center gap-3.5">
            <div className="bg-white rounded-lg px-3 py-1.5 shadow-sm">
              <img
                src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
                alt="Digitace Tech Solutions"
                className="h-7 w-auto object-contain"
              />
            </div>
            <div>
              <p className="font-display font-bold text-base tracking-tight">Digitace CRM</p>
              <p className="text-xs text-slate-300">Digitace Tech Solutions Pvt. Ltd.</p>
            </div>
          </div>

          <div className="max-w-lg space-y-4">
            <h1 className="font-display text-3xl font-bold leading-tight text-balance">
              Enterprise Lead Capture, Automated Routing & Revenue Intelligence.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Unified pipeline control across Meta Ads, Google Ads, LinkedIn, IndiaMART, Justdial, and website enquiries—backed by role-based access and Gemini AI sales assistance.
            </p>
            <div className="pt-4 border-t border-white/15 flex items-center gap-6 text-xs text-slate-300">
              <span>Role-Based Access Control</span>
              <span aria-hidden="true">·</span>
              <span>PostgreSQL Persistence</span>
              <span aria-hidden="true">·</span>
              <span>Self-Hosted Ready</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Sign-In Form */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 sm:p-12 bg-white">
        <div className="w-full max-w-md space-y-8">
          <div className="space-y-2">
            {onBackToLanding && (
              <button
                type="button"
                onClick={onBackToLanding}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 mb-2 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Digitace CRM Product & Pricing</span>
              </button>
            )}
            <div className="lg:hidden flex items-center gap-3 mb-6">
              <img
                src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
                alt="Digitace Tech Solutions"
                className="h-8 w-auto object-contain"
              />
              <span className="font-display font-bold text-sm text-slate-500 border-l border-slate-200 pl-3">
                CRM
              </span>
            </div>
            <h2 className="font-display text-2xl font-bold text-slate-900">Sign in to your workspace</h2>
            <p className="text-sm text-slate-500">
              Access is restricted strictly to employee accounts created by a Super Admin.
            </p>
          </div>

          {displayError && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {displayError}
            </div>
          )}

          {infoMsg && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
              {infoMsg}
            </div>
          )}

          {otpChallengeToken ? (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                  <ShieldCheck className="w-4 h-4 text-[#FF4638]" />
                  <span>Confirm Login Verification Code</span>
                </div>
                <p className="text-xs text-slate-600">
                  Enter the 6-digit confirmation code sent to <strong className="font-mono">{otpEmailMasked}</strong> to
                  complete sign-in.
                </p>
              </div>

              <div>
                <label htmlFor="login-otp" className="block text-xs font-medium text-slate-700 mb-1.5">
                  6-Digit Verification Code
                </label>
                <input
                  id="login-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-3 text-center text-lg font-mono tracking-[0.35em] border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || otpCode.length < 6}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
              >
                <span>{submitting ? 'Verifying...' : 'Verify & Sign In'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setOtpChallengeToken(null);
                    setOtpCode('');
                    setError('');
                    setInfoMsg('');
                  }}
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  ← Use different account
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleResendOtp}
                  className="text-[#FF4638] hover:underline font-medium cursor-pointer"
                >
                  Resend verification code
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleGoogleSignIn}
                  className="w-full flex items-center justify-center gap-3 px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-50 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  Continue with Google Workspace
                </button>
                <p className="text-[11px] text-slate-400 text-center">
                  For corporate Google accounts pre-created by a Super Admin
                </p>
              </div>

              <div className="relative flex items-center">
                <div className="flex-grow border-t border-slate-200" />
                <span className="px-3 text-xs text-slate-400">or sign in with employee credentials</span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <form onSubmit={handleCredentialSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Corporate Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@digitacetechsolutions.com"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <span>{submitting ? 'Authenticating...' : 'Sign In to Digitace CRM'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </>
          )}

          {onOpenTrialSignup && (
            <div className="p-3.5 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-3">
              <div className="text-xs">
                <p className="font-semibold text-slate-900">New organization?</p>
                <p className="text-slate-500">Create your own isolated workspace with 30 days free.</p>
              </div>
              <button
                type="button"
                onClick={onOpenTrialSignup}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                Start Free Trial
              </button>
            </div>
          )}

          <div className="pt-2 flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" />
              Digitace Tech Solutions Pvt. Ltd.
            </span>
            <span>www.digitacetechsolutions.com</span>
          </div>
        </div>
      </div>
    </div>
  );
}
