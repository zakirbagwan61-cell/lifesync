import { NavLink } from 'react-router-dom'
import {
  LayoutDashboard,
  Receipt,
  FileText,
  Repeat,
  CheckSquare,
  Bell,
  CalendarDays,
  History,
  Sparkles,
  RotateCcw,
  LogOut,
  Pencil,
} from 'lucide-react'
import { useState } from 'react'
import EditNameModal from './EditNameModal'
import { useApp } from '../../context/AppContext'
import { useConfirm } from '../../context/ConfirmContext'
import { useAuth } from '../../auth/AuthContext'
import { confirmSignOut } from '../auth/SessionStatus'

// The sidebar menu, grouped into sections. Add a line to a group to add a menu item.
const sections = [
  {
    label: 'Overview',
    links: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard }],
  },
  {
    label: 'Manage',
    links: [
      { to: '/bills', label: 'Bills & Payments', icon: Receipt },
      { to: '/documents', label: 'Documents', icon: FileText },
      { to: '/subscriptions', label: 'Subscriptions', icon: Repeat },
    ],
  },
  {
    label: 'Plan',
    links: [
      { to: '/tasks', label: 'Tasks & Appointments', icon: CheckSquare },
      { to: '/reminders', label: 'Reminders', icon: Bell },
      { to: '/calendar', label: 'Calendar', icon: CalendarDays },
    ],
  },
  {
    label: 'History',
    links: [{ to: '/activity', label: 'Activity History', icon: History }],
  },
]

// `isOpen` / `onClose` control the slide-in drawer on mobile.
export default function Sidebar({ isOpen, onClose }) {
  const { resetAllData } = useApp()
  const confirm = useConfirm()
  const auth = useAuth() // null in LocalStorage mode
  const [editingName, setEditingName] = useState(false)

  const handleReset = async () => {
    const ok = await confirm({
      title: 'Reset demo data',
      message:
        'This replaces ALL your bills, documents, subscriptions, tasks and appointments with the original sample data, and clears your activity history. Your own entries will be lost.',
      confirmLabel: 'Reset everything',
    })
    if (ok) {
      resetAllData()
      onClose()
    }
  }

  return (
    <>
      <aside className={`sidebar ${isOpen ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">
            <Sparkles size={20} />
          </span>
          <div>
            <span className="brand-name">LifeSync</span>
            <small>One place for everything that matters</small>
          </div>
        </div>

        <nav className="nav" aria-label="Main navigation">
          {sections.map((section) => (
            <div key={section.label} className="nav-section">
              <div className="nav-label">{section.label}</div>
              {section.links.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'} // "/" should only be active on the exact home page
                  className="nav-link"
                  onClick={onClose} // close the drawer after tapping a link on mobile
                >
                  <Icon size={18} />
                  {label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          {auth ? (
            <>
              <p className="sidebar-account">
                Signed in as <strong>{auth.user.name}</strong>
              </p>
              <button onClick={() => setEditingName(true)} disabled={auth.signingOut}>
                <Pencil size={18} />
                Edit name
              </button>
              <button onClick={() => confirmSignOut(confirm, auth.logout, onClose)} disabled={auth.signingOut}>
                <LogOut size={18} />
                {auth.signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </>
          ) : (
            <button onClick={handleReset}>
              <RotateCcw size={18} />
              Reset demo data
            </button>
          )}
        </div>
      </aside>
      {auth && <EditNameModal isOpen={editingName} onClose={() => setEditingName(false)} />}

      {/* Dark backdrop behind the drawer on mobile; tap it to close */}
      <div className={`overlay ${isOpen ? 'show' : ''}`} role="presentation" onClick={onClose} />
    </>
  )
}