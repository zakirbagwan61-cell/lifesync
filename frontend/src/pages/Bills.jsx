import { useEffect, useRef, useState } from 'react'
import { Plus, Pencil, Trash2, CheckCircle, Receipt, Clock, AlertTriangle, IndianRupee, RotateCcw } from 'lucide-react'
import { useApp } from '../context/AppContext'
import PageHeader from '../components/common/PageHeader'
import StatCard from '../components/common/StatCard'
import StatusBadge from '../components/common/StatusBadge'
import EmptyState from '../components/common/EmptyState'
import Modal from '../components/common/Modal'
import ItemForm from '../components/common/ItemForm'
import Tabs, { tabPanelProps } from '../components/common/Tabs'
import { formatCurrency, formatDate, daysUntil } from '../utils/helpers'

import { CATEGORIES, billFields } from '../utils/fields'
import { useConfirm } from '../context/ConfirmContext'
import useFocusItem from '../hooks/useFocusItem'
import useReadOnly from '../hooks/useReadOnly'
import useBillActions from '../hooks/useBillActions'
import { useAccountWrites } from '../context/AccountWrites'
import { NEW_BILL_KEY, billKey } from '../data/billActions'
import { whenSaved } from '../data/writes'

// Work out which badge a bill should show.
function getStatus(bill) {
  if (bill.status === 'paid') return 'paid'
  const days = daysUntil(bill.dueDate)
  if (days < 0) return 'overdue'
  if (days <= 3) return 'soon'
  return 'pending'
}

export default function Bills() {
  const { bills, addBill, updateBill } = useApp()
    const confirm = useConfirm()
  const { lockProps } = useReadOnly('bills')
  const { pay, reopen, remove, isSaving, savingProps, sayFailed } = useBillActions()
  const apiMode = useAccountWrites() !== null

  const [tab, setTab] = useState('upcoming') // 'upcoming' | 'history'
  const [category, setCategory] = useState('All')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingBill, setEditingBill] = useState(null) // null = adding a new bill

  // Opened from a link such as Search ("/bills?focus=<id>"): show the right tab and highlight that bill.
  useFocusItem((id) => {
    setTab(bills.find((b) => b.id === id)?.status === 'paid' ? 'history' : 'upcoming')
    setCategory('All')
  })

  // ----- Numbers for the stat cards -----
  const unpaid = bills.filter((b) => b.status !== 'paid')
  const overdueCount = unpaid.filter((b) => daysUntil(b.dueDate) < 0).length
  const paidCount = bills.length - unpaid.length
  const pendingTotal = unpaid.reduce((sum, b) => sum + b.amount, 0)

  // ----- The list to show: tab + category filter + sorting -----
  const visible = bills
    .filter((b) => (tab === 'history' ? b.status === 'paid' : b.status !== 'paid'))
    .filter((b) => category === 'All' || b.category === category)
    .sort((a, b) =>
      tab === 'history'
        ? b.paidAt.localeCompare(a.paidAt) // newest payment first
        : a.dueDate.localeCompare(b.dueDate) // soonest due first
    )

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
    if (!deleted.current || bills.some((b) => b.id === deleted.current)) return
    deleted.current = null
    if (document.activeElement !== document.body) return
    const heading = document.querySelector('main h1')
    heading?.setAttribute('tabindex', '-1')
    heading?.focus()
  }, [bills])

  const openAdd = () => {
    if (isSaving(NEW_BILL_KEY)) return
    setEditingBill(null)
    setModalOpen(true)
  }
  const openEdit = (bill) => {
    if (isSaving(billKey(bill.id))) return
    setEditingBill(bill)
    setModalOpen(true)
  }
  const closeModal = () => setModalOpen(false)

  // The form stays open until the change is saved.
  const handleSubmit = (values) => {
    const result = editingBill ? updateBill(editingBill.id, values, editingBill) : addBill(values)
    return whenSaved(result, closeModal, (outcome) => {
      if (!onPage.current) sayFailed(editingBill?.title ?? values.title)(outcome)
    })
  }

  // Reopening from payment history asks first, because the payment date is cleared.
  const handleReopen = async (bill) => {
    if (isSaving(billKey(bill.id))) return
    const ok = await confirm({
      title: 'Reopen bill',
      message: `Move "${bill.title}" back to Upcoming as unpaid? Its payment date will be cleared.${
        bill.recurring ? ' The next month\'s bill that was created automatically will be removed if you have not changed it.' : ''
      }`,
      confirmLabel: 'Reopen',
      variant: 'primary',
    })
    if (ok) reopen(bill.id, bill.title)
  }

  const handleDelete = async (bill) => {
    if (isSaving(billKey(bill.id))) return
    const ok = await confirm({
      title: 'Delete bill',
      message: `Delete "${bill.title}"? This cannot be undone.`,
    })
    if (!ok) return
    if (apiMode) deleted.current = bill.id
    remove(bill.id, bill.title)
  }

  return (
    <>
      <PageHeader
        title="Bills & Payments"
        subtitle="Track bills, due dates and payment history."
        action={
          <button className="btn-primary" onClick={openAdd} {...lockProps} {...savingProps(NEW_BILL_KEY)}>
            <Plus size={18} /> Add bill
          </button>
        }
      />

      <div className="stat-grid">
        <StatCard label="Pending bills" value={unpaid.length} icon={Clock} tone="warning" />
        <StatCard label="Overdue" value={overdueCount} icon={AlertTriangle} tone="danger" />
        <StatCard label="Paid bills" value={paidCount} icon={CheckCircle} tone="success" />
        <StatCard label="Amount pending" value={Number(pendingTotal) || 0} format={formatCurrency} icon={IndianRupee} tone="primary" />
      </div>

      {/* Tabs + category filter */}
      <div className="toolbar">
        <Tabs
          id="bills-tabs"
          label="Bills view"
          tabs={[{ key: 'upcoming', label: 'Upcoming' }, { key: 'history', label: 'Payment history' }]}
          value={tab}
          onChange={setTab}
        />

        <select className="filter-select" aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="All">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      <div {...tabPanelProps('bills-tabs', tab)}>
      {visible.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title={tab === 'history' ? 'No payments yet' : 'No bills here'}
          message={tab === 'history' ? 'Paid bills will appear here.' : 'Add a bill to start tracking it.'}
          action={
            tab === 'upcoming' && (
              <button className="btn-primary" onClick={openAdd} {...lockProps} {...savingProps(NEW_BILL_KEY)}>
                <Plus size={18} /> Add bill
              </button>
            )
          }
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Bill</th>
                <th>Category</th>
                <th>Amount</th>
                <th>{tab === 'history' ? 'Paid on' : 'Due date'}</th>
                <th>Status</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((bill) => (
                <tr key={bill.id} data-item-id={bill.id}>
                  <td>
                    <strong>{bill.title}</strong>
                    {bill.recurring && <div className="muted">Repeats monthly</div>}
                  </td>
                  <td data-label="Category">{bill.category}</td>
                  <td data-label="Amount">{formatCurrency(bill.amount)}</td>
                  <td data-label={tab === 'history' ? 'Paid on' : 'Due date'}>{formatDate(tab === 'history' ? bill.paidAt : bill.dueDate)}</td>
                  <td data-label="Status"><StatusBadge status={getStatus(bill)} /></td>
                  <td>
                    <div className="row-actions">
                      {bill.status !== 'paid' ? (
                        <button className="icon-btn" title="Mark as paid" aria-label={`Mark ${bill.title} as paid`} onClick={() => pay(bill.id, bill.title)} {...lockProps} {...savingProps(billKey(bill.id))}>
                          <CheckCircle size={18} />
                        </button>
                      ) : (
                        <button className="icon-btn" title="Reopen (mark as unpaid)" aria-label={`Reopen ${bill.title}`} onClick={() => handleReopen(bill)} {...lockProps} {...savingProps(billKey(bill.id))}>
                          <RotateCcw size={18} />
                        </button>
                      )}
                      <button className="icon-btn" title="Edit" aria-label={`Edit ${bill.title}`} onClick={() => openEdit(bill)} {...lockProps} {...savingProps(billKey(bill.id))}>
                        <Pencil size={18} />
                      </button>
                      <button className="icon-btn" title="Delete" aria-label={`Delete ${bill.title}`} onClick={() => handleDelete(bill)} {...lockProps} {...savingProps(billKey(bill.id))}>
                        <Trash2 size={18} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>

      {/* The same modal is used for adding and editing */}
      <Modal isOpen={modalOpen} title={editingBill ? 'Edit bill' : 'Add bill'} onClose={closeModal}>
        <ItemForm
          fields={billFields}
          initialValues={editingBill}
          onSubmit={handleSubmit}
          onCancel={closeModal}
          submitLabel={editingBill ? 'Save changes' : 'Add bill'}
        />
      </Modal>
    </>
  )
}