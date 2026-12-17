// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
package testdata

type store struct{ db kv }
type kv struct{}

func (kv) MustGetString(k string) string { return k }

// Not XDR at all: a helper that takes an argument.
func lookup(c store) string { return c.db.MustGetString("name") }
