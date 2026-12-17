// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The same walk, with a budget the sender does not control.
package sample

import "github.com/stellar/go-stellar-sdk/xdr"

func flattenBounded(v xdr.ScVal, out map[string]string, depth int) error {
	if depth > 32 {
		return errTooDeep
	}
	if v.Map != nil {
		for _, entry := range *v.Map {
			if err := flattenBounded(entry.Val, out, depth+1); err != nil {
				return err
			}
		}
	}
	return nil
}
