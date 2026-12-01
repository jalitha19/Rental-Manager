# Rental Manager — Historical rent vs existing invoice correction

## The issue
Saving a dated rent-price timeline (e.g. 06-Jun-2018 to 05-Aug-2022 at Rs 3,500, then 06-Aug-2022 onward at Rs 5,000) updates **rent history**, but does not rewrite older `rent_payments.amount_due` records. Thus the Tenant Profile / Rent Payments pages can still show Rs 5,000 against earlier unpaid invoices.

## This update
- Keeps automatic historic invoice rewriting OFF when tenant terms are edited.
- After saving the timeline, offers an optional **Review unpaid invoice amounts** step.
- Also adds **Review existing invoices** in the Edit Tenant Terms modal, so an already-saved historical timeline can be reconciled without editing it again.
- Lists eligible mismatches: invoice ID, month, stored amount and expected amount from the saved date-based rent schedule.
- Administrator explicitly selects rows before any amount due is changed; no items are preselected.
- Updates only selected invoices with `status=UNPAID`, zero amount paid, no payment date, no method, and no notes. Paid/partially paid/annotated invoices are never touched.
- Existing invoice amount and expected new amount are checked again inside a transaction. If any selected invoice has changed, the transaction is rejected rather than partially applying.
- Database row locks prevent concurrent edits from silently overwriting selected payments.
- The record's period, due date, payment date, status, notes and amount paid are NOT modified. Only `amount_due` changes; `updated_at` is maintained by JPA.
- Months without a rent rate (gaps) are never assigned an invented amount.
- New invoices continue to use existing `TenantRentRateService.rentFor` behavior. When a rate changes mid-month, the first applicable rate in that month applies, with NO automatic proration.

## Files added or changed
Backend:
- `src/main/java/com/rental/dto/InvoiceCorrectionCandidate.java` (new)
- `src/main/java/com/rental/dto/InvoiceCorrectionPreview.java` (new)
- `src/main/java/com/rental/dto/InvoiceCorrectionRequest.java` (new)
- `src/main/java/com/rental/dto/InvoiceCorrectionResult.java` (new)
- `src/main/java/com/rental/controller/RentPaymentController.java`
- `src/main/java/com/rental/repository/RentPaymentRepository.java`
- `src/main/java/com/rental/service/RentPaymentService.java`
- `src/main/java/com/rental/service/RentalService.java`
- `src/test/java/com/rental/service/RentPaymentInvoiceCorrectionsTest.java` (new)
Frontend:
- `src/components/OccupantTermsModal.jsx`
- `src/services/paymentService.js`

## API
- `GET /api/rent-payments/occupants/{rentalTenantId}/invoice-corrections`: read-only preview (`eligible`, `protectedMismatches`, `monthsWithoutRentRate`).
- `POST /api/rent-payments/invoice-corrections`: JSON array of explicitly selected `{ paymentId, rentalTenantId, existingAmountDue, scheduledAmountDue }`. Returns `{ correctedCount }`. Protected by existing JWT security. No schema migration, new environment variables, or Supabase Storage changes.

## Production checklist
1. **Make a restorable Supabase backup** before any actual corrections. Separately export affected `rent_payments` records to CSV, including invoice IDs and old amounts. A CSV is NOT a full database backup.
2. Test the patch in staging with a copied database and sample occupants. Check that existing paid/partial/annotated payment records remain untouched.
3. Deploy the backend to a staging Render service FIRST, then the frontend to Vercel staging; check requests and UI.
4. Deploy backend to Render production, verify health and authenticated preview endpoint, then deploy frontend to Vercel production.
5. Open Rooms > Edit tenant terms & rent history > Review existing invoices (even if saved before this update).
6. Carefully inspect each wrong unpaid invoice and choose selected ones; use the confirmation action. Close and reload Tenant Profile / Rent Payments, verify corrected months and other occupants.
7. **Special edge case**: if rent changed 06-Aug-2022, invoice for August 2022 uses the rent period active at the earliest covered date in August. In this example it will be Rs 3,500, not Rs 5,000, by the app's non-prorated rule. Check the client's intended billing policy before correcting changeover-month invoices.
8. Do NOT retry blindly if the backend reports a stale preview; refresh the preview and recheck before applying anything.

## Testing in this delivery
- Frontend: all 39 source files parsed by TypeScript's JSX-capable parser, 0 syntax errors.
- Backend: regression tests added for safe selection, protected payments, stale preview, and dated gaps.
- Full Maven test suite and Vite production build **NOT run** (Maven not installed, required npm packages not cached). Live Render/Supabase integration **NOT verified**.

## Rollback
Save your existing GitHub deployment commit and a proper database backup. Frontend and backend changes can be rolled back via GitHub/Render/Vercel. Already approved payment corrections remain data changes and must be reversed from a verified audit/backup or by a separate reviewed transaction; rolling back application code does not undo them.
