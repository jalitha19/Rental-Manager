package com.rental.service;

import com.rental.dto.InvoiceCorrectionRequest;
import com.rental.entity.Rental;
import com.rental.entity.RentalTenant;
import com.rental.entity.RentPayment;
import com.rental.entity.enums.PaymentStatus;
import com.rental.exception.BusinessRuleException;
import com.rental.repository.RentPaymentRepository;
import com.rental.repository.RentalTenantRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class RentPaymentInvoiceCorrectionsTest {
    @Mock RentPaymentRepository payments;
    @Mock RentalTenantRepository occupants;
    @Mock TenantRentRateService rentRates;
    @InjectMocks RentPaymentService service;

    private RentalTenant stay() {
        return RentalTenant.builder().id(9L).startDate(LocalDate.of(2018, 6, 6))
                .monthlyRent(new BigDecimal("5000")).build();
    }

    private RentPayment invoice(long id, RentalTenant occupant, String month, String due, PaymentStatus status) {
        return RentPayment.builder().id(id).rentalTenant(occupant).rental(Rental.builder().id(7L).build())
                .periodMonth(LocalDate.parse(month)).dueDate(LocalDate.parse(month))
                .amountDue(new BigDecimal(due)).amountPaid(BigDecimal.ZERO).status(status).build();
    }

    @Test
    void previewsUnpaidHistoricalMismatchButExcludesPaidNotesAndGaps() {
        RentalTenant occupant = stay();
        RentPayment oldUnpaid = invoice(10, occupant, "2018-07-01", "5000", PaymentStatus.UNPAID);
        RentPayment paid = invoice(11, occupant, "2018-08-01", "5000", PaymentStatus.PAID);
        paid.setAmountPaid(new BigDecimal("5000"));
        RentPayment annotated = invoice(12, occupant, "2018-09-01", "5000", PaymentStatus.UNPAID);
        annotated.setNotes("Client dispute");
        RentPayment noRate = invoice(13, occupant, "2018-10-01", "5000", PaymentStatus.UNPAID);
        when(occupants.findById(9L)).thenReturn(Optional.of(occupant));
        when(payments.findByRentalTenantIdOrderByPeriodMonthAsc(9L))
                .thenReturn(List.of(oldUnpaid, paid, annotated, noRate));
        for (RentPayment p : List.of(oldUnpaid, paid, annotated)) {
            when(rentRates.rentFor(occupant, p.getPeriodMonth())).thenReturn(new BigDecimal("3500"));
        }
        // No rate for a gap month: must not invent rent.
        var preview = service.previewInvoiceCorrections(9L);
        assertEquals(1, preview.eligible().size());
        assertEquals(10L, preview.eligible().get(0).paymentId());
        assertEquals(new BigDecimal("3500"), preview.eligible().get(0).scheduledAmountDue());
        assertEquals(2, preview.protectedMismatches());
        assertEquals(1, preview.monthsWithoutRentRate());
        assertEquals(new BigDecimal("5000"), oldUnpaid.getAmountDue()); // GET never mutates.
    }

    @Test
    void explicitlyCorrectsOnlyUntouchedUnpaidInvoice() {
        RentalTenant occupant = stay();
        RentPayment old = invoice(10, occupant, "2018-07-01", "5000", PaymentStatus.UNPAID);
        when(payments.findByIdForUpdate(10L)).thenReturn(Optional.of(old));
        when(rentRates.rentFor(occupant, old.getPeriodMonth())).thenReturn(new BigDecimal("3500"));
        var result = service.applyInvoiceCorrections(List.of(new InvoiceCorrectionRequest(
                10L, 9L, new BigDecimal("5000"), new BigDecimal("3500"))));
        assertEquals(1, result.correctedCount());
        assertEquals(new BigDecimal("3500"), old.getAmountDue());
        assertEquals(PaymentStatus.UNPAID, old.getStatus());
        assertEquals(BigDecimal.ZERO, old.getAmountPaid());
    }

    @Test
    void refusesPaidInvoiceAndDoesNotChangeItsStoredAmount() {
        RentalTenant occupant = stay();
        RentPayment old = invoice(10, occupant, "2018-07-01", "5000", PaymentStatus.PAID);
        old.setAmountPaid(new BigDecimal("5000"));
        when(payments.findByIdForUpdate(10L)).thenReturn(Optional.of(old));
        assertThrows(BusinessRuleException.class, () -> service.applyInvoiceCorrections(List.of(
                new InvoiceCorrectionRequest(10L, 9L, new BigDecimal("5000"), new BigDecimal("3500")))));
        assertEquals(new BigDecimal("5000"), old.getAmountDue());
    }

    @Test
    void rejectsStalePreviewAndKeepsAllRowsUnchanged() {
        RentalTenant occupant = stay();
        RentPayment a = invoice(10, occupant, "2018-07-01", "5000", PaymentStatus.UNPAID);
        RentPayment b = invoice(11, occupant, "2018-08-01", "6000", PaymentStatus.UNPAID);
        when(payments.findByIdForUpdate(10L)).thenReturn(Optional.of(a));
        when(payments.findByIdForUpdate(11L)).thenReturn(Optional.of(b));
        when(rentRates.rentFor(occupant, a.getPeriodMonth())).thenReturn(new BigDecimal("3500"));
        when(rentRates.rentFor(occupant, b.getPeriodMonth())).thenReturn(new BigDecimal("3500"));
        assertThrows(BusinessRuleException.class, () -> service.applyInvoiceCorrections(List.of(
                new InvoiceCorrectionRequest(10L, 9L, new BigDecimal("5000"), new BigDecimal("3500")),
                new InvoiceCorrectionRequest(11L, 9L, new BigDecimal("5000"), new BigDecimal("3500")))));
        assertEquals(new BigDecimal("5000"), a.getAmountDue());
        assertEquals(new BigDecimal("6000"), b.getAmountDue());
    }
}
