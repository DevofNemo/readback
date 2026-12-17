// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
package testdata

import "github.com/stellar/go-stellar-sdk/xdr"

// Recursion whose only comparison is a loop index.
func walkLoopIndex(v xdr.ScVal) int {
	n := 0
	if v.Vec != nil {
		entries := *v.Vec
		for i := 0; i < len(entries); i++ {
			n += walkLoopIndex(entries[i])
		}
	}
	return n
}

// Recursion whose only comparison inspects the data.
func walkAmount(v xdr.ScVal) int {
	if v.I128 != nil && v.I128.Hi > 0 {
		return 1
	}
	if v.Vec != nil {
		for _, e := range *v.Vec {
			return walkAmount(e)
		}
	}
	return 0
}
