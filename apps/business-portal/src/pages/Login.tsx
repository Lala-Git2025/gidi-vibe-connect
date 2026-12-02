import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useBusinessAuth } from '../contexts/BusinessAuthContext';
import { supabase } from '../lib/supabase';
import { isEmailNotConfirmed, resendConfirmation } from '../lib/confirmEmail';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/ui/card';

export default function Login() {
  const navigate = useNavigate();
  const { signIn, user } = useBusinessAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  // The last sign-in was refused because the email is not confirmed yet.
  const [unconfirmed, setUnconfirmed] = useState(false);

  // Navigate once user is set in context
  useEffect(() => {
    if (user) {
      navigate('/dashboard', { replace: true });
    }
  }, [user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setUnconfirmed(false);
    setLoading(true);

    const { error } = await signIn(email, password);

    if (error) {
      if (isEmailNotConfirmed(error)) {
        setUnconfirmed(true);
        setError('Confirm your email first: open the link we sent when you signed up.');
      } else {
        setError(error.message);
      }
      setLoading(false);
    }
    // navigation handled by useEffect above
  };

  const handleResend = async () => {
    setError('');
    setNotice('');
    setLoading(true);
    const { error } = await resendConfirmation(email);
    setLoading(false);
    if (error) setError(error.message);
    else {
      setUnconfirmed(false);
      setNotice(`We sent a new confirmation link to ${email.trim()}.`);
    }
  };

  // The reset link opens the landing site's reset page, which sets the new
  // password; the URL must be in Auth → URL Configuration → Redirect URLs.
  const handleForgotPassword = async () => {
    setError('');
    setNotice('');
    if (!email.trim()) {
      setError('Enter your email above, then choose "Forgot password?" again.');
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: 'https://www.gidiconnect.com/reset-password',
    });
    setLoading(false);
    if (error) setError(error.message);
    else setNotice('If an account exists for that email, a reset link is on its way.');
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary/10 to-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-3xl font-bold text-center">Business Portal</CardTitle>
          <CardDescription className="text-center">
            Sign in to manage your venues and business
          </CardDescription>
        </CardHeader>
        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-4">
            {error && (
              <div className="p-3 text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md">
                {error}
                {unconfirmed && (
                  <>
                    {' '}
                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={loading}
                      className="font-medium underline"
                    >
                      Send the link again
                    </button>
                  </>
                )}
              </div>
            )}
            {notice && (
              <div className="p-3 text-sm bg-primary/10 border border-primary/20 rounded-md" role="status">
                {notice}
              </div>
            )}
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium">
                Email
              </label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="text-sm font-medium">
                  Password
                </label>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={loading}
                  className="text-sm text-primary hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
              />
            </div>
          </CardContent>
          <CardFooter className="flex flex-col space-y-4">
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign In'}
            </Button>
            <div className="text-sm text-center text-muted-foreground">
              Don't have an account?{' '}
              <Link to="/signup" className="text-primary hover:underline font-medium">
                Sign up
              </Link>
            </div>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
