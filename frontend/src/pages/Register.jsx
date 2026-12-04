import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { validateRegister } from '../auth/validation'
import AuthLayout, { AuthForm } from '../components/auth/AuthLayout'

const FIELDS = [
  { name: 'name', label: 'Name', type: 'text', autoComplete: 'name' },
  { name: 'email', label: 'Email', type: 'email', autoComplete: 'username' },
  { name: 'password', label: 'Password', type: 'password', autoComplete: 'new-password' },
  // checked here only: register() does not send it
  { name: 'confirmPassword', label: 'Confirm password', type: 'password', autoComplete: 'new-password' },
]

export default function Register() {
  const { register } = useAuth()
  const { state } = useLocation()

  return (
    <AuthLayout title="Create an account">
      <AuthForm
        fields={FIELDS}
        validate={validateRegister}
        onSubmit={register}
        submitLabel="Create account"
        busyLabel="Creating account…"
        registering
      />
      <p className="auth-switch">
        Already have an account?{' '}
        <Link to="/login" state={state}>
          Sign in
        </Link>
      </p>
    </AuthLayout>
  )
}
