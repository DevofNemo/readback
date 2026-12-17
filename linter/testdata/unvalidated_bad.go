// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Reads an operation body as a payment without ever asking what it is.
package sample

import "github.com/stellar/go-stellar-sdk/xdr"

func creditPayment(op xdr.Operation) (string, int64) {
	// MustPaymentOp panics on any other arm. Nothing here establishes the arm,
	// so a path payment in the same transaction takes the process down.
	p := op.Body.MustPaymentOp()
	return p.Destination.Address(), int64(p.Amount)
}
