// The look shared by the sign-in screens, and the form used by Login and Register.
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Info, Sparkles } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { describeAuthError } from '../../auth/validation'

// A centred card with the LifeSync name. `title` is also used for the browser tab.
export function AuthCard({ title, children }) {
  useEffect(() => {
    document.title = `${title} | LifeSync`
  }, [title])

  return (
    <main className="auth-screen">
      <div className="panel auth-card">
        <div className="auth-brand">
          <span className="brand-mark">
            <Sparkles size={20} />
          </span>
          <span className="brand-name">LifeSync</span>
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  )
}

// True once the backend says that it keeps data in memory only. If it cannot be asked, nothing is claimed.
function useTemporaryStorage(api) {
  const [temporary, setTemporary] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    api
      .get('/health', { signal: controller.signal })
      .then((health) => setTemporary(health?.storage === 'memory'))
      .catch(() => {}) // the forms work without this answer
    return () => controller.abort()
  }, [api])
  return temporary
}

// The Login and Register screens: the card plus the notices above the form.
export default function AuthLayout({ title, children }) {
  const { api, notice } = useAuth()
  const temporary = useTemporaryStorage(api)

  return (
    <AuthCard title={title}>
      {notice && (
        <div className={`alert-banner auth-banner ${notice.tone === 'info' ? 'auth-banner-info' : ''}`} role="status">
          {notice.tone === 'info' ? <Info size={18} aria-hidden="true" /> : <AlertTriangle size={18} aria-hidden="true" />}
          <p>{notice.text}</p>
        </div>
      )}
      {temporary && (
        <div className="alert-banner auth-banner" role="note">
          <AlertTriangle size={18} aria-hidden="true" />
          <p>
            <strong>This server uses temporary memory storage.</strong> Accounts are lost when it restarts. Do not
            use a password you use anywhere else.
          </p>
        </div>
      )}
      {children}
    </AuthCard>
  )
}

// fields: [{ name, label, type, autoComplete }]. `validate(values)` returns { name: message }.
// `onSubmit(values)` may reject with an ApiError, which is shown on the form.
export function AuthForm({ fields, validate, onSubmit, submitLabel, busyLabel, registering = false }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, ''])))
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const sending = useRef(false) // blocks a second submit before the screen updates
  const formRef = useRef(null)

  const showErrors = (found) => {
    setErrors(found)
    const first = fields.find((f) => found[f.name])
    if (first) formRef.current?.elements.namedItem(first.name)?.focus()
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (sending.current) return
    setFormError('')
    const found = validate(values)
    showErrors(found)
    if (Object.keys(found).length > 0) return

    sending.current = true
    setBusy(true)
    try {
      await onSubmit(values)
    } catch (error) {
      const problem = describeAuthError(error, { fieldNames: fields.map((f) => f.name), registering })
      setFormError(problem.message)
      showErrors(problem.fields)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const change = (name, value) => {
    setValues((prev) => ({ ...prev, [name]: value }))
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }))
  }

  return (
    // method="post": if the script ever failed, a password must not end up in the address
    <form className="form" method="post" ref={formRef} onSubmit={handleSubmit} noValidate>
      {formError && (
        <div className="auth-form-error" role="alert">
          {formError}
        </div>
      )}
      {fields.map((f) => (
        <div key={f.name} className={`form-field ${errors[f.name] ? 'has-error' : ''}`}>
          <label htmlFor={`auth-${f.name}`}>{f.label}</label>
          <input
            id={`auth-${f.name}`}
            name={f.name}
            type={f.type}
            autoComplete={f.autoComplete}
            value={values[f.name]}
            onChange={(e) => change(f.name, e.target.value)}
            aria-required="true"
            aria-invalid={errors[f.name] ? 'true' : undefined}
            aria-describedby={errors[f.name] ? `auth-${f.name}-error` : undefined}
          />
          {errors[f.name] && (
            <div className="form-error" id={`auth-${f.name}-error`} role="alert">
              {errors[f.name]}
            </div>
          )}
        </div>
      ))}
      <button type="submit" className="btn-primary auth-submit" disabled={busy}>
        {busy ? busyLabel : submitLabel}
      </button>
    </form>
  )
}
