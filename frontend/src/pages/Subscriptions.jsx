import { useEffect, useRef, useState } from 'react'
import { Plus, Pencil, Trash2, RefreshCw, Repeat, IndianRupee, CalendarClock, Layers } from 'lucide-react'
import { useApp } from '../context/AppContext'
import PageHeader from '../components/common/PageHeader'
import StatCard from '../components/common/StatCard'
import EmptyState from '../components/common/EmptyState'
import Modal from '../components/common/Modal'
import ItemForm from '../components/common/ItemForm'
import { formatCurrency, formatDate, daysUntil } from '../utils/helpers'

import { CYCLES, subscriptionFields } from '../utils/fields'
import { useConfirm } from '../context/ConfirmContext'
import useFocusItem from '../hooks/useFocusItem'
import useReadOnly from '../hooks/useReadOnly'
import useSubscriptionActions from '../hooks/useSubscriptionActions'
import useToday from '../hooks/useToday'
import { useAccountWrites } from '../context/AccountWrites'
import { NEW_SUBSCRIPTION_KEY, subscriptionKey } from '../data/subscriptionActions'
import { whenSaved } from '../data/writes'
import { renewingSoonCount } from '../utils/subscriptions'

// A subscription is "renewing soon" when it renews within this many days.
const SOON_DAYS = 7



// Cost converted to a per-month figure, so monthly and yearly plans can be added together.
// Example: a Yearly plan of ₹1200 counts as ₹100 per month.
const monthlyCost = (sub) => (sub.cycle === 'Yearly' ? sub.cost / 12 : sub.cost)

// Badge color + text for the renewal date.
function getRenewalInfo(sub) {
  const days = daysUntil(sub.nextRenewal)
  if (days < 0) return { tone: 'danger', text: `Renewal passed ${Math.abs(days)}d ago` }
  if (days === 0) return { tone: 'warning', text: 'Renews today' }
  if (days <= SOON_DAYS) return { tone: 'warning', text: `Renews in ${days}d` }
  return { tone: 'neutral', text: `Renews in ${days}d` }
}

export default function Subscriptions() {
  const { subscriptions, addSubscription, updateSubscription } = useApp()
  const confirm = useConfirm()
  const { lockProps } = useReadOnly('subscriptions')
  const { renew, toggleAutoRenew, remove, isSaving, savingProps, sayFailed } = useSubscriptionActions()
  const apiMode = useAccountWrites() !== null
  useToday() // re-renders at midnight, so the renewal badges and counts stay correct

  const [cycleFilter, setCycleFilter] = useState('All')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingSub, setEditingSub] = useState(null) // null = adding a new subscription

  // Opened from a link such as Search ("/subscriptions?focus=<id>"): clear the filter and highlight that row.
  useFocusItem(() => setCycleFilter('All'))

  // ----- Numbers for the stat cards -----
  const perMonthTotal = subscriptions.reduce((sum, s) => sum + monthlyCost(s), 0)
  const perYearTotal = perMonthTotal * 12
  // Renewals coming up in the next SOON_DAYS days (renewals that already passed are flagged in the table instead)
  const renewingSoon = renewingSoonCount(subscriptions, SOON_DAYS)

  // ----- The list to show: cycle filter, soonest renewal first -----
  const visible = subscriptions
    .filter((s) => cycleFilter === 'All' || s.cycle === cycleFilter)
    .sort((a, b) => a.nextRenewal.localeCompare(b.nextRenewal))

  // A form may still be waiting when the user leaves the page: a failure is then said in a message.
  const onPage = useRef(true)
  useEffect(() => {
    onPage.current = true
    return () => {
      onPage.current = false
    }
  }, [])

  // In API mode a deleted row disappears only after the dialog has closed, taking the focus with it.
  const deleted = useRef(null)
  useEffect(() => {
    if (!deleted.current || subscriptions.some((s) => s.id === deleted.current)) return
    deleted.current = null
    if (document.activeElement !== document.body) return
    const heading = document.querySelector('main h1')
    heading?.setAttribute('tabindex', '-1')
    heading?.focus()
  }, [subscriptions])

  const openAdd = () => {
    if (isSaving(NEW_SUBSCRIPTION_KEY)) return
    setEditingSub(null)
    setModalOpen(true)
  }
  const openEdit = (sub) => {
    if (isSaving(subscriptionKey(sub.id))) return
    setEditingSub(sub)
    setModalOpen(true)
  }
  const closeModal = () => setModalOpen(false)

  // The form stays open until the change is saved.
  const handleSubmit = (values) => {
    const result = editingSub ? updateSubscription(editingSub.id, values, editingSub) : addSubscription(values)
    return whenSaved(result, closeModal, (outcome) => {
      if (!onPage.current) sayFailed((editingSub ?? values).name)(outcome)
    })
  }

  const handleDelete = async (sub) => {
    if (isSaving(subscriptionKey(sub.id))) return
    const ok = await confirm({ title: 'Delete subscription', message: `Delete "${sub.name}"? This cannot be undone.` })
    if (!ok) return
    if (apiMode) deleted.current = sub.id
    remove(sub.id, sub.name)
  }

  return (
    <>
      <PageHeader
        title="Subscriptions"
        subtitle="Track renewals and total subscription spending."
        action={
          <button className="btn-primary" onClick={openAdd} {...lockProps} {...savingProps(NEW_SUBSCRIPTION_KEY)}>
            <Plus size={18} /> Add subscription
          </button>
        }
      />

      <div className="stat-grid">
        <StatCard label="Active subscriptions" value={subscriptions.length} icon={Layers} tone="primary" />
        <StatCard label="Total per month" value={Math.round(perMonthTotal)} format={formatCurrency} icon={IndianRupee} tone="primary" />
        <StatCard label="Total per year" value={Math.round(perYearTotal)} format={formatCurrency} icon={Repeat} tone="primary" />
        <StatCard label={`Renewing in ${SOON_DAYS} days`} value={renewingSoon} icon={CalendarClock} tone="warning" />
      </div>

      <div className="toolbar">
        <select className="filter-select" aria-label="Filter by billing cycle" value={cycleFilter} onChange={(e) => setCycleFilter(e.target.value)}>
          <option value="All">All billing cycles</option>
          {CYCLES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={Repeat}
          title="No subscriptions here"
          message="Add a subscription to track its renewal date and cost."
          action={
            <button className="btn-primary" onClick={openAdd} {...lockProps} {...savingProps(NEW_SUBSCRIPTION_KEY)}>
              <Plus size={18} /> Add subscription
            </button>
          }
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Service</th>
                <th>Cost</th>
                <th>Next renewal</th>
                <th>Auto-renew</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((sub) => {
                const renewal = getRenewalInfo(sub)
                return (
                  <tr key={sub.id} data-item-id={sub.id}>
                    <td><strong>{sub.name}</strong></td>
                    <td data-label="Cost">
                      {formatCurrency(sub.cost)}
                      <span className="muted"> / {sub.cycle === 'Yearly' ? 'year' : 'month'}</span>
                      {sub.cycle === 'Yearly' && (
                        <div className="muted">≈ {formatCurrency(Math.round(monthlyCost(sub)))} / month</div>
                      )}
                    </td>
                    <td data-label="Next renewal">
                      {formatDate(sub.nextRenewal)}
                      <div>
                        <span className={`badge tone-${renewal.tone}`}>{renewal.text}</span>
                      </div>
                    </td>
                    <td data-label="Auto-renew">
                      {/* Click the badge to switch auto-renew on or off */}
                      <button
                        className={`badge tone-${sub.autoRenew ? 'success' : 'neutral'}`}
                        title="Click to toggle auto-renew"
                        aria-label={`Auto-renew for ${sub.name}`}
                        aria-pressed={sub.autoRenew}
                        onClick={() => toggleAutoRenew(sub)}
                        {...lockProps}
                        {...savingProps(subscriptionKey(sub.id))}
                      >
                        {sub.autoRenew ? 'On' : 'Off'}
                      </button>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" title="Mark as renewed" aria-label={`Mark ${sub.name} as renewed`} onClick={() => renew(sub.id, sub.name)} {...lockProps} {...savingProps(subscriptionKey(sub.id))}>
                          <RefreshCw size={18} />
                        </button>
                        <button className="icon-btn" title="Edit" aria-label={`Edit ${sub.name}`} onClick={() => openEdit(sub)} {...lockProps} {...savingProps(subscriptionKey(sub.id))}>
                          <Pencil size={18} />
                        </button>
                        <button className="icon-btn" title="Delete" aria-label={`Delete ${sub.name}`} onClick={() => handleDelete(sub)} {...lockProps} {...savingProps(subscriptionKey(sub.id))}>
                          <Trash2 size={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* The same modal is used for adding and editing */}
      <Modal isOpen={modalOpen} title={editingSub ? 'Edit subscription' : 'Add subscription'} onClose={closeModal}>
        <ItemForm
          fields={subscriptionFields}
          initialValues={editingSub}
          onSubmit={handleSubmit}
          onCancel={closeModal}
          submitLabel={editingSub ? 'Save changes' : 'Add subscription'}
        />
      </Modal>
    </>
  )
}