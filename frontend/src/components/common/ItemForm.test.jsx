// @vitest-environment jsdom
// A form in a dialog, saving at once (LocalStorage mode) or waiting for the server (API mode).
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { failed, whenSaved } from '../../data/writes'
import { billFields } from '../../utils/fields'
import ItemForm from './ItemForm'
import Modal from './Modal'

const BILL = { title: 'House rent', category: 'Rent', amount: 15000, dueDate: '2026-12-05', recurring: true }

// As the module pages use it: the dialog closes once the values are saved.
function Dialog({ action, onClosed }) {
  const [open, setOpen] = useState(true)
  const close = () => {
    setOpen(false)
    onClosed?.()
  }
  return (
    <Modal isOpen={open} title="Edit bill" onClose={close}>
      <ItemForm fields={billFields} initialValues={BILL} onSubmit={(values) => whenSaved(action(values), close)} onCancel={close} />
    </Modal>
  )
}

function open(action) {
  const onClosed = vi.fn()
  const user = userEvent.setup()
  render(<Dialog action={action} onClosed={onClosed} />)
  return { user, onClosed }
}

// A save that finishes when the test says so.
function slowSave() {
  let finish
  const action = vi.fn(() => new Promise((resolve) => (finish = resolve)))
  return { action, finish: (outcome) => act(async () => finish(outcome)) }
}

const saveButton = () => screen.getByRole('button', { name: /^(Save|Saving…)$/ })
const dialog = () => screen.queryByRole('dialog', { name: 'Edit bill' })
const title = () => screen.getByLabelText(/bill name/i)

describe('saving at once', () => {
  it('closes immediately, with no saving state', async () => {
    const action = vi.fn()
    const { user, onClosed } = open(action)
    await user.click(saveButton())
    expect(action).toHaveBeenCalledWith(BILL)
    expect(onClosed).toHaveBeenCalledOnce()
    expect(dialog()).not.toBeInTheDocument()
  })

  it('has no extra attributes on its buttons', () => {
    open(vi.fn())
    for (const name of ['Save', 'Cancel', 'Close']) {
      expect(screen.getByRole('button', { name })).not.toHaveAttribute('aria-disabled')
    }
  })
})

describe('waiting for the server', () => {
  it('takes no second submit, edit or close until the save settles', async () => {
    const { action, finish } = slowSave()
    const { user, onClosed } = open(action)
    await user.click(saveButton())

    expect(saveButton()).toHaveTextContent('Saving…')
    expect(saveButton()).toHaveFocus()
    await user.click(saveButton())
    await user.type(title(), ' changed{Enter}')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.keyboard('{Escape}')

    expect(action).toHaveBeenCalledOnce()
    expect(title()).toHaveValue('House rent')
    expect(dialog()).toBeInTheDocument()
    expect(onClosed).not.toHaveBeenCalled()

    await finish({ status: 'saved' })
    expect(dialog()).not.toBeInTheDocument()
    expect(onClosed).toHaveBeenCalledOnce()
  })

  it('stays open with the typed values, and says why it was not saved', async () => {
    const { action, finish } = slowSave()
    const { user } = open(action)
    await user.type(title(), ' June')
    await user.click(saveButton())
    await finish(failed('Not saved. Try again.'))

    expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Try again.')
    expect(title()).toHaveValue('House rent June')
    expect(saveButton()).toHaveTextContent('Save')
    await user.keyboard('{Escape}') // closing works again, and still protects what was typed
    expect(screen.getByRole('alertdialog', { name: 'Discard unsaved changes?' })).toBeInTheDocument()
  })

  it('marks the fields the server named and moves to the first', async () => {
    const { action, finish } = slowSave()
    const { user } = open(action)
    await user.click(saveButton())
    await finish(failed('Not saved.', { amount: 'Amount is too large', title: 'Bill name is not allowed', body: 'x' }))

    expect(title()).toHaveAttribute('aria-invalid', 'true')
    expect(title()).toHaveAccessibleDescription('Bill name is not allowed')
    expect(title()).toHaveFocus()
    expect(screen.getByLabelText(/amount/i)).toHaveAccessibleDescription('Amount is too large')
    expect(screen.queryByText('x')).not.toBeInTheDocument()
  })

  it('can be sent again after a failure, and clears the old message', async () => {
    const { action, finish } = slowSave()
    const { user } = open(action)
    await user.click(saveButton())
    await finish(failed('Not saved. Try again.'))
    await user.click(saveButton())

    expect(action).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Not saved. Try again.')).not.toBeInTheDocument()
    await finish({ status: 'saved' })
    expect(dialog()).not.toBeInTheDocument()
  })

  it('stops waiting quietly when the save was ignored', async () => {
    const { action, finish } = slowSave()
    const { user } = open(action)
    await user.click(saveButton())
    await finish({ status: 'ignored' })
    expect(saveButton()).toHaveTextContent('Save')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(dialog()).toBeInTheDocument()
  })
})
