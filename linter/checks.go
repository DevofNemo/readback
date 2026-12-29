// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The three ingestion mistakes, as checks over Go source.
//
// These are the three the RFP names for a linter of indexer code: trusting
// unvalidated fields, missing depth and size caps on recursive structures, and
// deriving participants from the envelope instead of the meta.
//
// Two principles run through all of it, and they are the reason this is an AST
// walk rather than a pack of regular expressions.
//
// The first is that a hit is a question, never a verdict. A linter cannot know
// that a program is wrong; it can know that a program has written something
// whose correctness depends on an assumption, and point at the assumption. So
// every finding carries what it would take to be sure, and nothing here is
// reported as a defect in anybody's software.
//
// The second is that a check which cries wolf gets switched off, and a check
// that is switched off finds nothing. Each check therefore states its own
// confidence, and the two that rest on naming rather than on structure say so
// in every finding they raise.
package main

import (
	"fmt"
	"go/ast"
	"go/token"
	"strings"
)

// Finding is one thing worth a second look, at one place in the source.
type Finding struct {
	Check      string `json:"check"`
	Confidence string `json:"confidence"`
	File       string `json:"file"`
	Line       int    `json:"line"`
	Function   string `json:"function"`
	Snippet    string `json:"snippet"`
	Says       string `json:"says"`
	ToBeSure   string `json:"to_be_sure"`
}

// report is one run of the checks over whatever it was given: a directory on
// the command line, a single pasted file in a browser. It lives here rather
// than beside either entry point because both of them produce one, and a
// report shaped differently depending on where it came from would be a report
// nobody could compare.
type report struct {
	Tool     string      `json:"tool"`
	Checks   []CheckInfo `json:"checks"`
	Scanned  int         `json:"files_scanned"`
	Skipped  []string    `json:"files_skipped,omitempty"`
	Findings []Finding   `json:"findings"`
	Note     string      `json:"note"`
}

// CheckInfo describes a check to anyone reading the output rather than the code.
type CheckInfo struct {
	ID         string `json:"id"`
	Named      string `json:"named_by_the_rfp_as"`
	Confidence string `json:"confidence"`
	Detects    string `json:"what_it_detects"`
	Misses     string `json:"what_it_cannot_detect"`
}

// Checks is the published description of what this tool looks for.
var Checks = []CheckInfo{
	{
		ID:         "unvalidated-field",
		Named:      "trusting unvalidated fields",
		Confidence: "structural",
		Detects: "a Must... accessor called on a decoded XDR union inside a function that " +
			"never tests that union's discriminant, and a pointer field dereferenced with no " +
			"nil test anywhere in the same function. Both read a field whose presence the " +
			"program has not established.",
		Misses: "a discriminant tested in a caller rather than in the function that reads the " +
			"field, and any check made through a helper. Both are correct code that this tool " +
			"reports, so a finding here is a place to look rather than a fault. A read whose " +
			"receiver is a package variable declared in another file is taken for a package " +
			"call and is not reported. The pointer " +
			"half looks only at values the function was handed from the xdr or ingest " +
			"packages: a pointer field on any other struct is ordinary Go, and counting those " +
			"put 1090 findings in one indexer where there are eleven worth reading.",
	},
	{
		ID:         "uncapped-recursion",
		Named:      "missing depth and size caps on recursive structures",
		Confidence: "structural",
		Detects: "a function that calls itself while taking a contract value, a map, a vector " +
			"or a decoded union as a parameter, and that carries neither a depth parameter nor " +
			"a comparison against a bound. Contract values nest to whatever depth the sender " +
			"chose, so a walk without a cap is a stack the sender controls.",
		Misses: "recursion through two functions that call each other, and a bound enforced by " +
			"the caller before the walk begins. A comparison counts as a bound only if it " +
			"names a size or a budget and is not a loop's own condition: a loop index against " +
			"len(x) bounds one level's breadth, not the depth the sender chose.",
	},
	{
		ID:         "participants-from-envelope",
		Named:      "deriving participants from the envelope instead of the meta",
		Confidence: "naming",
		Detects: "a function whose name or result speaks of participants, and which reads the " +
			"envelope or the operation source accounts while never touching the meta or the " +
			"ledger entry changes. The envelope names who was asked to take part; the meta " +
			"names whose balances actually moved, which is not the same list.",
		Misses: "everything that calls those things by other names. This check rests on naming " +
			"rather than on structure, and a project with its own vocabulary will defeat it. " +
			"Touching the meta means reading one in the body; a meta the function takes as a " +
			"parameter and never opens does not count, which is how the mistake is usually " +
			"written.",
	},
}

// xdrish names the parameter types whose contents an ingester does not control.
var xdrish = []string{
	"ScVal", "ScMap", "ScVec", "ScAddress", "ScSpec",
	"TransactionMeta", "LedgerEntryChange", "LedgerCloseMeta",
	"TransactionEnvelope", "OperationResult", "ContractEvent",
}

// fromXdrPackage reports whether a type was decoded from the ledger: anything
// the xdr package defines, or an ingest change that carries those.
func fromXdrPackage(expr ast.Expr) bool {
	name := typeName(expr)
	return strings.HasPrefix(name, "xdr.") || strings.HasPrefix(name, "ingest.")
}

func looksXdrish(expr ast.Expr) bool {
	name := typeName(expr)
	for _, candidate := range xdrish {
		if strings.Contains(name, candidate) {
			return true
		}
	}
	return false
}

func typeName(expr ast.Expr) string {
	switch t := expr.(type) {
	case *ast.Ident:
		return t.Name
	case *ast.StarExpr:
		return typeName(t.X)
	case *ast.SelectorExpr:
		return typeName(t.X) + "." + t.Sel.Name
	case *ast.ArrayType:
		return typeName(t.Elt)
	case *ast.MapType:
		return typeName(t.Key) + "/" + typeName(t.Value)
	case *ast.Ellipsis:
		return typeName(t.Elt)
	}
	return ""
}

// rootOf reduces x.Body.MustPaymentOp() to the expression x.Body, so that a
// discriminant test on the same subject can be recognised.
func rootOf(expr ast.Expr) string {
	switch t := expr.(type) {
	case *ast.SelectorExpr:
		return rootOf(t.X) + "." + t.Sel.Name
	case *ast.Ident:
		return t.Name
	case *ast.CallExpr:
		return rootOf(t.Fun)
	case *ast.IndexExpr:
		return rootOf(t.X)
	case *ast.StarExpr:
		return rootOf(t.X)
	}
	return ""
}

// calleeName is the final name in a call's callee, whichever way it is written.
func calleeName(fun ast.Expr) string {
	switch t := fun.(type) {
	case *ast.Ident:
		return t.Name
	case *ast.SelectorExpr:
		return t.Sel.Name
	}
	return ""
}

// inCaseForArm reports whether a Must call sits inside a switch case whose own
// constant names the arm being read.
//
// This is the same argument as dispatchEstablished, one scope in rather than
// one out. wallet-backend's pre-image lookup is written as
//
//	switch ledgerEntryType {
//	case xdr.LedgerEntryTypeAccount:
//	    if pre.Data.MustAccount().AccountId.Address() != effect.Address {
//
// where the arm is plainly established, but the switch tests a parameter rather
// than the subject's own Type field, so the guard test above, which looks for a
// test naming the subject, does not see it.
//
// Reading the Account arm inside the branch for the Account type is correct by
// construction unless the switch is dispatching on something unrelated to the
// value, and a mismatch between the two is still reported because the case
// constant has to name the arm being read.
func inCaseForArm(file *ast.File, call *ast.CallExpr, arm string) bool {
	if arm == "" {
		return false
	}

	var stack []ast.Node
	inside := false

	ast.Inspect(file, func(n ast.Node) bool {
		if n == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		stack = append(stack, n)
		if n != ast.Node(call) {
			return true
		}
		// A guard clause earlier in this same function, rather than in whoever
		// called it. Both appear in real code: a helper can be protected by its
		// caller, or protect itself on its first line, and a check that
		// recognised only the first reported the second.
		if guardedBefore(stack, call, arm) {
			inside = true
			return false
		}

		// A recover wrapper around the read, which is a guard of a different
		// shape: the panic is caught and turned into an error at the boundary,
		// so nothing downstream ever sees a value read off the wrong arm.
		//
		// Found by running this linter on stellar/stellar-rpc, which uses the
		// idiom throughout: a block of Must calls inside xdr.Try or xdr.TryVoid,
		// whose error is checked on the next line. Reported as unvalidated, all
		// of it, in code that is careful in a way this check could not see. The
		// rule it was missing is that a discriminant test is not the only way to
		// establish an arm; converting the panic is another, and it is the
		// idiom the Go SDK itself offers for exactly this.
		if insideRecoverWrapper(stack) {
			inside = true
			return false
		}

		for i := len(stack) - 2; i >= 1; i-- {
			clause, ok := stack[i].(*ast.CaseClause)
			if !ok {
				continue
			}
			for _, expr := range clause.List {
				if sel, ok := expr.(*ast.SelectorExpr); ok && namesArm(sel.Sel.Name, arm) {
					inside = true
					return false
				}
			}
		}
		return false
	})

	return inside
}

// guardedBefore reports whether a statement before this call, in the same
// block, rejects every entry that is not the arm being read.
//
// The shape is a guard clause: a condition comparing something's type against
// the arm's constant with !=, and a body that leaves. Anything after it in that
// block runs only for the arm named, which is the same guarantee a case clause
// gives.
//
// It is deliberately narrow. The comparison has to be !=, the body has to be a
// bare continue, break or return, and the constant has to name the arm being
// read, so a guard on one type protecting a read of another is still reported.
func guardedBefore(stack []ast.Node, call *ast.CallExpr, arm string) bool {
	for i := len(stack) - 2; i >= 1; i-- {
		block, ok := stack[i].(*ast.BlockStmt)
		if !ok {
			continue
		}
		// The statement of this block that contains the call.
		owner := stack[i+1]
		for _, stmt := range block.List {
			if stmt == owner {
				break // nothing after the call can guard it
			}
			ifStmt, ok := stmt.(*ast.IfStmt)
			if !ok || ifStmt.Else != nil || len(ifStmt.Body.List) != 1 {
				continue
			}
			switch leave := ifStmt.Body.List[0].(type) {
			case *ast.BranchStmt:
				if leave.Tok != token.CONTINUE && leave.Tok != token.BREAK {
					continue
				}
			case *ast.ReturnStmt:
			default:
				continue
			}
			binary, ok := ifStmt.Cond.(*ast.BinaryExpr)
			if !ok || binary.Op != token.NEQ {
				continue
			}
			if !tagNamesAType(binary.X) {
				continue
			}
			if sel, ok := binary.Y.(*ast.SelectorExpr); ok && namesArm(sel.Sel.Name, arm) {
				return true
			}
		}
	}
	return false
}

// tagNamesAType reports whether a switch is dispatching on a union's
// discriminant.
//
// Both spellings turn up in the same file. A field read is op.Body.Type, and an
// accessor is operation.OperationType(), which is the one wallet-backend's
// effects dispatcher uses. Matching only the field read was why the first
// version of the caller-following pass suppressed nothing at all.
func tagNamesAType(tag ast.Expr) bool {
	switch t := tag.(type) {
	case *ast.SelectorExpr:
		return strings.HasSuffix(t.Sel.Name, "Type")
	case *ast.CallExpr:
		return strings.HasSuffix(calleeName(t.Fun), "Type")
	}
	return false
}

// namesArm reports whether a type constant names the arm being read.
//
// Case-insensitively, because the generated names are not consistent about it:
// the accessor is MustTrustLine and the constant is LedgerEntryTypeTrustline,
// with the L capitalised in one and not the other. An exact comparison walked
// past every trustline guard in a real indexer for that one letter.
// namesArm reports whether a type constant names the arm being read.
//
// Compared against the part of the constant after its type prefix, exactly.
// The generated names are <Union>Type<Arm>, so the arm is what follows the
// last "Type", and anything looser lets one union's guard silence another
// union's read:
//
//	Contains:  OperationTypeAccountMerge contains "account", so a guard on an
//	           operation type silenced a read of the Account ledger entry.
//	HasSuffix: LedgerEntryTypeContractData ends with "data", so a guard on
//	           contract data silenced a read of the Data entry.
//
// Both are the case docs/linter.md promises is still reported, and both went
// quiet. The two fixtures for that promise chose arm pairs where neither name
// sits inside the other, so they passed either way.
//
// Case is ignored because the generated names are not consistent about it:
// the accessor is MustTrustLine and the constant is LedgerEntryTypeTrustline.
// An exact comparison walked past every trustline guard in a real indexer for
// that one letter.
func namesArm(constant, arm string) bool {
	c, a := strings.ToLower(constant), strings.ToLower(arm)
	if i := strings.LastIndex(c, "type"); i != -1 {
		c = c[i+len("type"):]
	}
	return c == a
}

// armName reduces a Must accessor to the union arm it reads.
//
// MustCreateAccountOp reads the CreateAccount arm; MustAccount reads Account.
// The trailing Op is the Stellar XDR naming convention for an operation body
// and is not part of the arm's name in the type constant.
func armName(method string) string {
	name := strings.TrimPrefix(method, "Must")
	return strings.TrimSuffix(name, "Op")
}

// dispatchEstablished reports whether every call of fn within this file sits
// inside a switch case that has already established the arm the Must accessor
// reads.
//
// This is the pattern the check's own advice points at. Real ingestion code is
// written as a dispatch table:
//
//	switch op.Body.Type {
//	case xdr.OperationTypeCreateAccount:
//	    wrapper.addAccountCreatedEffects()
//	}
//
// and the helper then reads MustCreateAccountOp. The helper itself never names
// a type, so a check that reads one function at a time reports it, and on a
// real indexer that is most of what it reports. Following the call site turns
// that advice into something the tool does rather than something it asks a
// human to do.
//
// Three things keep this from hiding a real defect. The arm in the case has to
// match the arm being read, so dispatching on one type and reading another,
// which is a genuine bug and a nasty one, is still reported. EVERY call site
// has to be guarded, so one unguarded caller keeps the finding. And a function
// with no call site in this file establishes nothing, so the finding stands:
// the check reads one file and does not pretend to know what another one does.
func dispatchEstablished(file *ast.File, fnName, arm string) bool {
	if fnName == "" || arm == "" {
		return false
	}

	// A stack of enclosing nodes, because go/ast gives no parent pointers and
	// the question here is entirely about what a call is nested inside.
	var stack []ast.Node
	found, guarded := 0, 0

	ast.Inspect(file, func(n ast.Node) bool {
		if n == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		stack = append(stack, n)

		call, ok := n.(*ast.CallExpr)
		if !ok {
			return true
		}
		if calleeName(call.Fun) != fnName {
			return true
		}
		found++

		// A guard clause before the call, in the same block: the shape a loop
		// over mixed ledger entries uses instead of a dispatch table.
		if guardedBefore(stack, call, arm) {
			guarded++
			return true
		}

		// Walk outwards for a case clause whose switch tests a .Type and whose
		// own expressions name this arm.
		// From 1, not 0: the body below reads stack[i-1], and a bound that is
		// only safe because a case clause is never the file node is a bound
		// waiting to be wrong.
		for i := len(stack) - 2; i >= 1; i-- {
			clause, ok := stack[i].(*ast.CaseClause)
			if !ok {
				continue
			}
			sw, ok := stack[i-1].(*ast.SwitchStmt)
			if !ok {
				// A case clause's parent is the switch body, then the switch.
				if i >= 2 {
					sw, ok = stack[i-2].(*ast.SwitchStmt)
				}
				if !ok {
					continue
				}
			}
			if !tagNamesAType(sw.Tag) {
				continue
			}
			for _, expr := range clause.List {
				if sel, ok := expr.(*ast.SelectorExpr); ok && namesArm(sel.Sel.Name, arm) {
					guarded++
					return true
				}
			}
		}
		return true
	})

	return found > 0 && found == guarded
}

// isPackage reports whether a receiver is a package rather than a value: a
// single lower-case identifier that neither this function nor this file
// declares. There is no type resolution here, so that the tool can run over code
// that does not build, and such a name is a package or a variable of another
// file.
func (s *funcScan) isPackage(root string) bool {
	if root == "" {
		return true
	}
	if strings.Contains(root, ".") || s.declared[root] {
		return false
	}
	return root[0] >= 'a' && root[0] <= 'z'
}

// fileVars collects the package-level variables one file declares.
func fileVars(file *ast.File) map[string]bool {
	names := map[string]bool{}
	for _, decl := range file.Decls {
		if gen, ok := decl.(*ast.GenDecl); ok && gen.Tok == token.VAR {
			for _, spec := range gen.Specs {
				declare(names, spec)
			}
		}
	}
	return names
}

// declare adds the names one node of a function introduces: its receiver,
// parameters and results, its locals, and those of any closure inside it.
func declare(names map[string]bool, n ast.Node) {
	add := func(e ast.Expr) {
		if id, ok := e.(*ast.Ident); ok {
			names[id.Name] = true
		}
	}
	switch node := n.(type) {
	case *ast.Field:
		for _, id := range node.Names {
			add(id)
		}
	case *ast.ValueSpec:
		for _, id := range node.Names {
			add(id)
		}
	case *ast.AssignStmt:
		if node.Tok == token.DEFINE {
			for _, e := range node.Lhs {
				add(e)
			}
		}
	case *ast.RangeStmt:
		if node.Tok == token.DEFINE {
			add(node.Key)
			add(node.Value)
		}
	}
}

// guarded reports whether the subject, or any ancestor of it, had its
// discriminant tested in this function.
func (s *funcScan) guarded(subject string) bool {
	for path := subject; path != ""; {
		if s.testsType[path] {
			return true
		}
		idx := strings.LastIndex(path, ".")
		if idx <= 0 {
			return false
		}
		path = path[:idx]
	}
	return false
}

type funcScan struct {
	name            string
	declared        map[string]bool // names this function or its file declares as values
	testsType       map[string]bool // roots whose .Type was read or switched on
	nilTested       map[string]bool // roots compared against nil
	touchesMeta     bool
	touchesEnvelope bool
	// Two signals that a function has already thought about this, learned from
	// reading the code of an indexer that had: a program which distinguishes a
	// failed transaction from a successful one has engaged with the exact
	// question, since the mistake is attributing accounts the envelope names
	// whatever the outcome; and a function that enumerates the operations and
	// hands each to another function is not the one deciding anything.
	testsOutcome  bool
	delegates     bool
	mustCalls     []*ast.CallExpr
	derefs        []*ast.StarExpr
	selfCalls     []*ast.CallExpr
	hasDepthParam bool
	bounds        []*ast.BinaryExpr // comparisons that could cap a walk
	loopConds     map[*ast.BinaryExpr]bool
	xdrNames      map[string]bool // parameters whose type reads as decoded XDR
	xdrParam      bool
}

// scanFunc gathers, in one pass, everything the three checks need to know about
// one function. One pass because a check that re-walks the tree for each
// question ends up asking them in an order that matters.
func scanFunc(fn *ast.FuncDecl, vars map[string]bool) *funcScan {
	s := &funcScan{
		name:      fn.Name.Name,
		declared:  map[string]bool{},
		testsType: map[string]bool{},
		nilTested: map[string]bool{},
		loopConds: map[*ast.BinaryExpr]bool{},
		xdrNames:  map[string]bool{},
	}

	for name := range vars {
		s.declared[name] = true
	}
	// The whole declaration here, so that the receiver and parameters count.
	ast.Inspect(fn, func(n ast.Node) bool {
		declare(s.declared, n)
		return true
	})

	if fn.Type.Params != nil {
		for _, p := range fn.Type.Params.List {
			if looksXdrish(p.Type) {
				s.xdrParam = true
			}
			// A wider test, for the pointer check only. The list above names
			// the structures that nest, which is what the recursion check
			// needs; an optional field belongs to any decoded value, so what
			// matters here is where the type came from. Dereferencing a
			// pointer field is ordinary Go, and without this restriction the
			// check reported 1090 places in one indexer, which is a number
			// nobody reads.
			if fromXdrPackage(p.Type) {
				for _, n := range p.Names {
					s.xdrNames[n.Name] = true
				}
			}
			for _, n := range p.Names {
				lower := strings.ToLower(n.Name)
				if strings.Contains(lower, "depth") || strings.Contains(lower, "limit") ||
					strings.Contains(lower, "budget") || strings.Contains(lower, "remaining") {
					s.hasDepthParam = true
				}
			}
		}
	}

	// The body, not the whole declaration. Inspecting fn included fn.Type, so a
	// parameter's TYPE set the flags: GetParticipants(tx xdr.TransactionEnvelope,
	// lcm xdr.LedgerCloseMeta) counted as touching the meta without reading one
	// line of it, and the exact mistake this check exists for went silent when
	// written the way real code writes it.
	ast.Inspect(fn.Body, func(n ast.Node) bool {
		switch node := n.(type) {
		case *ast.SelectorExpr:
			// Stellar's XDR does not spell its discriminant one way. Most
			// unions carry Type, the versioned metas carry V, and a few carry
			// Arm or Discriminant. A check that knew only Type reported every
			// guarded read of a TransactionMeta in a real indexer as suspect,
			// which is how a linter loses its audience in one run.
			// Reading a discriminant is not testing it. This used to mark the
			// subject tested for any mention at all, so fmt.Println(change.Type)
			// and even an assignment TO change.Type silenced the read below it.
			// The comparison and switch cases further down are what establish an
			// arm now.
			lower := strings.ToLower(node.Sel.Name)
			if strings.Contains(lower, "meta") || strings.Contains(lower, "changes") ||
				strings.Contains(lower, "ledgerentry") {
				s.touchesMeta = true
			}
			if strings.Contains(lower, "envelope") || strings.Contains(lower, "operations") ||
				strings.Contains(lower, "sourceaccount") {
				s.touchesEnvelope = true
			}
			if strings.Contains(lower, "successful") || strings.Contains(lower, "succeeded") ||
				strings.Contains(lower, "isfailed") || strings.Contains(lower, "resultcode") {
				s.testsOutcome = true
			}
			// Delegation is a CALL to something that speaks of participants,
			// handled in the CallExpr case below. It used to be any selector,
			// so writing the answer into out.Participants, which is what the
			// mistake looks like, marked the function as delegating and
			// silenced the finding.

		case *ast.SwitchStmt:
			// Switching on anything belonging to a subject establishes
			// something about that subject, whatever the field is called. This
			// catches the discriminants the list above does not know.
			// Only a switch on a discriminant. Switching on any sibling field
			// used to establish the whole subject, so
			// switch change.Pre.LastModifiedLedgerSeq silenced an unguarded
			// read of change.Pre.Data.
			if sel, ok := unconverted(node.Tag).(*ast.SelectorExpr); ok && isDiscriminant(sel.Sel.Name) {
				root := rootOf(sel.X)
				if root != "" {
					if idx := strings.LastIndex(root, "."); idx > 0 {
						s.testsType[root[:idx]] = true
					}
					s.testsType[root] = true
				}
			}

		case *ast.TypeSwitchStmt:
			ast.Inspect(node.Assign, func(inner ast.Node) bool {
				if id, ok := inner.(*ast.Ident); ok {
					s.testsType[id.Name] = true
				}
				return true
			})

		case *ast.BinaryExpr:
			if node.Op == token.EQL || node.Op == token.NEQ {
				for _, side := range []ast.Expr{node.X, node.Y} {
					if id, ok := side.(*ast.Ident); ok && id.Name == "nil" {
						other := node.X
						if side == node.X {
							other = node.Y
						}
						s.nilTested[rootOf(other)] = true
					}
				}
				// Comparing a discriminant is what testing it means.
				for _, side := range []ast.Expr{node.X, node.Y} {
					if sel, ok := side.(*ast.SelectorExpr); ok && isDiscriminant(sel.Sel.Name) {
						root := rootOf(sel.X)
						if root != "" {
							if idx := strings.LastIndex(root, "."); idx > 0 {
								s.testsType[root[:idx]] = true
							}
							s.testsType[root] = true
						}
					}
				}
			}
			// A bound: len(x) > N, depth > N, i < max. Any comparison at all
			// used to count, so the ordinary way to walk an ScVec,
			// for i := 0; i < len(entries); i++, turned the recursion check
			// off, and so did inspecting the data with v.I128.Hi > 0. A loop
			// condition bounds the breadth of one level, not the depth of the
			// recursion, and is excluded below where the loops are collected.
			if node.Op == token.GTR || node.Op == token.LSS ||
				node.Op == token.GEQ || node.Op == token.LEQ {
				if boundsSomething(node) {
					s.bounds = append(s.bounds, node)
				}
			}

		case *ast.CallExpr:
			if sel, ok := node.Fun.(*ast.SelectorExpr); ok {
				// Zero arguments. An XDR arm accessor takes none; a helper
				// such as db.MustGetString(key) takes one, and reporting those
				// produced a finding that asserted a union and a discriminant
				// that do not exist anywhere in the code it was pointing at.
				if strings.HasPrefix(sel.Sel.Name, "Must") && len(sel.Sel.Name) > 4 &&
					len(node.Args) == 0 {
					s.mustCalls = append(s.mustCalls, node)
				}
			}
			if id, ok := node.Fun.(*ast.Ident); ok && id.Name == fn.Name.Name {
				s.selfCalls = append(s.selfCalls, node)
			}
			// Delegation, in either form Go writes it: a method call reads as a
			// selector and a package-local call reads as a bare identifier.
			// Watching only the selector form meant a legitimate enumerator
			// calling a plain function still looked like the mistake.
			if callee := calleeName(node.Fun); callee != "" && callee != fn.Name.Name {
				if strings.Contains(strings.ToLower(callee), "participant") {
					s.delegates = true
				}
			}

		case *ast.ForStmt:
			if node.Cond != nil {
				if b, ok := node.Cond.(*ast.BinaryExpr); ok {
					s.loopConds[b] = true
				}
			}

		case *ast.StarExpr:
			s.derefs = append(s.derefs, node)
		}
		return true
	})

	return s
}

// unconverted strips a conversion to a type constant's own type, as in
// switch xdr.MemoType(memo.Type).
func unconverted(tag ast.Expr) ast.Expr {
	call, ok := tag.(*ast.CallExpr)
	if ok && len(call.Args) == 1 && strings.HasSuffix(calleeName(call.Fun), "Type") {
		return call.Args[0]
	}
	return tag
}

// isDiscriminant reports whether a field name is one of the names Stellar's
// XDR gives a union's tag. Most unions carry Type, the versioned metas carry
// V, the results carry Code, and a few carry Arm or Discriminant.
func isDiscriminant(name string) bool {
	switch name {
	case "Type", "V", "Code", "Arm", "Discriminant":
		return true
	}
	return false
}

// boundsSomething reports whether a comparison could be capping a walk, as
// opposed to inspecting the data being walked.
//
// A cap names a size or a budget: len(x) < max, depth > 8, remaining <= 0.
// Reading a field of the value and comparing it, v.I128.Hi > 0, caps nothing,
// and counting it silenced the recursion check on any function that looked at
// what it was walking.
func boundsSomething(node *ast.BinaryExpr) bool {
	for _, side := range []ast.Expr{node.X, node.Y} {
		if call, ok := side.(*ast.CallExpr); ok {
			if id, ok := call.Fun.(*ast.Ident); ok && (id.Name == "len" || id.Name == "cap") {
				return true
			}
		}
		if capName(side) {
			return true
		}
	}
	return false
}

// capName reports whether an expression names something that reads as a cap.
func capName(e ast.Expr) bool {
	var name string
	switch v := e.(type) {
	case *ast.Ident:
		name = v.Name
	case *ast.SelectorExpr:
		name = v.Sel.Name
	default:
		return false
	}
	lower := strings.ToLower(name)
	for _, word := range []string{"depth", "limit", "budget", "remaining", "max", "cap", "size", "count"} {
		if strings.Contains(lower, word) {
			return true
		}
	}
	return false
}

// Analyse runs the three checks over one parsed file.
func Analyse(fset *token.FileSet, file *ast.File, filename string) []Finding {
	var out []Finding
	at := func(pos token.Pos) int { return fset.Position(pos).Line }

	vars := fileVars(file)
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil {
			continue
		}
		s := scanFunc(fn, vars)

		// 1. Trusting unvalidated fields.
		for _, call := range s.mustCalls {
			sel := call.Fun.(*ast.SelectorExpr)
			subject := rootOf(sel.X)
			// xdr.MustAddress("G...") is a constructor that panics on bad
			// input, not a union arm read. Treating those as union reads put
			// three false findings in every five on a real indexer.
			if s.isPackage(subject) {
				continue
			}
			// MustType() on a view reads the discriminant itself, not an arm.
			if isDiscriminant(strings.TrimPrefix(sel.Sel.Name, "Must")) {
				continue
			}
			// A guard on an ancestor counts. Real code writes
			//   if change.Type != xdr.LedgerEntryTypeAccount { continue }
			//   account := change.Pre.Data.MustAccount()
			// where the test names change and the read names change.Pre.Data.
			// Requiring the two to be spelled identically reported correct code
			// throughout.
			if s.guarded(subject) {
				continue
			}
			// The arm may be established by whoever calls this function. The
			// check used to ask a human to go and look; now it looks.
			arm := armName(sel.Sel.Name)
			if dispatchEstablished(file, fn.Name.Name, arm) {
				continue
			}
			// Or by the branch this read is already standing in.
			if inCaseForArm(file, call, arm) {
				continue
			}
			out = append(out, Finding{
				Check:      "unvalidated-field",
				Confidence: "structural",
				File:       filename,
				Line:       at(call.Pos()),
				Function:   s.name,
				Snippet:    fmt.Sprintf("%s.%s()", subject, sel.Sel.Name),
				Says: fmt.Sprintf("%s panics unless the union really is that arm, and this "+
					"function never reads %s.Type", sel.Sel.Name, subject),
				ToBeSure: "check whether a caller establishes the arm; if it does, the panic is " +
					"unreachable and this finding is noise",
			})
		}

		// 1b. A pointer field dereferenced with no nil test anywhere in the
		// function. Checks[0] has published this since the first release and
		// it was never implemented: scanFunc collected the dereferences and
		// the nil tests, and Analyse read neither, so half of the rule the RFP
		// cares most about was a sentence in the JSON and nothing else.
		for _, star := range s.derefs {
			sel, ok := star.X.(*ast.SelectorExpr)
			if !ok {
				// *p on a bare local is ordinary Go. The mistake worth naming
				// is dereferencing a field that the decoder leaves nil.
				continue
			}
			subject := rootOf(sel.X)
			// Only a value this function was handed as decoded XDR. The
			// optional fields that matter, SourceAccount, Vec, Map,
			// TimeBounds, belong to those; every other pointer field in a Go
			// program is somebody's ordinary struct.
			if root := strings.SplitN(subject, ".", 2)[0]; !s.xdrNames[root] {
				continue
			}
			full := subject + "." + sel.Sel.Name
			if s.nilTested[full] || s.nilTested[subject] || s.guarded(full) || s.guarded(subject) {
				continue
			}
			out = append(out, Finding{
				Check:      "unvalidated-field",
				Confidence: "structural",
				File:       filename,
				Line:       at(star.Pos()),
				Function:   s.name,
				Snippet:    fmt.Sprintf("*%s", full),
				Says: fmt.Sprintf("%s is dereferenced and this function never tests it "+
					"against nil. An optional field the decoder left empty is a nil "+
					"pointer here, and the panic is the sender's to trigger", full),
				ToBeSure: "check whether a caller establishes that the field is present; if it " +
					"does, the panic is unreachable and this finding is noise",
			})
		}

		// 2. Missing depth and size caps on recursive structures.
		capped := s.hasDepthParam
		for _, b := range s.bounds {
			if !s.loopConds[b] {
				capped = true
				break
			}
		}
		if len(s.selfCalls) > 0 && s.xdrParam && !capped {
			out = append(out, Finding{
				Check:      "uncapped-recursion",
				Confidence: "structural",
				File:       filename,
				Line:       at(s.selfCalls[0].Pos()),
				Function:   s.name,
				Snippet:    fmt.Sprintf("%s(...) calls itself", s.name),
				Says: "this walks a structure whose depth the sender chose, and carries " +
					"neither a depth parameter nor a comparison against a bound",
				ToBeSure: "check whether the caller bounds the input before the walk begins; " +
					"if it does not, a deep contract value is a stack the sender controls",
			})
		}

		// 3. Deriving participants from the envelope instead of the meta.
		// The name, or the result. Checks[2] has always said "a function whose
		// name or result speaks of participants"; only the name was read, so
		// func collect(...) (participants []string) was invisible.
		lower := strings.ToLower(s.name)
		if fn.Type.Results != nil {
			for _, r := range fn.Type.Results.List {
				for _, n := range r.Names {
					lower += " " + strings.ToLower(n.Name)
				}
				lower += " " + strings.ToLower(typeName(r.Type))
			}
		}
		speaksOfParticipants := strings.Contains(lower, "participant") ||
			strings.Contains(lower, "accountsinvolved") || strings.Contains(lower, "involved") ||
			strings.Contains(lower, "addresses") || strings.Contains(lower, "affected")
		if speaksOfParticipants && s.touchesEnvelope && !s.touchesMeta &&
			!s.testsOutcome && !s.delegates {
			out = append(out, Finding{
				Check:      "participants-from-envelope",
				Confidence: "naming",
				File:       filename,
				Line:       at(fn.Pos()),
				Function:   s.name,
				Snippet:    fmt.Sprintf("func %s(...)", s.name),
				Says: "this builds a list of who took part from the envelope, and never reads " +
					"the meta. The envelope names who was asked to take part; the meta names " +
					"whose balances moved, and a sponsored or clawed-back account appears only " +
					"in the second",
				ToBeSure: "this check rests on the function's name, so read it before believing " +
					"it: a function that only collects signers is doing the right thing",
			})
		}
	}

	return out
}

// insideRecoverWrapper reports whether the call sits inside a function literal
// passed to a helper that converts a panic into an error.
//
// The Go SDK offers xdr.Try and xdr.TryVoid for this, and stellar-rpc uses them
// around every block of Must calls. A panic inside one of those closures does
// not reach the caller as a crash; it comes back as an error that the next line
// checks. That is a real guarantee, and a different shape from a discriminant
// test, which is why the guard pass above did not see it.
//
// Deliberately narrow. It recognises the two helpers by name and nothing else:
// a wrapper this check does not know is reported rather than assumed safe, and
// a project that writes its own recover helper gets a finding until this list
// names it. The alternative, treating any enclosing function literal as a
// wrapper, would silence every Must call written inside a closure.
func insideRecoverWrapper(stack []ast.Node) bool {
	for i := len(stack) - 1; i >= 1; i-- {
		lit, ok := stack[i].(*ast.FuncLit)
		if !ok {
			continue
		}
		// The call this literal is an argument to.
		for j := i - 1; j >= 1; j-- {
			outer, ok := stack[j].(*ast.CallExpr)
			if !ok {
				continue
			}
			passed := false
			for _, a := range outer.Args {
				if a == ast.Expr(lit) {
					passed = true
					break
				}
			}
			if !passed {
				continue
			}
			sel, ok := outer.Fun.(*ast.SelectorExpr)
			if !ok {
				break
			}
			pkg, ok := sel.X.(*ast.Ident)
			if !ok || pkg.Name != "xdr" {
				break
			}
			if sel.Sel.Name == "Try" || sel.Sel.Name == "TryVoid" {
				return true
			}
			break
		}
	}
	return false
}
