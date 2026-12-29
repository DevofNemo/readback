// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The plainest form of the mistake: the union is the variable itself, with no
// field path between it and the read.
package testdata

import "github.com/stellar/go-stellar-sdk/xdr"

var latest xdr.LedgerEntryData

type held xdr.ScVal

func parameter(v xdr.ScVal) int64 { return int64(v.MustI64()) }

func (h held) receiver() int64 { return int64(h.MustI64()) }

func local(e xdr.LedgerEntry) xdr.AccountEntry {
	data := e.Data
	return data.MustAccount()
}

func declared(raw string) xdr.AccountEntry {
	var data xdr.LedgerEntryData
	_ = xdr.SafeUnmarshalBase64(raw, &data)
	return data.MustAccount()
}

func ranged(vals []xdr.ScVal) (sum int64) {
	for _, v := range vals {
		sum += int64(v.MustI64())
	}
	return sum
}

func closure() func(xdr.ScVal) int64 {
	return func(v xdr.ScVal) int64 { return int64(v.MustI64()) }
}

func packageVar() xdr.AccountEntry { return latest.MustAccount() }

// A parameter hides the import of the same name.
func shadowed(xdr held) int64 { return int64(xdr.MustI64()) }
