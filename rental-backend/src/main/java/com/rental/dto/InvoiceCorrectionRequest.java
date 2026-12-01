package com.rental.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.DecimalMin;
import java.math.BigDecimal;

/** Client confirms the original and proposed amount for one particular payment row. */
public record InvoiceCorrectionRequest(
        @NotNull Long paymentId,
        @NotNull Long rentalTenantId,
        @NotNull @DecimalMin("0.0") BigDecimal existingAmountDue,
        @NotNull @DecimalMin("0.0") BigDecimal scheduledAmountDue
) {}
