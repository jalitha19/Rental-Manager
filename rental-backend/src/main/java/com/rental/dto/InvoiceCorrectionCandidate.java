package com.rental.dto;

import java.math.BigDecimal;
import java.time.LocalDate;

/** An untouched unpaid invoice whose stored amount differs from the saved dated rent schedule. */
public record InvoiceCorrectionCandidate(
        Long paymentId,
        Long rentalTenantId,
        LocalDate periodMonth,
        BigDecimal existingAmountDue,
        BigDecimal scheduledAmountDue
) {}
