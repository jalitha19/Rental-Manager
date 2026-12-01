package com.rental.dto;

import java.util.List;

/** Read-only comparison. Protected rows and months with no scheduled rent are not proposed for editing. */
public record InvoiceCorrectionPreview(
        List<InvoiceCorrectionCandidate> eligible,
        int protectedMismatches,
        int monthsWithoutRentRate
) {}
