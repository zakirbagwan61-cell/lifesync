import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { validateLogin } from '../auth/validation'
import AuthLayout, { AuthForm } from '../components/auth/AuthLayout'

const FIELDS = [
  { name: 'email', label: 'Email', type: 'email', autoComplete: 'username' },
  { name: 'password', label: 'Password', type: 'password', autoComplete: 'current-password' },
]

export default function Login() {
  const { login } = useAuth()
  const { state } = useLocation()

  return (
    <AuthLayout title="Sign in">
      <AuthForm fields={FIELDS} validate={validateLogin} onSubmit={login} submitLabel="Sign in" busyLabel="Signing in…" />
      <p className="auth-switch">
        New to LifeSync?{' '}
        <Link to="/register" state={state}>
          Create an account
        </Link>
      </p>
    </AuthLayout>
  )
}
