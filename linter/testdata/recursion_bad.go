// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Walks a contract value to whatever depth it happens to have.
package sample

import "github.com/stellar/go-stellar-sdk/xdr"

func flatten(v xdr.ScVal, out map[string]string) {
	if v.Map != nil {
		for _, entry := range *v.Map {
			flatten(entry.Val, out)
		}
	}
	if v.Vec != nil {
		for _, item := range *v.Vec {
			flatten(item, out)
		}
	}
}
