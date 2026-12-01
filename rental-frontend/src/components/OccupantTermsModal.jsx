import { useEffect, useState } from 'react'
import { updateRental } from '../services/rentalService'
import { previewInvoiceCorrections, applyInvoiceCorrections } from '../services/paymentService'
import { getErrorMessage } from '../services/api'
import { getOccupants } from '../utils/occupants'
import { buildRentSchedule, displayDate, scheduleToForm, validateRentHistory } from '../utils/rentPeriods'
import { useToast } from '../contexts/ToastContext'
import Modal from './Modal'
import RentPeriodsEditor from './RentPeriodsEditor'
import Field, { inputClass, btnPrimary, btnSecondary } from './Field'

export default function OccupantTermsModal({ rental, onClose, onSaved }) {
  const { push } = useToast()
  const [rows, setRows] = useState([])
  const [saving, setSaving] = useState(false)
  const [review, setReview] = useState(null)
  const [selectedIds, setSelectedIds] = useState([])
  const [savedTerms, setSavedTerms] = useState(false)
  const [reviewError, setReviewError] = useState('')

  useEffect(() => {
    setReview(null)
    setSelectedIds([])
    setSavedTerms(false)
    setReviewError('')
    if (!rental) { setRows([]); return }
    setRows(getOccupants(rental).map((occupant) => ({
      id: occupant.id,
      name: occupant.tenant?.fullName ?? '',
      dirty: false,
      generateMissingPayments: false,
      // The original stay remains separate from the start of the current rent.
      startDate: String(occupant.startDate ?? '').slice(0, 10),
      ...scheduleToForm(occupant.rentPeriods, occupant.startDate, occupant.monthlyRent),
    })))
  }, [rental])

  function update(index, patch) {
    setRows((current) => current.map((row, i) => i === index ? { ...row, ...patch, dirty: true } : row))
  }

  function finish() {
    onClose()
    // Always reload if terms or invoices were saved, including when the user
    // declines corrections after reviewing the preview.
    if (savedTerms && onSaved) Promise.resolve(onSaved()).catch((err) => push(getErrorMessage(err), 'error'))
  }

  async function showInvoicePreview(whichRows) {
    setSaving(true)
    setReviewError('')
    try {
      const results = await Promise.all(whichRows.map(async (row) => ({
        name: row.name,
        rentalTenantId: row.id,
        ...await previewInvoiceCorrections(row.id),
      })))
      setReview({
        rows: results.flatMap((result) => (result.eligible || []).map((item) => ({
          ...item, tenantName: result.name,
        }))),
        protectedMismatches: results.reduce((sum, result) => sum + result.protectedMismatches, 0),
        monthsWithoutRentRate: results.reduce((sum, result) => sum + result.monthsWithoutRentRate, 0),
      })
      setSelectedIds([]) // Explicit selection; never auto-correct historical invoices.
    } catch (err) {
      setReviewError(`Could not preview invoices: ${getErrorMessage(err)}. No invoices were changed.`)
    } finally {
      setSaving(false)
    }
  }

  async function submit(e) {
    e.preventDefault()
    const changed = rows.filter((row) => row.dirty)
    if (!changed.length) return
    setSaving(true)
    try {
      const occupants = changed.map((row) => {
        const schedule = buildRentSchedule({ stayStart: row.startDate,
          currentStartText: row.currentStartText, monthlyRent: row.monthlyRent,
          historicalPeriods: row.historicalPeriods, retained: true })
        return { id: row.id, startDate: row.startDate,
          monthlyRent: Number(row.monthlyRent), rentPeriods: schedule.rentPeriods,
          generateMissingPayments: !!row.generateMissingPayments }
      })
      await updateRental(rental.id, {
        endDate: rental.status === 'ACTIVE' ? null : rental.endDate ? String(rental.endDate).slice(0, 10) : null,
        deposit: rental.deposit ?? null,
        paymentDueDay: rental.paymentDueDay ?? null,
        notes: rental.notes ?? null,
        occupants,
      })
      setSavedTerms(true)
      push('Rent history saved. Existing invoices were not changed. Review any differences below.')
      await showInvoicePreview(changed)
    } catch (err) {
      push(getErrorMessage(err), 'error')
    } finally { setSaving(false) }
  }

  async function applySelected() {
    const selected = (review?.rows || []).filter((row) => selectedIds.includes(row.paymentId))
    if (!selected.length) return
    setSaving(true)
    setReviewError('')
    try {
      const result = await applyInvoiceCorrections(selected.map((item) => ({
        paymentId: item.paymentId,
        rentalTenantId: item.rentalTenantId,
        existingAmountDue: item.existingAmountDue,
        scheduledAmountDue: item.scheduledAmountDue,
      })))
      push(`${result.correctedCount} untouched unpaid invoice amount(s) corrected.`)
      setSavedTerms(true)
      // Never leave already-applied invoices selected if refreshing fails.
      setSelectedIds([])
      setReview((current) => current ? {
        ...current, rows: current.rows.filter((row) => !selectedIds.includes(row.paymentId)),
      } : current)
      // Refresh the saved timeline after changes, not the unsaved form fields.
      await showInvoicePreview(rows)
    } catch (err) {
      setReviewError(getErrorMessage(err, 'Could not correct invoices; refresh the review.'))
    } finally { setSaving(false) }
  }

  function toggleSelection(paymentId) {
    setSelectedIds((prior) => prior.includes(paymentId)
      ? prior.filter((id) => id !== paymentId) : [...prior, paymentId])
  }

  function money(value) {
    return `Rs. ${Number(value ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  return (
    <Modal open={!!rental} title={review ? "Review unpaid invoice amounts" : "Edit tenant terms & rent history"} onClose={finish} wide>
      {review ? (
        <div className="space-y-4 text-sm">
          <p className="text-ink-soft">
            Your rent price history is saved. Existing invoices are separate accounting records.
            Choose only confirmed mistakes below. Nothing is changed until you click <b>Correct selected invoices</b>.
          </p>
          <div className="rounded-lg border border-border p-3 space-y-2">
            <p className="font-semibold">Unpaid invoices with different amounts: {review.rows.length}</p>
            <p className="text-ink-soft">Protected paid, partially paid, or manually annotated mismatches: {review.protectedMismatches} (never edited automatically).</p>
            {review.monthsWithoutRentRate > 0 && <p className="text-ink-soft">Existing invoices in months without a defined rent period: {review.monthsWithoutRentRate} (not altered).</p>}
          </div>
          {review.rows.length > 0 && (
            <>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={selectedIds.length === review.rows.length}
                  onChange={(e) => setSelectedIds(e.target.checked ? review.rows.map((row) => row.paymentId) : [])} />
                Select all {review.rows.length} eligible unpaid invoices
              </label>
              <div className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-border p-2">
                {review.rows.map((item) => (
                  <label key={item.paymentId} className="flex items-start gap-3 rounded-md border border-border p-2">
                    <input type="checkbox" className="mt-1" checked={selectedIds.includes(item.paymentId)}
                      onChange={() => toggleSelection(item.paymentId)} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{item.tenantName} · {String(item.periodMonth).slice(0, 7)} · Invoice #{item.paymentId}</span>
                      <span className="text-ink-soft">Stored {money(item.existingAmountDue)} → Scheduled {money(item.scheduledAmountDue)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </>
          )}
          <p className="text-xs text-ink-soft">
            Review your receipts and export a backup first. Select at most 500 invoices at a time. These changes affect the Tenant Profile and Rent Payments page.
            Payment status, paid amounts and dates are not modified. If a rent change happened mid-month,
            the scheduled amount uses the first applicable rent period in that month (no proration).
          </p>
          {reviewError && <p className="text-danger" role="alert">{reviewError}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={finish}>Done</button>
            <button type="button" className={btnPrimary} disabled={saving || selectedIds.length === 0 || selectedIds.length > 500}
              onClick={applySelected}>{saving ? 'Processing…' : `Correct ${selectedIds.length} selected invoice(s)`}</button>
          </div>
        </div>
      ) : (
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-ink-soft">
          The top fields are the current rent and when it began. Enter older rent periods below with their own start date, end date and amount.
          Saving will not rewrite past monthly invoices. After saving, review differences and choose which untouched unpaid invoices to correct.
        </p>
        {rows.map((row, index) => {
          const error = row.dirty ? validateRentHistory({ stayStart: row.startDate,
            currentStartText: row.currentStartText, monthlyRent: row.monthlyRent,
            historicalPeriods: row.historicalPeriods, retained: true }) : ''
          return (
            <div key={row.id ?? index} className="space-y-3 rounded-xl border border-border p-3">
              <p className="text-sm font-semibold text-ink">{row.name}</p>
              <Field label="Original tenant move-in date" hint="This is not the rent increase date; keep it unchanged unless the move-in date was entered incorrectly.">
                <input type="date" className={inputClass} value={row.startDate} required
                  onChange={(e) => update(index, { startDate: e.target.value })} />
              </Field>
              <div className="space-y-2 rounded-lg border border-border bg-ink/[0.025] p-3">
                <p className="text-xs font-semibold text-ink">Current / present rent</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label="Current rent start date" hint={`When today's rent began${row.currentStartText ? `: ${displayDate(row.currentStartText)}` : ''}`}>
                    <input type="date"
                      className={inputClass} value={row.currentStartText} required
                      onChange={(e) => update(index, { currentStartText: e.target.value })} />
                  </Field>
                  <Field label="Monthly rent (Rs.)">
                    <input type="number" min="0" step="0.01" className={inputClass}
                      value={row.monthlyRent} required
                      onChange={(e) => update(index, { monthlyRent: e.target.value })} />
                  </Field>
                </div>
              </div>
              <RentPeriodsEditor periods={row.historicalPeriods}
                onChange={(historicalPeriods) => update(index, { historicalPeriods })} />
              {error && <p className="text-xs text-danger" role="alert">{error}</p>}
              <label className="flex items-start gap-2 text-xs text-ink-soft">
                <input className="mt-0.5" type="checkbox" checked={row.generateMissingPayments}
                  onChange={(e) => update(index, { generateMissingPayments: e.target.checked })} />
                <span>Also generate missing invoices as UNPAID. Only use after checking old receipts; this can add overdue balances.</span>
              </label>
            </div>
          )
        })}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className={btnSecondary} onClick={finish}>Cancel</button>
          <button type="button" className={btnSecondary} disabled={saving || !rows.length || rows.some((r) => r.dirty)}
            title={rows.some((r) => r.dirty) ? 'Save edited rent periods first' : 'Compare existing invoices to saved rent periods'}
            onClick={() => showInvoicePreview(rows)}>Review existing invoices</button>
          <button type="submit" className={btnPrimary} disabled={saving || !rows.some((r) => r.dirty) || rows.some((r) => r.dirty && (r.id == null || !!validateRentHistory({
            stayStart: r.startDate, currentStartText: r.currentStartText, monthlyRent: r.monthlyRent,
            historicalPeriods: r.historicalPeriods, retained: true,
          })))}>{saving ? 'Saving…' : 'Save rent history'}</button>
        </div>
      </form>
      )}
      {reviewError && !review && <p className="mt-2 text-sm text-danger" role="alert">{reviewError}</p>}
    </Modal>
  )
}
